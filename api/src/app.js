import {installGuardianPush} from './guardian_push.js';
import {monitoring} from './monitor.js';
import {boundary} from './boundary.js';
import {installSharing} from './sharing.js';
import {installPrivacy} from './privacy.js';
import {installSessions} from './sessions.js';
import {compareRehearsal,rehearsalData} from './rehearsal.js';
import {dial,registerPlivo,plivoReady,declined} from './plivo.js';
import Fastify from 'fastify';
import {randomUUID,createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Store} from './store.js';
import {validPoint,segmentDistanceKm} from './risk.js';
import {auditDataset,assessRoute,labelRoutes} from './evidence.js';
import {ApiError,routeLive,searchPlaces} from './providers.js';
import {walkingRouteCache} from './route_cache.js';
import {locationAddressResolver} from './location_address.js';
import {batteryHeartbeat,batterySmsMessage,BATTERY_POLICY} from './battery_watch.js';
import {freshOrigin,pointAhead,avoidancePolygon,avoidsAreas,differentAhead} from './rerouting.js';
import {voiceAlertMessage,smsAlertMessage} from './alert_messages.js';
import {deliveryAvailability,trialRecipientRegistry,sosChannel} from './delivery.js';
import {protection,validateDeparture,departureContacts,DEVIATION_POLICY} from './deviation.js';
import {loadWalkingData,enrichWalkingRoute,rankWalkingRoutes,nearbyPlaces} from './walking_environment.js';
import {routePolygonStretches,insidePolygon} from './geography.js';
import {conditionPreview,DEFAULT_CONDITION_PREVIEW} from './condition_preview.js';

const digest=s=>createHash('sha256').update(s).digest('hex');
const equalSecret=(input,value)=>typeof input==='string'&&timingSafeEqual(Buffer.from(digest(input)),Buffer.from(digest(value)));
const terminal=new Set(['COMPLETED','CANCELLED']);
const finalDelivery=new Set(['ACKNOWLEDGED','FAILED','NO_ANSWER','BUSY','CANCELLED','COMPLETED_UNCONFIRMED','UNAVAILABLE']);
const id=()=>randomUUID();
const point=p=>[p.longitude,p.latitude];
function location(p){if(!p||!validPoint(point(p)))throw new ApiError('INVALID_LOCATION','Choose a valid location.');return p;}
function cleanFix({latitude,longitude,accuracy_meters,timestamp_ms}){return {latitude,longitude,accuracy_meters,timestamp_ms};}
function contacts(items){if(!Array.isArray(items)||items.length>10)throw new ApiError('INVALID_CONTACTS','Choose up to ten contacts.');
 const seen=new Set();return items.map(c=>{if(!c||typeof c.name!=='string')throw new ApiError('INVALID_CONTACTS','Each contact needs a name and a unique international phone number.');const phone=String(c.phone||'').replace(/[\s()-]/g,'');if(!/^\+[1-9]\d{7,14}$/.test(phone)||!c.name.trim()||seen.has(phone))throw new ApiError('INVALID_CONTACTS','Each contact needs a name and a unique international phone number.');seen.add(phone);
 const contact={name:c.name.trim().slice(0,80),phone};
 if(c.area!=null){
  if(!validPoint(point(c.area))||typeof c.area.label!=='string'||!c.area.label.trim())throw new ApiError('INVALID_CONTACTS','Select a valid contact area.');
  contact.area={label:c.area.label.trim().slice(0,100),latitude:c.area.latitude,longitude:c.area.longitude};
 }
 return contact;});}

export function buildApp(options={}) {
 const config={...process.env,...options.config},now=options.now||Date.now;
 const channel=sosChannel(config);
 const plivo=config.VOICE_PROVIDER==='plivo';
 if(config.VOICE_PROVIDER&&!['plivo','twilio'].includes(config.VOICE_PROVIDER))throw Error('Unsupported voice service');
 if(!options.store && (config.DATABASE_URL || config.STORAGE_BACKEND==='supabase'))throw Error('Open PostgreSQL before starting the API.');
 const store=options.store||new Store(config.DATABASE_PATH||(options.disableWorker?':memory:':'./data/sheshield.sqlite'),config);
 const app=Fastify({ajv:{customOptions:{coerceTypes:false}},logger:false,requestIdHeader:false,requestTimeout:30000,connectionTimeout:60000,keepAliveTimeout:5000,bodyLimit:256*1024,trustProxy:false});
 const walkingRoutes=walkingRouteCache(options.routeLive||routeLive,now);
 app.addHook('onReady',async()=>{walkingRoutes.seed(await store.list('plan'));});
 const resolveAddress=options.locationResolver||(options.disableWorker?async()=>null:locationAddressResolver(config.ORS_API_KEY));
 function warmAddress(kind,key,loc){if(!loc||loc.address)return;store.afterCommit(()=>resolveAddress(loc).then(address=>store.atomic(async()=>{
  if(!address)return;const record=await store.get(kind,key);if(!record)return;
  const matches=p=>p&&p.latitude===loc.latitude&&p.longitude===loc.longitude&&p.timestamp_ms===loc.timestamp_ms;
  if(kind==='sos'&&matches(record.location)){record.location.address=address;await store.put(kind,record);}
  if(kind==='trip'){
   if(matches(record.last_location))record.last_location.address=address;
   if(matches(record.battery_watch?.location))record.battery_watch.location.address=address;
   await store.put(kind,record);
  }
 })).catch(()=>{}));}
 async function activeBatterySms(sms){const trip=await store.get('trip',sms.trip_id);return trip&&!terminal.has(trip.state)&&trip.battery_watch?.state==='ALERTED'&&trip.battery_watch.alert_id===sms.alert_id;}
 async function activeBatteryDemoSms(sms){const demo=await store.get('battery_demo',sms.demo_id);return demo?.deliver_sms&&demo.state==='ALERTED'&&demo.expires_at_ms>now();}
 async function cancelBatterySms(trip){for(const sms of await store.list('sms_attempt',trip.owner))if(sms.purpose==='BATTERY'&&sms.trip_id===trip.id&&sms.status==='QUEUED'){sms.status='CANCELLED';sms.updated_at_ms=now();await store.put('sms_attempt',sms);}}
 const recipients=trialRecipientRegistry(config,{fetcher:options.verificationFetch||fetch,now});
 app.addHook('onReady',()=>recipients.refresh());
 const scenario=options.scenario||JSON.parse(readFileSync(config.DEMO_PATH||new URL('../../demo/kolkata_scenario.json',import.meta.url)));
 let data=auditDataset({},now()),dataError=null;
 if(options.evidenceDataset){data=auditDataset(options.evidenceDataset,now());dataError=data.audit.error||null;}
 if(config.INCIDENT_DATA_PATH){try{const bytes=readFileSync(config.INCIDENT_DATA_PATH);data=auditDataset(JSON.parse(bytes),now());dataError=data.audit.error||null;if(data.metadata)data.metadata.sha256=createHash('sha256').update(bytes).digest('hex');}catch(e){dataError='Incident dataset could not be read or validated.';}}
 let environment=loadWalkingData(options.walkingDataset,now()),environmentError=null;
 if(config.WALKING_DATA_PATH){try{environment=loadWalkingData(JSON.parse(readFileSync(config.WALKING_DATA_PATH)),now());if(!environment.version)environmentError='Walking map dataset invalid.';}catch{environmentError='Walking map dataset unavailable.';}}
 const walkingStatus=()=>!environment.version?'UNAVAILABLE':now()-Date.parse(environment.collected_at)>30*86400000?'STALE':'CURRENT';
 const previewEnabled=config.SALT_LAKE_CONDITION_PREVIEW==='true';
 const preview=conditionPreview(options.conditionPreviewDataset||DEFAULT_CONDITION_PREVIEW,environment);
 function wantsPreview(body,previous=previewEnabled){if(body.condition_preview!==undefined&&typeof body.condition_preview!=='boolean')throw new ApiError('INVALID_PREVIEW','Choose whether to show synthetic walking conditions.');return previewEnabled&&(body.condition_preview??previous);}
 let rehearsalDays;
 function compareRoutes(routes,at,preference='FASTEST',extra=5,showPreview=previewEnabled){
  const ranked=rankWalkingRoutes(labelRoutes(routes).map(({condition_preview,...r})=>r.is_demo_data?r:enrichWalkingRoute(r,environment,data,at)),preference,extra);
  if(scenario.id==='kolkata-v2'&&ranked.length&&ranked.every(r=>r.is_demo_data===true)){
   rehearsalDays??=rehearsalData(ranked).days;
   return compareRehearsal(ranked,rehearsalDays,extra);
  }
  return showPreview?preview(ranked,extra):ranked;
 }
 function comparisonInput(b){if(!['FASTEST','LIGHTING','NEARBY_PLACES'].includes(b.preference||'FASTEST')||!Number.isInteger(b.max_extra_minutes??5)||(b.max_extra_minutes??5)<0||(b.max_extra_minutes??5)>15)throw new ApiError('INVALID_PREFERENCE','Choose a route preference and up to 15 additional minutes.');return {preference:b.preference||'FASTEST',extra:b.max_extra_minutes??5};}
 function areaGeometry(ids){if(!Array.isArray(ids)||ids.length>3)throw new ApiError('INVALID_AVOIDANCE','Choose up to three displayed report areas.');return ids.map(id=>{const ref=environment.report_areas.find(a=>a.id===id),a=environment.areas.find(a=>a.id===ref?.area_id);if(!a)throw new ApiError('INVALID_AVOIDANCE','This report area is unavailable.');return a.geometry;});}
 function combinedAvoidance(circles,polygons){const all=[...polygons,...(circles.length?[avoidancePolygon(circles)]:[])].flatMap(g=>g.type==='Polygon'?[g.coordinates]:g.coordinates);return all.length===1?{type:'Polygon',coordinates:all[0]}:all.length?{type:'MultiPolygon',coordinates:all}:null;}
 function checkAreaEndpoints(polygons,origin,destination){if(polygons.some(g=>insidePolygon(origin,g)||insidePolygon(destination,g)))throw new ApiError('AREA_INCLUDES_ENDPOINT','Your start or destination is inside this area. Whole-area avoidance is unavailable; choose another route or keep your personal watch active.',422);}
 const cache=new Map(),searching=new Map();let lastSearch=0;
 app.addContentTypeParser('application/x-www-form-urlencoded',{parseAs:'string'},(_,body,done)=>done(null,Object.fromEntries(new URLSearchParams(body))));
 app.setErrorHandler((error,request,reply)=>reply.code(error.status||error.statusCode||500).send({code:error instanceof ApiError?error.code:'REQUEST_ERROR',message:error instanceof ApiError?error.message:'Could not process the request. Try again.',retryable:error.retryable||false,request_id:request.id}));
 const audit=monitoring(app,config,now,options.auditSink);
 boundary(app,config,now);
 installPrivacy(app,config);
 const auth=installSessions(app,{config,store,now});
 async function worker(req){if(plivo||!config.WORKER_TOKEN||!equalSecret(req.headers['x-worker-token'],config.WORKER_TOKEN))throw new ApiError('UNAUTHORIZED','Invalid worker credential.',401);}
 async function owned(kind,key,owner){const item=await store.get(kind,key);if(!item||item.owner!==owner)throw new ApiError('NOT_FOUND','This item was not found.',404);return item;}
 async function saveTrip(t){t.version=(t.version||0)+1;t.updated_at_ms=now();return store.put('trip',t);}
 async function activeTrip(key,owner){const t=await owned('trip',key,owner);if(terminal.has(t.state))throw new ApiError('TRIP_ENDED','This journey has ended.',409);return t;}
 async function command(req,fn){const key=req.headers['idempotency-key'];if(!key||key.length>180)throw new ApiError('IDEMPOTENCY_REQUIRED','A unique command ID is required.');
  const hash=digest(req.method+req.url+JSON.stringify(req.body||{}));return store.atomic(async()=>{
   const row=await store.commandRow(req.owner,key);
   if(row){if(row.body_hash!==hash)throw new ApiError('CONFLICT','This command ID was already used for a different action.',409);return store.response(row);}
   const result=await fn();await store.cacheCommand(req.owner,key,hash,result);return result;
  });}
 function addTimeline(incident,status,message,contact=null){incident.timeline.push({id:id(),status,message,contact,at_ms:now()});incident.updated_at_ms=now();}
 async function eligibilityFor(contact,owner){
  const status=deliveryAvailability(config,contact,owner);
  if(plivo&&status.voice_configured&&await declined(store,owner,contact.phone)){
   status.voice_configured=false;
   status.voice_reason='This contact declined automated calls.';
  }
  return status;
 }
 async function smsConfigured(contact,owner){return (await eligibilityFor(contact,owner)).sms_configured;}
 // A carrier receipt never acknowledges the person's safety. Resolve the
 // aggregate separately so failed or uncertain SMS cannot cause a voice retry.
 async function refreshSmsStatus(incident){
  if(incident.sos_channel!=='sms'||incident.cancelled||!incident.sms_attempt_ids?.length)return;
  const states=(await Promise.all(incident.sms_attempt_ids.map(async key=>(await store.get('sms_attempt',key))?.status)));
  const pending=states.some(s=>['QUEUED','DISPATCHING','REQUESTED','SENDING','SENT','REQUEST_UNKNOWN'].includes(s));
  if(pending&&!expiredAlert(incident))incident.status='CONTACTING';
  else if(states.every(s=>s==='DELIVERED'))incident.status='SMS_DELIVERED';
  else if(states.includes('DELIVERED'))incident.status='SMS_PARTIAL';
  else incident.status=pending?'SMS_UNCONFIRMED':'UNAVAILABLE';
 }
 async function createSmsAttempts(incident){
  if(incident.mode!=='LIVE'||incident.sos_channel!=='sms')return;
  incident.sms_attempt_ids=[];
  for(const contact of incident.contacts){
   const ready=await smsConfigured(contact,incident.owner);
   const sms={id:id(),owner:incident.owner,incident_id:incident.id,contact,mode:'LIVE',status:ready?'QUEUED':'UNAVAILABLE',unavailable_reason:ready?null:(await eligibilityFor(contact,incident.owner)).sms_reason,provider_id:null,created_at_ms:now(),updated_at_ms:now()};
   incident.sms_attempt_ids.push(sms.id);await store.put('sms_attempt',sms);
   addTimeline(incident,'SMS_'+sms.status,ready?`${contact.name}: cloud SMS queued`:`${contact.name}: cloud SMS unavailable with current configuration`,contact.name);
  }
  await refreshSmsStatus(incident);
  await store.put('sos',incident);
 }
 const sharing=installSharing(app,{config,store,now,smsConfigured});
 const push=installGuardianPush(app,{config,store,now,sharing,audit,send:options.pushFetch});
 const independentSms=new Set(['COMPANION','VERIFY','BATTERY','BATTERY_DEMO','ARRIVAL']);
 async function arrivalActive(sms){
  const t=await store.get('trip',sms.trip_id);
  return t?.state==='COMPLETED'&&t.arrival_sms_ids?.includes(sms.id)&&now()<sms.expires_at_ms;
 }
 // The client explicitly confirms successful arrival. Ending tracking alone never says "safe".
 async function queueArrival(t,body){
  if(body?.notify_arrival!==true||t.mode!=='LIVE'||body.cancelled||t.sos_id||t.state==='SOS_ACTIVE')return;
  const when=body.arrived_at_ms;
  t.arrival_sms_ids=[];
  if(!Number.isSafeInteger(when)||when>now()+5000||when<=now()-300000)return;
  for(const {name,phone} of t.contacts||[]){
   const contact={name,phone};
   const sms={id:id(),owner:t.owner,trip_id:t.id,contact,purpose:'ARRIVAL',mode:'LIVE',
    message:'Waymate: Your contact confirmed they arrived safely and finished their journey. Location sharing has stopped.',
    status:await smsConfigured(contact,t.owner)?'QUEUED':'UNAVAILABLE',provider_id:null,
    created_at_ms:now(),updated_at_ms:now(),expires_at_ms:when+300000};
   await store.put('sms_attempt',sms);
   t.arrival_sms_ids.push(sms.id);
  }
 }
 async function updateSms(sms,status,providerId){
  const incident=independentSms.has(sms.purpose)?null:await store.get('sos',sms.incident_id);
  if(!incident&&!independentSms.has(sms.purpose))return;
  if(providerId&&sms.provider_id&&sms.provider_id!==providerId)throw new ApiError('INVALID_CALLBACK','Unknown message.',400);
  const final=new Set(['DELIVERED','UNDELIVERED','FAILED','CANCELLED']);
  if(final.has(sms.status))return;
  if(sms.status===status){if(providerId&&!sms.provider_id){sms.provider_id=providerId;await store.put('sms_attempt',sms);}return;}
  const order={QUEUED:0,DISPATCHING:1,REQUEST_UNKNOWN:2,REQUESTED:2,SENDING:3,SENT:4};
  if(order[status]!=null&&order[sms.status]!=null&&order[status]<order[sms.status])return;
  if(['FAILED','UNDELIVERED'].includes(status))audit('delivery_failed');
  if(status==='REQUEST_UNKNOWN')audit('delivery_unknown');
  sms.status=status;sms.updated_at_ms=now();if(providerId)sms.provider_id=providerId;await store.put('sms_attempt',sms);
  if(incident){await refreshSmsStatus(incident);addTimeline(incident,'SMS_'+status,`${sms.contact.name}: cloud SMS ${status.toLowerCase().replaceAll('_',' ')}`,sms.contact.name);await store.put('sos',incident);}
 }
 // Same age limits for direct and workflow delivery. Never dispatch a stale
 // queued alert after downtime, including when a delayed worker asks to claim it.
 const expiredAlert=incident=>!Number.isFinite(incident?.created_at_ms)||now()-incident.created_at_ms>900000;
 const expiredCall=attempt=>now()-(attempt.provider==='plivo'?attempt.created_at_ms:(attempt.dispatched_at_ms??attempt.created_at_ms))>180000;
 async function createAttempt(incident){
  if(incident.cancelled||incident.status==='ACKNOWLEDGED')return;
  if(incident.mode==='LIVE'&&(channel!=='voice'||incident.sos_channel!=='voice')){
   if(incident.sos_channel==='sms')await refreshSmsStatus(incident);
   else incident.status='UNAVAILABLE';
   await store.put('sos',incident);
   return;
  }
  const i=incident.next_contact_index||0;if(i>=incident.contacts.length){incident.status=incident.attempt_ids.length&&(await Promise.all(incident.attempt_ids.map(async k=>store.get('attempt',k)))).every(a=>a?.status==='UNAVAILABLE')?'UNAVAILABLE':'EXHAUSTED';addTimeline(incident,incident.status,'No contact has acknowledged yet. You can call emergency services.');await store.put('sos',incident);return;}
  const contact=incident.contacts[i];incident.next_contact_index=i+1;
  const eligibility=await eligibilityFor(contact,incident.owner),ready=incident.mode==='REHEARSAL'||eligibility.voice_configured;
  if(!ready)audit('delivery_unavailable');
  const attempted=(await Promise.all(incident.attempt_ids.map(async k=>store.get('attempt',k)))).some(a=>a?.status!=='UNAVAILABLE');
  const attempt={id:id(),provider:plivo?'plivo':'twilio',owner:incident.owner,incident_id:incident.id,contact_index:i,contact,mode:incident.mode,status:ready?'QUEUED':'UNAVAILABLE',unavailable_reason:ready?null:eligibility.voice_reason,created_at_ms:now(),updated_at_ms:now(),provider_id:null};
  incident.attempt_ids.push(attempt.id);incident.status=ready?'CONTACTING':attempted?'EXHAUSTED':'UNAVAILABLE';
  addTimeline(incident,attempt.status,ready?`Preparing to contact ${contact.name}`:'Remote calls are unavailable for this recipient. Use the device call or text options.',contact.name);
  await store.put('attempt',attempt);await store.put('sos',incident);
  if(!ready&&incident.next_contact_index<incident.contacts.length)await createAttempt(incident);
 }
 async function createSos(owner,b){
  const t=b.trip_id?await activeTrip(b.trip_id,owner):null;
  if(t?.sos_id)return owned('sos',t.sos_id,owner);
  const mode=t?.mode||b.mode;const existing=!t&&(await store.list('sos',owner)).find(s=>!s.trip_id&&s.mode===mode&&!s.cancelled&&['REQUESTED','CONTACTING','PENDING','REQUEST_UNKNOWN','DEVICE_ONLY','SMS_DELIVERED','SMS_PARTIAL','SMS_UNCONFIRMED'].includes(s.status)&&now()-s.created_at_ms<300000);if(existing)return existing;if(!['LIVE','REHEARSAL'].includes(mode))throw new ApiError('INVALID_MODE','Choose live or rehearsal mode.');
  const timedOut=b.trigger==='TIMEOUT';
  if(t&&timedOut&&await openDueWatch(t))await saveTrip(t);
  const check=t?.check_in;
  if(timedOut&&b.check_in_id&&check&&(
    (check.id===b.check_in_id&&check.status!=='PENDING')||
    (check.id!==b.check_in_id&&(check.status==='PENDING'||!(b.deadline_ms>check.deadline_ms)))
  ))throw new ApiError('STALE_CHECK_IN','This check-in is no longer current.',409);
  const kind=timedOut?((!b.check_in_id||check?.id===b.check_in_id?check?.kind:null)||
   (t?.departure_protection?.enabled&&b.check_in_kind==='DEVIATION'?'DEVIATION':null)):null;
  let list=mode==='REHEARSAL'?[{name:'Aditi (demo)',phone:'+910000000001'},{name:'Riya (demo)',phone:'+910000000002'}]:contacts(t?.contacts||b.contacts||[]);
  const supplied=b.location?location(b.location):null;
  const useSaved=t?.last_location&&(!Number.isFinite(supplied?.timestamp_ms)||t.last_location.timestamp_ms>supplied.timestamp_ms);
  const fix=useSaved?t.last_location:supplied;
  const accuracy=fix?.accuracy_meters??fix?.accuracy;
  const loc=fix?{latitude:fix.latitude,longitude:fix.longitude,
    ...(Number.isFinite(accuracy)&&accuracy>=0?{accuracy,accuracy_meters:accuracy}:{}),
    timestamp_ms:Number.isSafeInteger(fix.timestamp_ms)&&fix.timestamp_ms>0&&fix.timestamp_ms<=now()+30000?fix.timestamp_ms:null,...(useSaved&&fix.address?{address:fix.address}:{})}:null;
  if(kind==='DEVIATION'&&mode==='LIVE')list=departureContacts(list,loc,now());
  const incident={id:id(),owner,trip_id:t?.id||null,retention_days:t?0:store.retention,mode,trigger:timedOut?'TIMEOUT':'MANUAL',check_in_kind:kind,location:loc,contacts:list.map(({name,phone})=>({name,phone})),status:'REQUESTED',cancelled:false,attempt_ids:[],timeline:[],created_at_ms:now(),updated_at_ms:now()};
  // Pin delivery at journey registration. In particular, a server restart
  // with paid integrations enabled must never duplicate an on-device text.
  if(mode==='LIVE')incident.sos_channel=t?.sos_channel??channel;
  addTimeline(incident,'REQUESTED',mode==='REHEARSAL'?'Rehearsal alert created. No real messages or calls.':'SOS saved. Preparing available contact channels.');
  if(!list.length){incident.status='NO_CONTACTS';addTimeline(incident,'NO_CONTACTS','No trusted contacts configured. The emergency dialer is available.');}
  await store.put('sos',incident);
  if(incident.sos_channel!=='device')warmAddress('sos',incident.id,loc);
  if(t){
   t.state='SOS_ACTIVE';t.sos_id=incident.id;
   t.device_timeout_id=incident.sos_channel==='device'&&timedOut&&check?.status==='PENDING'&&
     check.deadline_ms<=now()?check.id:null;
   if(t.check_in)t.check_in.status='SOS';
   await saveTrip(t);
  }
  if(list.length){
   if(incident.sos_channel==='device'){
    incident.status='DEVICE_ONLY';
    addTimeline(incident,'DEVICE_ONLY','No cloud call or text was requested. Check the phone for SMS status.');
    await store.put('sos',incident);
   }else if(incident.sos_channel==='sms')await createSmsAttempts(incident);
   else await createAttempt(incident);
  }
  return incident;
 }
 async function updateAttempt(attempt,status,providerId){
  const incident=await store.get('sos',attempt.incident_id);if(!incident||incident.status==='ACKNOWLEDGED')return;
  if(incident.cancelled||finalDelivery.has(attempt.status)&&status!=='ACKNOWLEDGED')return;
  if(attempt.status===status){if(providerId&&!attempt.provider_id){attempt.provider_id=providerId;await store.put('attempt',attempt);}return;}
  const order={QUEUED:0,DISPATCHING:1,REQUESTED:2,REQUEST_UNKNOWN:2,RINGING:3,IN_PROGRESS:4};if(order[status]!=null&&order[attempt.status]!=null&&order[status]<order[attempt.status])return;
  if(['FAILED','NO_ANSWER','BUSY','COMPLETED_UNCONFIRMED'].includes(status))audit('delivery_failed');
  if(status==='REQUEST_UNKNOWN')audit('delivery_unknown');
  attempt.status=status;attempt.updated_at_ms=now();if(providerId)attempt.provider_id=providerId;await store.put('attempt',attempt);
  addTimeline(incident,status,`${attempt.contact.name}: ${status.toLowerCase().replaceAll('_',' ')}`,attempt.contact.name);
  if(status==='ACKNOWLEDGED'){incident.status='ACKNOWLEDGED';for(const key of incident.attempt_ids){if(key===attempt.id)continue;const other=await store.get('attempt',key);if(other&&['QUEUED','DISPATCHING'].includes(other.status)){other.status='CANCELLED';await store.put('attempt',other);}}}
  await store.put('sos',incident);
  if(['FAILED','NO_ANSWER','BUSY','COMPLETED_UNCONFIRMED','UNAVAILABLE','CANCELLED'].includes(status))await createAttempt(incident);
 }
 async function presentSos(s){return {...s,attempts:(await Promise.all(s.attempt_ids.map(async k=>store.get('attempt',k)))),sms_attempts:(await Promise.all((s.sms_attempt_ids||[]).map(async k=>store.get('sms_attempt',k))))};}

 let workerAt=now();
 async function healthy(){
  try{
   await store.ping();
   return options.disableWorker||now()-workerAt<30000;
  }catch{audit('storage_failure');return false;}
 }
 app.get('/health',async(req,reply)=>await healthy()?{status:'ok',version:'2.0.0'}:reply.code(503).send({status:'unavailable'}));
 app.get('/ready',async(req,reply)=>{
  if(!await healthy())return reply.code(503).send({status:'unavailable'});
  const callbacks=plivo?plivoReady(config):Boolean(config.PUBLIC_BASE_URL?.startsWith('https://')&&config.TWILIO_AUTH_TOKEN);
  const n8n=!plivo&&Boolean(config.N8N_WEBHOOK_URL?.startsWith('https://')&&config.WORKER_TOKEN);
  const enabled=callbacks&&(plivo||n8n)&&config.LIVE_ALERTS_ENABLED==='true';
  return {status:'ok',storage:config.STORAGE_BACKEND||'sqlite',public_signup:config.PUBLIC_SIGNUP_ENABLED==='true',routing:Boolean(config.ORS_API_KEY),risk_data:data.incidents.length>0,evidence_context:data.context.length,street_reports:data.incidents.length,data_error:dataError,walking_data:walkingStatus(),walking_collected_at:environment.collected_at,n8n,callbacks,live_alerts:enabled&&channel==='voice',sos_channel:channel,cloud_sms:!plivo&&enabled&&config.LIVE_SMS_ENABLED==='true',rehearsal:true,condition_preview:previewEnabled?'SYNTHETIC_SALT_LAKE':'OFF'};
 });
 app.post('/v1/delivery/check',{preHandler:auth},async req=>{const list=contacts(req.body?.contacts||[]);await recipients.refresh(true);return {contacts:(await Promise.all(list.map(async c=>eligibilityFor(c,req.owner)))),notice:channel==='device'?'Phone SMS only. Cloud alerts are off.':plivo?'Automated voice only. Approval does not confirm delivery.':recipients.notice()};});
 app.get('/v1/evidence/status',{preHandler:auth},async()=>({audit:data.audit,sources:data.sources,coverage_areas:data.areas.filter(a=>now()-Date.parse(a.updated_at)<=30*86400000&&now()-Date.parse(a.window_end)<=30*86400000).length,dataset:data.metadata||null,scopes:data.scopes||[],observations:data.observations?.filter(o=>Date.parse(o.expires_at)>now()).length||0,
   walking_environment:{status:walkingStatus(),dataset_version:environment.version,collected_at:environment.collected_at,audit:environment.audit,error:environmentError},
   condition_preview:{enabled:previewEnabled,kind:'SYNTHETIC_WALKING_CONDITIONS',scope:DEFAULT_CONDITION_PREVIEW.scope.name,disclosure:DEFAULT_CONDITION_PREVIEW.disclosure},
   policy:'Live safety is unknown. Street attribution requires two location reviews, named-street agreement and reviewed geometry. Area search bounds never establish incident location or coverage.'}));
 async function places(req){
  const input=req.method==='POST'?req.body?.q:req.query.q;
  const q=typeof input==='string'?input.trim():'';if(q.length<3||q.length>200)throw new ApiError('INVALID_QUERY','Search with 3–200 characters.');
  const cacheKey=q.normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
  const cached=cache.get(cacheKey);if(cached&&now()-cached.at<3600000)return {places:cached.places};
  if(searching.has(cacheKey))return {places:await searching.get(cacheKey)};
  if(now()-lastSearch<1100)throw new ApiError('RATE_LIMITED','Please wait a moment before searching again.',429,true);lastSearch=now();
  const pending=(options.searchPlaces||searchPlaces)(q,config.ORS_API_KEY);searching.set(cacheKey,pending);
  try{const places=await pending;cache.set(cacheKey,{places,at:now()});if(cache.size>500)cache.delete(cache.keys().next().value);return {places};}
  finally{searching.delete(cacheKey);}
 }
 app.post('/v1/places',{preHandler:auth},places);
 // Local clients from before the body-based search rollout.
 if(config.NODE_ENV!=='production')app.get('/v1/places',{preHandler:auth},places);
 app.post('/v1/plans',{preHandler:auth},async(req)=>{
  const b=req.body||{},mode=b.mode,recorded=mode==='REHEARSAL'&&b.recorded_scenario===true;if(!['LIVE','REHEARSAL'].includes(mode))throw new ApiError('INVALID_MODE','Choose live or rehearsal mode.');
  const origin=recorded?scenario.origin:location(b.origin),destination=recorded?scenario.destination:location(b.destination);
  const prefs=comparisonInput(b),areaIds=b.avoid_area_ids||[],polygons=areaGeometry(areaIds);checkAreaEndpoints(polygons,point(origin),point(destination));
  const avoid=combinedAvoidance([],polygons);
  const routes=recorded?structuredClone(scenario.routes):await walkingRoutes(point(origin),point(destination),config.ORS_API_KEY,avoid?{avoid_polygons:avoid}:{});
  if(!recorded&&polygons.some(g=>routes.some(r=>routePolygonStretches(r.geometry,g).length)))throw new ApiError('NO_ALTERNATIVE','The returned walking routes still enter the selected area. Your prior plan remains available.',422);
  const at=recorded?Date.parse(scenario.evaluated_at):now();
  const showPreview=mode==='LIVE'&&wantsPreview(b);
  const scored=compareRoutes(routes.map(r=>assessRoute(r,data,at,recorded?scenario.incidents:null)),at,prefs.preference,prefs.extra,showPreview);
  const plan={id:id(),retention_from_ms:store.retention?now():0,owner:req.owner,mode,origin,destination,preference:prefs.preference,max_extra_minutes:prefs.extra,condition_preview:showPreview,avoid_area_ids:areaIds,routes:scored,created_at_ms:now(),expires_at_ms:now()+3600000,attribution:recorded?scenario.attribution:'OpenRouteService / OpenStreetMap contributors',geometry_source:recorded?scenario.geometry_source:'OpenRouteService walking directions'};
  return store.put('plan',plan);
 });
 app.post('/v1/plans/:id/compare',{preHandler:auth},async req=>store.atomic(async()=>{
  const plan=await owned('plan',req.params.id,req.owner);if(plan.expires_at_ms<now())throw new ApiError('PLAN_EXPIRED','Calculate routes again.',409);
  const b=req.body||{},prefs=comparisonInput(b);plan.condition_preview=plan.mode==='LIVE'&&wantsPreview(b,plan.condition_preview??false);plan.routes=compareRoutes(plan.routes,now(),prefs.preference,prefs.extra,plan.condition_preview);plan.preference=prefs.preference;plan.max_extra_minutes=prefs.extra;return store.put('plan',plan);
 }));
 app.post('/v1/trips',{preHandler:auth},async(req)=>command(req,async ()=>{
  const b=req.body||{},plan=await owned('plan',b.plan_id,req.owner);if(plan.expires_at_ms<now())throw new ApiError('PLAN_EXPIRED','Calculate routes again.',409);
  const existing=(await store.list('trip',req.owner)).find(t=>!terminal.has(t.state));if(existing)throw new ApiError('ACTIVE_TRIP_EXISTS','Finish the current journey first.',409);
  const route=plan.routes.find(r=>r.route_id===b.route_id);if(!route)throw new ApiError('INVALID_ROUTE','Select a route from this plan.');
  const refreshed=compareRoutes(plan.routes,now(),plan.preference,plan.max_extra_minutes,previewEnabled&&plan.condition_preview===true).find(r=>r.route_id===route.route_id)||route;
  return saveTrip({id:id(),owner:req.owner,plan_id:plan.id,retention_days:store.retention,mode:plan.mode,sos_channel:plan.mode==='LIVE'?channel:null,state:'ACTIVE',origin:plan.origin,destination:plan.destination,route:refreshed,condition_preview:plan.condition_preview===true,preference:plan.preference,max_extra_minutes:plan.max_extra_minutes,avoid_area_ids:plan.avoid_area_ids||[],departure_protection:protection(b.departure_protection),contacts:plan.mode==='REHEARSAL'?[]:contacts(b.contacts||[]),last_location:null,check_in:null,sos_id:null,started_at_ms:now(),ended_at_ms:null,last_sequence:-1,version:0});
 }));
 app.get('/v1/trips',{preHandler:auth},async req=>({trips:(await store.list('trip',req.owner)).sort((a,b)=>b.started_at_ms-a.started_at_ms)}));
 app.get('/v1/trips/:id',{preHandler:auth},async req=>owned('trip',req.params.id,req.owner));
 app.post('/v1/trips/:id/contacts',{preHandler:auth},async req=>command(req,async ()=>{
  const trip=await activeTrip(req.params.id,req.owner);trip.contacts=trip.mode==='LIVE'?contacts(req.body?.contacts||[]):[];
  await sharing.revoke(trip,link=>link.phone&&!trip.contacts.some(c=>c.phone===link.phone));
  // Existing SOS incidents retain their recipients; future alerts use the updated Circle.
  return saveTrip(trip);
 }));
 app.post('/v1/trips/:id/locations',{preHandler:auth},async(req)=>store.atomic(async()=>{
  const t=await activeTrip(req.params.id,req.owner),b=req.body||{},loc=location(b);if(!Number.isFinite(b.timestamp_ms)||b.timestamp_ms>now()+60000||b.timestamp_ms<now()-600000||!Number.isInteger(b.sequence)||!Number.isFinite(b.accuracy_meters)||b.accuracy_meters<0||b.accuracy_meters>10000)throw new ApiError('INVALID_FIX','Location is stale or invalid.');
  if(b.sequence>t.last_sequence&&(!t.last_location||b.timestamp_ms>=t.last_location.timestamp_ms)){
   t.last_sequence=b.sequence;t.last_location={latitude:loc.latitude,longitude:loc.longitude,accuracy:loc.accuracy_meters,accuracy_meters:loc.accuracy_meters,timestamp_ms:loc.timestamp_ms,sequence:loc.sequence};
   // A fresh GPS upload proves the phone is still reporting. Queued old fixes do not.
   if(t.battery_watch&&Math.abs(now()-b.timestamp_ms)<=60000){
    const watch=t.battery_watch;if(!watch.location||b.timestamp_ms>=watch.location.timestamp_ms)watch.location=t.last_location;
    if(watch.state==='ARMED'){watch.last_seen_at_ms=now();watch.deadline_ms=now()+BATTERY_POLICY.silence_ms;}
    else if(watch.state==='ALERTED'){watch.state='RECOVERED';watch.deadline_ms=null;await cancelBatterySms(t);}
   }
   await saveTrip(t);warmAddress('trip',t.id,t.last_location);
  }return t;
 }));
 app.post('/v1/trips/:id/battery',{preHandler:auth},async req=>store.atomic(async()=>{
  const t=await activeTrip(req.params.id,req.owner);if(t.mode!=='LIVE')throw new ApiError('PRACTICE_ONLY','Use the battery demo for a practice journey.',409);
  const previous={...t.battery_watch,location:t.battery_watch?.location||t.last_location||null};
  t.battery_watch=batteryHeartbeat(previous,req.body,now());
  if(t.battery_watch.state!=='ALERTED')await cancelBatterySms(t);
  await saveTrip(t);warmAddress('trip',t.id,t.battery_watch.location);
  return {...t.battery_watch,policy:BATTERY_POLICY,sms_attempts:(await Promise.all((t.battery_watch.sms_attempt_ids||[]).map(async k=>store.get('sms_attempt',k)))).filter(Boolean).map(s=>({id:s.id,contact:s.contact,status:s.status}))};
 }));
 app.get('/v1/trips/:id/battery',{preHandler:auth},async req=>{
  const t=await owned('trip',req.params.id,req.owner);return {...(t.battery_watch||{state:'NOT_REGISTERED'}),policy:BATTERY_POLICY,sms_attempts:(await Promise.all((t.battery_watch?.sms_attempt_ids||[]).map(async k=>store.get('sms_attempt',k)))).filter(Boolean).map(s=>({id:s.id,contact:s.contact,status:s.status}))};
 });
 app.post('/v1/battery-demo',{preHandler:auth},async req=>store.atomic(async()=>{
  const recipients=contacts(req.body?.contacts||[]),deliver=req.body?.deliver_sms===true,active=(await store.list('battery_demo',req.owner)).find(d=>d.state==='ARMED'&&d.deadline_ms>now());
  if(deliver&&(recipients.length!==1||!await smsConfigured(recipients[0],req.owner)))throw new ApiError('SMS_UNAVAILABLE','Choose one Circle recipient configured for cloud SMS.',409);
  if(active){if(Boolean(active.deliver_sms)!==deliver||deliver&&active.contacts[0].phone!==recipients[0].phone)throw new ApiError('DEMO_ALREADY_RUNNING','Close the current battery demo before starting another.',409);return {...active,server_now_ms:now()};}
  if(deliver&&(await store.list('battery_demo',req.owner)).some(d=>d.deliver_sms&&now()-d.created_at_ms<60000))throw new ApiError('RATE_LIMITED','Wait a minute before sending another demo SMS.',429,true);
  const demo={id:id(),owner:req.owner,mode:'REHEARSAL',deliver_sms:deliver,created_at_ms:now(),state:'ARMED',percent:5,last_seen_at_ms:now(),deadline_ms:now()+20000,expires_at_ms:now()+300000,location:{latitude:scenario.origin.latitude,longitude:scenario.origin.longitude,timestamp_ms:now(),accuracy:5,address:scenario.origin.label},contacts:recipients.length?recipients:[{name:'Demo companion',phone:'+910000000001'}],sms_attempts:[]};
  return {...await store.put('battery_demo',demo),server_now_ms:now()};
 }));
 app.get('/v1/battery-demo/:id',{preHandler:auth},async req=>{const demo=await owned('battery_demo',req.params.id,req.owner);return {...demo,server_now_ms:now(),sms_attempts:demo.deliver_sms?(await Promise.all(demo.sms_attempts.map(async s=>await store.get('sms_attempt',s.id)||s))):demo.sms_attempts};});
 app.delete('/v1/battery-demo/:id',{preHandler:auth},async req=>store.atomic(async()=>{const d=await owned('battery_demo',req.params.id,req.owner);d.state='CANCELLED';await store.put('battery_demo',d);return {status:'CANCELLED'};}));
 async function deliveryStatus(t){
  const selected=t.sos_channel??channel;
  const field=selected==='sms'?'sms_configured':'voice_configured';
  const eligible=selected==='device'||selected!==channel?0:(await Promise.all(t.contacts.map(async c=>eligibilityFor(c,t.owner)))).filter(value=>value[field]).length;
  return {delivery_ready:t.mode==='REHEARSAL'||eligible>0,eligible_contacts:eligible};
 }
 async function scheduleWatch(t,seconds,start,eventId){
  if(![120,300,600].includes(seconds)&&!(t.mode==='REHEARSAL'&&seconds===20))
   throw new ApiError('INVALID_INTERVAL','Choose a supported check-in interval.');
  if(!Number.isSafeInteger(start)||start>now()+5000||start<now()-600000)
   throw new ApiError('INVALID_SCHEDULE','The check-in schedule is stale. Start a new watch.');
  const key=eventId??('watch-'+id());
  if(typeof key!=='string'||!/^watch-[a-zA-Z0-9-]{1,100}$/.test(key)||key===t.check_in?.id)
   throw new ApiError('INVALID_EVENT','Use a fresh watch ID.');
  const prompt=start+seconds*1000;
  t.check_in={id:key,kind:'PERSONAL',segment_id:'personal',status:'SCHEDULED',repeat_seconds:seconds,
   created_at_ms:start,prompt_at_ms:prompt,deadline_ms:prompt+(t.mode==='REHEARSAL'?20000:120000),
   server_registered_at_ms:now(),companion_seen_at_ms:null,...await deliveryStatus(t)};
  t.state='ACTIVE';
  await openDueWatch(t);
  return saveTrip(t);
 }
 async function openDueWatch(t){
  if(t.state!=='ACTIVE'||t.check_in?.status!=='SCHEDULED'||t.check_in.prompt_at_ms>now())return false;
  t.state='CHECK_IN_PENDING';
  Object.assign(t.check_in,{status:'PENDING'},await deliveryStatus(t));
  return true;
 }
 app.post('/v1/trips/:id/check-ins',{preHandler:auth},async req=>command(req,async ()=>{
  const t=await activeTrip(req.params.id,req.owner),b=req.body||{};
  if(t.state==='SOS_ACTIVE')throw new ApiError('SOS_ACTIVE','An SOS incident is already active.',409);
  if(await openDueWatch(t))await saveTrip(t);
  if(t.check_in?.status==='PENDING')return t;
  const scheduled=t.check_in?.status==='SCHEDULED'?t.check_in:null;
  if(scheduled&&b.kind!=='DEVIATION')throw new ApiError('WATCH_ACTIVE','Stop the current schedule before starting another.',409);
  if(b.kind==='RECURRING')return scheduleWatch(t,b.repeat_seconds,b.started_at_ms??now(),b.event_id);
  const departure=b.kind==='DEVIATION',personal=b.kind==='PERSONAL'||departure;
  const departureFix=departure?validateDeparture(t,b,now()):null;
  if(b.kind!=null&&!['PERSONAL','SEGMENT','DEVIATION'].includes(b.kind))throw new ApiError('INVALID_KIND','Choose a personal or route check-in.');
  const segment=personal?null:t.route.segments.find(s=>s.segment_id===b.segment_id);
  if(!personal&&(t.mode!=='REHEARSAL'||t.route.is_demo_data!==true||!segment||!['MEDIUM','HIGH'].includes(segment.risk_level)))throw new ApiError('INVALID_SEGMENT','This segment does not require a check-in. Use a personal safety watch for live journeys.');
  if(departureFix&&(!t.last_location||departureFix.timestamp_ms>=t.last_location.timestamp_ms))t.last_location=cleanFix(departureFix);
  if(b.location){const fix=location(b.location);if(!Number.isFinite(fix.timestamp_ms)||fix.timestamp_ms>now()+5000||now()-fix.timestamp_ms>600000||!Number.isFinite(fix.accuracy_meters)||!(fix.accuracy_meters>=0&&fix.accuracy_meters<=50))throw new ApiError('INVALID_FIX','Check-ins require a recent, accurate location.');if(!t.last_location||fix.timestamp_ms>=t.last_location.timestamp_ms)t.last_location=cleanFix(fix);}
  if(!personal&&(!t.last_location||segmentDistanceKm(point(t.last_location),t.route.geometry[segment.start_index],t.route.geometry[segment.end_index])>.1))throw new ApiError('LOCATION_MISMATCH','The current location is outside this segment.');
  const seconds=personal?b.window_seconds:(t.mode==='REHEARSAL'?20:300);
  if(!Number.isInteger(seconds)||seconds<(t.mode==='REHEARSAL'?20:60)||seconds>1800)throw new ApiError('INVALID_WINDOW','Choose a watch lasting 1–30 minutes.');
  const windowMs=seconds*1000,deadline=b.deadline_ms??now()+windowMs;
  if(!Number.isFinite(deadline)||deadline>now()+windowMs+5000||deadline<now()-600000)throw new ApiError('INVALID_DEADLINE','The check-in deadline is invalid.');
  // A departure can bring the question forward, never push an existing deadline back.
  t.check_in={id:String(b.event_id||id()),kind:departure?'DEVIATION':personal?'PERSONAL':'SEGMENT',
   segment_id:departure?'departure':personal?'personal':b.segment_id,status:'PENDING',created_at_ms:Math.min(now(),deadline-windowMs),
   deadline_ms:scheduled?Math.min(deadline,scheduled.deadline_ms):deadline,server_registered_at_ms:now(),
   ...(scheduled?{repeat_seconds:scheduled.repeat_seconds}:{}),...await deliveryStatus(t),companion_seen_at_ms:null};
  t.state='CHECK_IN_PENDING';return saveTrip(t);
 }));
 app.post('/v1/trips/:id/check-ins/:eventId/resolve',{preHandler:auth},async req=>command(req,async ()=>{
  const t=await activeTrip(req.params.id,req.owner);if(t.check_in?.id!==req.params.eventId)throw new ApiError('STALE_CHECK_IN','This check-in is no longer current.',409);
  if(await openDueWatch(t))await saveTrip(t);
  if(req.body?.status==='SAFE'){
   const stop=req.body.stop_repeating===true;
   const at=req.body.resolved_at_ms??now();if(!Number.isFinite(at)||at>now()+5000||at<t.check_in.created_at_ms-5000||at<now()-600000)throw new ApiError('INVALID_ACKNOWLEDGEMENT','The acknowledgement time is invalid.');
   if(t.check_in.prompt_at_ms&&!stop&&at<t.check_in.prompt_at_ms)
    throw new ApiError('NOT_DUE','Wait for the safety prompt or stop repeating check-ins.',409);
   if(at>=t.check_in.deadline_ms){if(t.check_in.status==='PENDING')await createSos(req.owner,{trip_id:t.id,trigger:'TIMEOUT'});return store.get('trip',t.id);}
   if(t.check_in.status==='SOS'){const incident=t.sos_id&&await store.get('sos',t.sos_id);if(incident?.trigger!=='TIMEOUT')return t;await cancelIncident(incident);t.sos_id=null;t.device_timeout_id=null;}
   else if(t.check_in.status!=='PENDING'&&!(stop&&t.check_in.status==='SCHEDULED'))return t;
   if(t.check_in.kind==='DEVIATION')t.departure_grace_until_ms=now()+DEVIATION_POLICY.grace_ms;
   if(t.check_in.repeat_seconds&&!stop)return scheduleWatch(t,t.check_in.repeat_seconds,at,req.body.next_event_id);
   t.check_in.status='SAFE';t.state='ACTIVE';return saveTrip(t);
  }
  if(t.check_in.status!=='PENDING')return t;
  if(req.body?.status==='SOS'){await createSos(req.owner,{trip_id:t.id,trigger:'MANUAL'});return store.get('trip',t.id);}throw new ApiError('INVALID_STATUS','Choose SAFE or SOS.');
 }));
 app.post('/v1/trips/:id/end',{preHandler:auth},async req=>command(req,async ()=>{
  const t=await owned('trip',req.params.id,req.owner);if(terminal.has(t.state))return t;
  await sharing.revoke(t);
  await queueArrival(t,req.body);
  if(t.sos_id)await cancelIncident(await owned('sos',t.sos_id,req.owner));await cancelBatterySms(t);if(t.battery_watch){t.battery_watch.state='OFF';t.battery_watch.deadline_ms=null;}t.state=req.body?.cancelled?'CANCELLED':'COMPLETED';t.ended_at_ms=now();if(['SCHEDULED','PENDING'].includes(t.check_in?.status))t.check_in.status='CANCELLED';return saveTrip(t);
 }));
 app.get('/v1/trips/:id/arrival',{preHandler:auth},async req=>{
  const t=await owned('trip',req.params.id,req.owner);
  return {statuses:(await Promise.all((t.arrival_sms_ids||[]).map(async k=>(await store.get('sms_attempt',k))?.status||'UNKNOWN')))};
 });
 app.delete('/v1/trips/:id',{preHandler:auth},async req=>{const t=await owned('trip',req.params.id,req.owner);if(!terminal.has(t.state))throw new ApiError('TRIP_ACTIVE','End this journey before deleting it.',409);await store.deleteJourney(t);return {status:'DELETED'};});
 app.post('/v1/trips/:id/nearby',{preHandler:auth},async req=>{
  await activeTrip(req.params.id,req.owner);
  const origin=freshOrigin(req.body?.origin,now());
  return {places:nearbyPlaces(environment,origin,now()),origin:req.body.origin,dataset_version:environment.version,collected_at:environment.collected_at,stale:walkingStatus()!=='CURRENT',notice:'Mapped facilities; map distance is not walking distance. Opening hours, public entrance and assistance are unconfirmed. Choose a place to request walking access.'};
 });
 app.post('/v1/trips/:id/reroute',{preHandler:auth},async req=>{
  const t=await activeTrip(req.params.id,req.owner);if(t.mode==='REHEARSAL')throw new ApiError('DEMO_ROUTE','Rehearsal uses a recorded route.',409);
  if(!['ACTIVE','CHECK_IN_PENDING'].includes(t.state))throw new ApiError('SOS_ACTIVE','Resolve the current SOS before changing route.',409);
  const origin=freshOrigin(req.body?.origin,now()),areas=[...(t.avoid_areas||[])],areaIds=[...(t.avoid_area_ids||[])];
  if(req.body?.avoid_area_id&&!areaIds.includes(req.body.avoid_area_id))areaIds.push(req.body.avoid_area_id);
  const polygons=areaGeometry(areaIds);checkAreaEndpoints(polygons,origin,point(t.destination));
  const via=req.body?.via_place_id?environment.places.find(p=>p.id===req.body.via_place_id):null;
  if(req.body?.via_place_id&&(!via||!environment.collected_at||now()-Date.parse(environment.collected_at)>30*86400000||segmentDistanceKm(origin,via.point,via.point)*1000>800))throw new ApiError('PLACE_UNAVAILABLE','This facility is unavailable, too far away or from an old map snapshot.',422);
  if(req.body?.avoid_ahead_meters!=null){
   const ahead=req.body.avoid_ahead_meters;if(!Number.isFinite(ahead)||ahead<80||ahead>500)throw new ApiError('INVALID_AVOIDANCE','Choose a stretch 80–500 m ahead.');
   if(areas.length>=5)throw new ApiError('AVOIDANCE_LIMIT','This journey already avoids five areas. Start a new journey to change them.',409);
   const center=pointAhead(t.route.geometry,origin,ahead);
   if(segmentDistanceKm(origin,center,center)*1000<65||segmentDistanceKm(point(t.destination),center,center)*1000<65)throw new ApiError('AVOIDANCE_TOO_CLOSE','That area includes your position or destination. Choose another stretch.',422);
   areas.push({center,radius_meters:35});
  }
  const avoid=combinedAvoidance(areas,polygons);
  const routes=await walkingRoutes(origin,point(t.destination),config.ORS_API_KEY,{...(avoid?{avoid_polygons:avoid}:{}),...(via?{via:via.point}:{})});
  const latest=await activeTrip(t.id,req.owner);if(latest.route.route_revision!==t.route.route_revision||!['ACTIVE','CHECK_IN_PENDING'].includes(latest.state))throw new ApiError('ROUTE_CHANGED','The journey changed while calculating. Request alternatives again.',409);
  const usable=routes.filter(r=>(r.origin_snap_meters||0)<=50&&avoidsAreas(r,areas)&&polygons.every(g=>!routePolygonStretches(r.geometry,g).length)&&(via?r.geometry.some((p,i)=>i>0&&segmentDistanceKm(via.point,r.geometry[i-1],p)*1000<=40):differentAhead(r,t.route,origin)));
  if(!usable.length)throw new ApiError('NO_ALTERNATIVE','No different walking route was found from your position with these avoidances. Your current route and check-in remain active.',422,true);
  const scored=compareRoutes(usable.map(r=>({...assessRoute(r,data,now()),route_revision:(t.route.route_revision||1)+1})),now(),t.preference||'FASTEST',t.max_extra_minutes??5,previewEnabled&&t.condition_preview===true);
  if(via)scored.forEach(r=>{r.via_place={id:via.id,name:via.name,point:via.point,source_url:via.source_url,entrance_status:via.entrance_status};r.decision.summary=`Walk via ${via.name} towards your destination. Check its public entrance and hours; assistance is unconfirmed.`;});
  const proposal={id:t.id,retention_from_ms:store.retention?now():0,owner:t.owner,proposal_id:id(),routes:scored,route:scored[0],origin:req.body.origin,avoid_areas:areas,avoid_area_ids:areaIds,base_revision:t.route.route_revision,expires_at_ms:now()+300000};await store.put('reroute',proposal);
  return {...scored[0],trip_id:t.id,proposal_id:proposal.proposal_id,routes:scored,origin:proposal.origin,avoid_areas:areas,avoid_area_ids:areaIds,expires_at_ms:proposal.expires_at_ms};
 });
 app.post('/v1/trips/:id/route',{preHandler:auth},async req=>command(req,async ()=>{
  const t=await activeTrip(req.params.id,req.owner),proposal=await owned('reroute',t.id,req.owner),body=req.body||{};
  const selected=body.route_id?proposal.routes.find(r=>r.route_id===body.route_id):proposal.route;
  if(body.expected_check_in_id!==undefined&&(body.expected_check_in_id===''?null:body.expected_check_in_id)!==(t.check_in?.status==='PENDING'?t.check_in.id:null))throw new ApiError('CHECK_IN_CHANGED','Your check-in changed. Wait for confirmation and try accepting again.',409,true);
  if(!['ACTIVE','CHECK_IN_PENDING'].includes(t.state)||proposal.expires_at_ms<=now()||proposal.base_revision!==t.route.route_revision||body.proposal_id&&body.proposal_id!==proposal.proposal_id||!selected||(body.route_revision??body.route?.route_revision)!==selected.route_revision)throw new ApiError('INVALID_ROUTE','Calculate the updated route again.',409);
  if(!t.last_location)throw new ApiError('FRESH_GPS_REQUIRED','Wait for a GPS update before accepting this route.',422,true);
  const position=freshOrigin({...t.last_location,accuracy_meters:t.last_location.accuracy_meters??t.last_location.accuracy},now());
  if(segmentDistanceKm(position,point(proposal.origin),point(proposal.origin))*1000>75)throw new ApiError('POSITION_CHANGED','You moved away from the proposed start. Find alternatives again.',409,true);
  t.route=selected;t.departure_grace_until_ms=now()+60000;t.avoid_areas=proposal.avoid_areas;t.avoid_area_ids=proposal.avoid_area_ids||[];await store.remove('reroute',t.id);return saveTrip(t);
 }));
 app.post('/v1/sos',{preHandler:auth},async req=>command(req,async ()=>presentSos(await createSos(req.owner,req.body||{}))));
 app.get('/v1/sos/:id',{preHandler:auth},async req=>presentSos(await owned('sos',req.params.id,req.owner)));
 async function cancelIncident(s){if(s.cancelled)return s;
  if(s.trip_id)await sharing.revoke({owner:s.owner,id:s.trip_id},link=>link.incident===s.id);
  if(s.companion_url)await store.remove('share',digest(s.companion_url.split('/').at(-1)));
  s.cancelled=true;s.status='CANCELLED';addTimeline(s,'CANCELLED','Future escalation cancelled. Messages already sent cannot be recalled.');for(const key of s.attempt_ids){const a=await store.get('attempt',key);if(!finalDelivery.has(a.status)){a.status='CANCELLED';await store.put('attempt',a);}}for(const key of s.sms_attempt_ids||[]){const sms=await store.get('sms_attempt',key);if(sms?.status==='QUEUED'){sms.status='CANCELLED';await store.put('sms_attempt',sms);}}return store.put('sos',s);}
 app.post('/v1/sos/:id/cancel',{preHandler:auth},async req=>command(req,async ()=>{
  const s=await cancelIncident(await owned('sos',req.params.id,req.owner));if(s.trip_id){const t=await store.get('trip',s.trip_id);if(t?.sos_id===s.id&&!terminal.has(t.state)){t.state='ACTIVE';t.sos_id=null;t.device_timeout_id=null;await saveTrip(t);}}return presentSos(s);
 }));
 app.post('/internal/attempts/:id/claim',{preHandler:worker},async req=>{
  if(channel!=='voice')throw new ApiError('DELIVERY_DISABLED','Automated calls are disabled.',409);
  const attempt=await store.get('attempt',req.params.id),incident=attempt&&await store.get('sos',attempt.incident_id);
  if(attempt?.mode==='LIVE'&&attempt.status==='DISPATCHING'&&incident?.location&&!incident.location.address){const address=await resolveAddress(incident.location);if(address){const latest=await store.get('sos',incident.id);latest.location.address=address;await store.put('sos',latest);}}
  return store.atomic(async ()=>{
  const a=await store.get('attempt',req.params.id);if(!a||a.mode!=='LIVE'||a.status!=='DISPATCHING'||a.provider==='plivo')throw new ApiError('ALREADY_CLAIMED','This attempt is unavailable or already claimed.',409);
  const s=await store.get('sos',a.incident_id);if(s?.sos_channel!=='voice'||expiredAlert(s)||expiredCall(a)||a.provider==='plivo'||!(await eligibilityFor(a.contact,a.owner)).voice_configured||s.cancelled||s.status==='ACKNOWLEDGED')throw new ApiError('CANCELLED','This alert is closed.',409);a.status='REQUESTED';await store.put('attempt',a);
  const base=config.PUBLIC_BASE_URL.replace(/\/$/,'');
  return {attempt_id:a.id,to:a.contact.phone,message:voiceAlertMessage(s,now()),callback_url:`${base}/v1/provider/twilio/status?attempt_id=${a.id}`,ack_url:`${base}/v1/provider/twilio/ack?attempt_id=${a.id}`};
 });});
 app.post('/internal/attempts/:id/result',{preHandler:worker},async req=>{const a=await store.get('attempt',req.params.id);if(!a||a.provider==='plivo')throw new ApiError('NOT_FOUND','Attempt missing.',404);
  const sid=req.body?.call_sid;
  if(!['REQUESTED','REQUEST_UNKNOWN','RINGING','IN_PROGRESS'].includes(a.status)&&!finalDelivery.has(a.status))throw new ApiError('ALREADY_CLAIMED','Claim the call before recording a result.',409);
  if(sid&&(!/^CA[a-f0-9]{32}$/i.test(sid)||a.provider_id&&sid!==a.provider_id))throw new ApiError('INVALID_PROVIDER_ID','Invalid call ID.');
  await updateAttempt(a,sid?'REQUESTED':req.body?.outcome_unknown?'REQUEST_UNKNOWN':'FAILED',sid);return {status:'ok'};});
 app.post('/internal/sms/:id/claim',{preHandler:worker},async req=>store.atomic(async ()=>{
  const sms=await store.get('sms_attempt',req.params.id);if(!sms||sms.status!=='DISPATCHING')throw new ApiError('ALREADY_CLAIMED','This SMS is unavailable or already claimed.',409);
  if(!await smsConfigured(sms.contact,sms.owner))throw new ApiError('DELIVERY_DISABLED','Cloud SMS is disabled or unavailable for this contact.',409);
  const incident=independentSms.has(sms.purpose)?null:await store.get('sos',sms.incident_id);
  if(['COMPANION','VERIFY'].includes(sms.purpose)){
    if(!await sharing.active(sms))throw new ApiError('CANCELLED','This journey link is closed.',409);
  }else if(sms.purpose==='BATTERY'){if(!await activeBatterySms(sms))throw new ApiError('CANCELLED','The phone reconnected or this battery watch ended.',409);}
  else if(sms.purpose==='BATTERY_DEMO'){if(!await activeBatteryDemoSms(sms))throw new ApiError('CANCELLED','The battery demo was closed or expired.',409);}
  else if(sms.purpose==='ARRIVAL'){if(!await arrivalActive(sms))throw new ApiError('CANCELLED','This arrival update expired.',409);}
  else if(expiredAlert(incident)||incident.cancelled)throw new ApiError('CANCELLED','This alert was cancelled or expired.',409);
  sms.status='REQUESTED';await store.put('sms_attempt',sms);
  return {attempt_id:sms.id,to:sms.contact.phone,message:independentSms.has(sms.purpose)?(await sharing.message(sms,null)??sms.message):smsAlertMessage({...incident,companion_url:await sharing.message(sms,incident)}),callback_url:`${config.PUBLIC_BASE_URL.replace(/\/$/,'')}/v1/provider/twilio/sms-status?attempt_id=${sms.id}`};
 }));
 app.post('/internal/sms/:id/result',{preHandler:worker},async req=>{
  const sms=await store.get('sms_attempt',req.params.id);if(!sms)throw new ApiError('NOT_FOUND','SMS attempt missing.',404);
  if(!['REQUESTED','REQUEST_UNKNOWN','SENDING','SENT','DELIVERED','UNDELIVERED','FAILED'].includes(sms.status))throw new ApiError('ALREADY_CLAIMED','Claim the SMS before recording a result.',409);
  const sid=req.body?.message_sid;if(sid&&!/^SM[a-f0-9]{32}$/i.test(sid))throw new ApiError('INVALID_PROVIDER_ID','Invalid message ID.');
  await updateSms(sms,sid?'REQUESTED':req.body?.outcome_unknown?'REQUEST_UNKNOWN':'FAILED',sid);return {status:'ok'};
 });
 app.post('/v1/trips/:id/companion-sms',{preHandler:auth},async req=>command(req,async ()=>{
   const trip=await activeTrip(req.params.id,req.owner);
   if(trip.mode!=='LIVE')throw new ApiError('PRACTICE_ONLY','Practice does not send real messages.',409);
   const [recipient]=contacts([req.body?.contact]);
   if(!trip.contacts.some(c=>c.phone===recipient.phone))throw new ApiError('CONTACT_REQUIRED','Choose a synced Circle contact.',409);
   if(!await smsConfigured(recipient,req.owner))throw new ApiError('SMS_UNAVAILABLE',(await eligibilityFor(recipient,req.owner)).sms_reason,409);
   const recent=(await store.list('sms_attempt',req.owner)).find(s=>s.purpose==='COMPANION'&&s.trip_id===trip.id&&s.contact.phone===recipient.phone&&now()-s.created_at_ms<60000&&['QUEUED','DISPATCHING','REQUESTED','REQUEST_UNKNOWN','SENDING','SENT','DELIVERED'].includes(s.status));
   if(recent)return {id:recent.id,contact:recent.contact,status:recent.status};
   const shareId=id(),attemptId=id();
   await store.put('share',{id:shareId,owner:req.owner,trip_id:trip.id,phone:recipient.phone,pending:attemptId,expires_at_ms:now()+sharing.duration*60000,retention_from_ms:store.retention?now():0});
   const sms={id:attemptId,owner:req.owner,purpose:'COMPANION',trip_id:trip.id,share_id:shareId,contact:recipient,mode:'LIVE',status:'QUEUED',provider_id:null,created_at_ms:now(),updated_at_ms:now()};
   await store.put('sms_attempt',sms);return {id:sms.id,contact:recipient,status:sms.status};
 }));
 app.get('/v1/companion-sms/:id',{preHandler:auth},async req=>{const sms=await owned('sms_attempt',req.params.id,req.owner);if(sms.purpose!=='COMPANION')throw new ApiError('NOT_FOUND','Companion message not found.',404);return {id:sms.id,contact:sms.contact,status:sms.status};});
 function validateSignature(req){
  if(plivo||!config.TWILIO_AUTH_TOKEN||!config.PUBLIC_BASE_URL)throw new ApiError('UNAUTHORIZED','Callbacks are not configured.',403);
  const url=config.PUBLIC_BASE_URL.replace(/\/$/,'')+req.raw.url;
  const input=url+Object.keys(req.body||{}).sort().map(k=>k+req.body[k]).join('');
  const signature=createHmac('sha1',config.TWILIO_AUTH_TOKEN).update(input).digest('base64'),given=String(req.headers['x-twilio-signature']||'');
  if(Buffer.byteLength(given)!==Buffer.byteLength(signature)||!timingSafeEqual(Buffer.from(given),Buffer.from(signature)))throw new ApiError('UNAUTHORIZED','Invalid callback signature.',403);
 }
 async function validateTwilio(req){
  validateSignature(req);
  const a=await store.get('attempt',req.query.attempt_id),sid=req.body?.CallSid;
  if(!a||a.provider==='plivo'||a.mode!=='LIVE'||!/^CA[a-f0-9]{32}$/i.test(sid||'')||['QUEUED','DISPATCHING','UNAVAILABLE','CANCELLED'].includes(a.status)||a.provider_id&&a.provider_id!==sid)throw new ApiError('INVALID_CALLBACK','Unknown call.',400);return a;
 }
 app.post('/v1/provider/twilio/status',async req=>{const a=await validateTwilio(req);const statuses={initiated:'REQUESTED',queued:'REQUESTED',ringing:'RINGING','in-progress':'IN_PROGRESS',completed:'COMPLETED_UNCONFIRMED','no-answer':'NO_ANSWER',busy:'BUSY',failed:'FAILED',canceled:'CANCELLED'};const status=Object.hasOwn(statuses,req.body.CallStatus)&&statuses[req.body.CallStatus];if(status)await updateAttempt(a,status,req.body.CallSid);return {status:'ok'};});
 app.post('/v1/provider/twilio/ack',async(req,reply)=>{const a=await validateTwilio(req);if(req.body.Digits==='1')await updateAttempt(a,'ACKNOWLEDGED',req.body.CallSid);
  const confirmed=(await store.get('attempt',a.id)).status==='ACKNOWLEDGED';
  const message=confirmed?'Thank you. Your acknowledgement has been recorded.':'No acknowledgement was recorded. Please contact the traveller directly.';
  return reply.type('text/xml').send(`<Response><Say>${message}</Say><Hangup/></Response>`);});
 app.post('/v1/provider/twilio/sms-status',async req=>{
  validateSignature(req);const sms=await store.get('sms_attempt',req.query.attempt_id),sid=req.body.MessageSid;
  if(!sms||!/^SM[a-f0-9]{32}$/i.test(sid||'')||sms.provider_id&&sms.provider_id!==sid||['QUEUED','UNAVAILABLE','CANCELLED'].includes(sms.status))throw new ApiError('INVALID_CALLBACK','Unknown SMS.',400);
  const statuses={accepted:'REQUESTED',queued:'REQUESTED',sending:'SENDING',sent:'SENT',delivered:'DELIVERED',undelivered:'UNDELIVERED',failed:'FAILED'};
  const status=Object.hasOwn(statuses,req.body.MessageStatus)&&statuses[req.body.MessageStatus];if(status)await updateSms(sms,status,sid);return {status:'ok'};
 });
 app.register(async shareApi=>{
  // Rehearsals need no input. Older clients can label an empty POST as binary.
  // Keep compatibility local to this endpoint and reject unsupported nonempty bodies.
  shareApi.addContentTypeParser('*',{parseAs:'buffer'},(_,body,done)=>{
   if(body.length===0)return done(null,{});
   done(new ApiError('UNSUPPORTED_MEDIA_TYPE','Unsupported Media Type',415));
  });
  shareApi.post('/v1/trips/:id/share',{preHandler:auth},async req=>store.atomic(async()=>{
   const t=await activeTrip(req.params.id,req.owner);
   return sharing.invite(t,req.body?.phone);
  }));
 });
 app.get('/share/:token/data',async req=>{const {trip:t,share}=await sharing.authorize(req);
  const alert=t.sos_id?await store.get('sos',t.sos_id):null;
  return {push:push.settings(share,t),started_at_ms:t.started_at_ms,expires_at_ms:share.expires_at_ms,alert_at_ms:alert?.created_at_ms??null,
   alert_status:alert?.status??null,
   state:t.state,destination:t.destination.label,location:alert?.location&&(!t.last_location||alert.location.timestamp_ms>=t.last_location.timestamp_ms)?alert.location:t.last_location,geometry:t.route.geometry,mode:t.mode,check_in:t.check_in,server_now_ms:now()};});
 app.post('/share/:token/companion',async req=>store.atomic(async ()=>{
  const {trip:t}=await sharing.authorize(req);
  if(t.check_in?.status!=='PENDING'||req.body?.event_id!==t.check_in.id||t.check_in.deadline_ms<=now())throw new ApiError('STALE_CHECK_IN','This watch is no longer pending.',409);
  // A verified guardian can acknowledge watching only, it cannot resolve SAFE or extend the deadline.
  if(!t.check_in.companion_seen_at_ms){t.check_in.companion_seen_at_ms=now();await saveTrip(t);}
  return {status:'WATCHING',at_ms:t.check_in.companion_seen_at_ms};
 }));
 app.delete('/v1/trips/:id/share',{preHandler:auth},async req=>store.atomic(async ()=>{
  const t=await owned('trip',req.params.id,req.owner);
  await sharing.revoke(t);
  if(t.sos_id){const alert=await owned('sos',t.sos_id,req.owner);alert.sharing_stopped=true;await store.put('sos',alert);}
  return {status:'REVOKED'};
 }));
 const page=readFileSync(new URL('./share.html',import.meta.url),'utf8');
 const scriptHash=createHash('sha256').update(page.split('<script>')[1].split('</script>')[0]).digest('base64');
 app.get('/share/:token',async(req,reply)=>reply
   .header('Content-Security-Policy',`default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; connect-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
   .type('text/html').send(page));
 let swept=0,nextSmsSweep=0;
 async function checkDeadlines(){
  if(now()-swept>=3600000){const at=now();await store.purgeRegistrations(at,true);await store.sweep(at);swept=at;}
  if(store.hasWork&&!await store.hasWork(now()))return false;
  await store.atomic(async()=>{
   // SMS callbacks can be delayed or lost. Never mark an unanswered request delivered.
   if(now()>=nextSmsSweep){
    nextSmsSweep=now()+60000;
    for(const incident of await store.due('sos',now())){
     if(incident.sos_channel==='sms'&&incident.status==='CONTACTING'&&expiredAlert(incident)){
      await refreshSmsStatus(incident);await store.put('sos',incident);
     }
    }
   }
   // Refresh in the background so provider outages never delay a check-in deadline.
   void recipients.refresh();
   const trips=await store.due('trip',now());
   for(const t of trips)if(!terminal.has(t.state)&&t.mode==='LIVE'&&t.battery_watch?.state==='ARMED'&&t.battery_watch.deadline_ms<=now()){
    const watch=t.battery_watch;if(t.last_location&&(!watch.location||t.last_location.timestamp_ms>watch.location.timestamp_ms))watch.location=t.last_location;
    watch.state='ALERTED';watch.alerted_at_ms=now();watch.alert_id=id();watch.sms_attempt_ids=[];
    for(const contact of t.contacts){const ready=await smsConfigured(contact,t.owner),sms={id:id(),owner:t.owner,purpose:'BATTERY',trip_id:t.id,alert_id:watch.alert_id,contact,mode:'LIVE',status:ready?'QUEUED':'UNAVAILABLE',unavailable_reason:ready?null:(await eligibilityFor(contact,t.owner)).sms_reason,provider_id:null,message:batterySmsMessage(watch,now()),created_at_ms:now(),updated_at_ms:now()};watch.sms_attempt_ids.push(sms.id);await store.put('sms_attempt',sms);}
    await saveTrip(t);
   }
   for(const demo of await store.due('battery_demo',now())){
    if(demo.expires_at_ms<=now()){await store.remove('battery_demo',demo.id);continue;}
    if(demo.state==='ARMED'&&demo.deadline_ms<=now()){
     demo.state='ALERTED';demo.message=batterySmsMessage(demo,now(),true);
     demo.sms_attempts=(await Promise.all(demo.contacts.map(async contact=>{
      if(!demo.deliver_sms)return {contact,status:'SIMULATED',message:demo.message};
      const ready=await smsConfigured(contact,demo.owner),sms={id:id(),owner:demo.owner,purpose:'BATTERY_DEMO',demo_id:demo.id,contact,mode:'LIVE',status:ready?'QUEUED':'UNAVAILABLE',message:demo.message,provider_id:null,created_at_ms:now(),updated_at_ms:now()};await store.put('sms_attempt',sms);return {id:sms.id,contact,status:sms.status};
     })));await store.put('battery_demo',demo);
    }
   }
   for(const t of trips){
    if(await openDueWatch(t))await saveTrip(t);
    if(t.state==='CHECK_IN_PENDING'&&t.check_in?.status==='PENDING'&&t.check_in.deadline_ms<=now())
     await createSos(t.owner,{trip_id:t.id,trigger:'TIMEOUT'});
   }
  });
  return true;
 }
 registerPlivo(app,{config,store,now,updateAttempt});
 async function sendVoice(a){
  const result=await dial(config,a,options.dispatch);
  const latest=await store.get('attempt',a.id);
  if(!latest||finalDelivery.has(latest.status))return;
  if(result.request){latest.request_id=result.request;await store.put('attempt',latest);}
  // A signed callback can arrive before the REST response.
  if(latest?.status==='DISPATCHING')await updateAttempt(latest,result.status);
 }
 async function tick(){
  const work=await checkDeadlines();workerAt=now();if(!work)return;
  // A previous dispatch can yield while another incident is cancelled or acknowledged.
  for(const snapshot of await store.due('attempt',now())){
   if(snapshot.mode==='LIVE'&&!finalDelivery.has(snapshot.status)&&expiredCall(snapshot)&&
      (snapshot.status!=='QUEUED'||snapshot.provider==='plivo')){
    const expired=await store.get('attempt',snapshot.id);
    if(expired&&!finalDelivery.has(expired.status))await updateAttempt(expired,'COMPLETED_UNCONFIRMED');
    continue;
   }
   if(!['QUEUED','DISPATCHING','RINGING'].includes(snapshot.status))continue;
   const a=await store.get('attempt',snapshot.id);if(!a)continue;
   if(a.mode==='LIVE'&&a.status==='DISPATCHING'&&now()-a.updated_at_ms>60000){await updateAttempt(a,'REQUEST_UNKNOWN');continue;}
   if(a.mode==='REHEARSAL'&&!finalDelivery.has(a.status)&&a.status!=='UNAVAILABLE'){
    const elapsed=now()-a.created_at_ms;if(elapsed>6000)await updateAttempt(a,a.contact_index===0?'NO_ANSWER':'ACKNOWLEDGED');else if(elapsed>2000&&a.status==='QUEUED')await updateAttempt(a,'RINGING');
   }else if(a.mode==='LIVE'&&a.status==='QUEUED'){
    const readiness=await eligibilityFor(a.contact,a.owner);
    if(channel!=='voice'||(await store.get('sos',a.incident_id))?.sos_channel!=='voice'||(a.provider==='plivo')!==plivo){await updateAttempt(a,'UNAVAILABLE');continue;}
    if(expiredAlert(await store.get('sos',a.incident_id))){
      a.unavailable_reason='Alert too old to initiate another call.';await updateAttempt(a,'UNAVAILABLE');continue;
    }
    if(plivo&&(await store.list('attempt',a.owner)).some(other=>other.id!==a.id&&other.provider==='plivo'&&other.mode==='LIVE'&&other.contact.phone===a.contact.phone&&other.dispatched_at_ms>now()-60000)){
      a.unavailable_reason='A call was recently requested for this contact. Use the phone dialer.';await updateAttempt(a,'UNAVAILABLE');continue;
    }
    if(!readiness.voice_configured){a.unavailable_reason=readiness.voice_reason;await store.put('attempt',a);await updateAttempt(a,'UNAVAILABLE');continue;}
    a.status='DISPATCHING';a.dispatched_at_ms=a.updated_at_ms=now();await store.put('attempt',a);
    if(plivo){await sendVoice(a);continue;}
    try{const r=await (options.dispatch||fetch)(config.N8N_WEBHOOK_URL,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-Worker-Token':config.WORKER_TOKEN},body:JSON.stringify({attempt_id:a.id,api_base_url:config.PUBLIC_BASE_URL}),signal:AbortSignal.timeout(15000)});if(!r.ok){const latest=await store.get('attempt',a.id);if(latest?.status==='DISPATCHING')await updateAttempt(latest,'FAILED');}}
    catch{const latest=await store.get('attempt',a.id);if(latest?.status==='DISPATCHING'){audit('delivery_unknown');latest.status='REQUEST_UNKNOWN';await store.put('attempt',latest);const s=await store.get('sos',a.incident_id);addTimeline(s,'REQUEST_UNKNOWN','Call request outcome is unknown. No duplicate call will be placed; use the device call or text options.');await store.put('sos',s);}}
   }
  }
  for(const snapshot of await store.due('sms_attempt',now())){
   if(!['QUEUED','DISPATCHING'].includes(snapshot.status))continue;
   const sms=await store.get('sms_attempt',snapshot.id);if(!sms)continue;
   if(sms.status==='DISPATCHING'&&now()-sms.updated_at_ms>60000){await updateSms(sms,'REQUEST_UNKNOWN');continue;}
   if(sms.status!=='QUEUED')continue;
   const incident=independentSms.has(sms.purpose)?null:await store.get('sos',sms.incident_id);
   const active=sms.purpose==='ARRIVAL'?await arrivalActive(sms)
    :['COMPANION','VERIFY'].includes(sms.purpose)?await sharing.active(sms)
    :sms.purpose==='BATTERY'?await activeBatterySms(sms)
    :sms.purpose==='BATTERY_DEMO'?await activeBatteryDemoSms(sms)
    :incident&&!incident.cancelled&&!expiredAlert(incident);
   if(!active){
    if(incident)await updateSms(sms,'CANCELLED');
    else{sms.status='CANCELLED';await store.put('sms_attempt',sms);}
    continue;
   }
   if(!await smsConfigured(sms.contact,sms.owner)){await updateSms(sms,'UNAVAILABLE');continue;}
   sms.status='DISPATCHING';sms.updated_at_ms=now();await store.put('sms_attempt',sms);
   try{const response=await (options.dispatch||fetch)(config.N8N_WEBHOOK_URL,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-Worker-Token':config.WORKER_TOKEN},body:JSON.stringify({channel:'SMS',attempt_id:sms.id,api_base_url:config.PUBLIC_BASE_URL}),signal:AbortSignal.timeout(15000)});if(!response.ok){const latest=await store.get('sms_attempt',sms.id);if(latest?.status==='DISPATCHING')await updateSms(latest,'FAILED');}}
   catch{const latest=await store.get('sms_attempt',sms.id);if(latest?.status==='DISPATCHING')await updateSms(latest,'REQUEST_UNKNOWN');}
  }
 }
 let dispatching=null,pushing=null,checking=null;
 const interval=options.disableWorker?null:setInterval(async()=>{
  try{
   if(!pushing)pushing=push.tick().catch(()=>audit('worker_failure')).finally(()=>{pushing=null;});
   if(dispatching){
    if(!checking)checking=checkDeadlines().then(()=>{workerAt=now();}).catch(()=>audit('worker_failure')).finally(()=>{checking=null;});
   }
   else dispatching=tick().catch(()=>audit('worker_failure')).finally(()=>{dispatching=null;});
  }catch{audit('worker_failure');}
 },1000);
 app.addHook('onClose',async()=>{if(interval)clearInterval(interval);await Promise.all([dispatching,pushing,checking]);if(!options.store||options.closeStore)await store.close();});
 app.decorate('store',store);app.decorate('tick',async()=>{await tick();await push.tick();});
 return app;
}
