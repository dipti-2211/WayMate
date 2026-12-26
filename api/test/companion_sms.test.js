import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {buildApp,enrollment_code,verifyInvitation} from './fixture.js';
import {trialRecipientRegistry,deliveryAvailability} from '../src/delivery.js';
const contacts=[{name:'One',phone:'+919999999999'},{name:'Two',phone:'+918888888888'}];
const config={LIVE_ALERTS_ENABLED:'true',LIVE_SMS_ENABLED:'true',N8N_WEBHOOK_URL:'https://cloud.example/webhook',WORKER_TOKEN:'worker',PUBLIC_BASE_URL:'https://api.example',TWILIO_AUTH_TOKEN:'token',TEST_RECIPIENT_ALLOWLIST:contacts.map(c=>c.phone).join(',')};
async function client(overrides={}){
 const jobs=[];const app=buildApp({disableWorker:true,config:{...config,...overrides},dispatch:async(u,o)=>{jobs.push(JSON.parse(o.body));return {ok:true};}});
 const session=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json();let n=0;
 const call=(method,url,payload,key)=>app.inject({method,url,payload,headers:{authorization:'Bearer '+session.session_token,'idempotency-key':key||'cmd-'+n++}});
 app.store.put('trip',{id:'trip',owner:session.installation_id,mode:'LIVE',state:'CHECK_IN_PENDING',contacts,route:{geometry:[[88.35,22.56],[88.36,22.57]]},destination:{label:'Destination'},check_in:{id:'watch',status:'PENDING',deadline_ms:Date.now()+300000},version:1});
 const worker=(url,payload={})=>app.inject({method:'POST',url,payload,headers:{'x-worker-token':'worker'}});
 return {app,call,worker,jobs};
}
test('companion SMS chooses exactly one recipient, survives replay and reports signed delivery without resolving the watch',async()=>{
 const c=await client();try{
  const before=c.app.store.get('trip','trip');const request={contact:contacts[1]};
  const sent=(await c.call('POST','/v1/trips/trip/companion-sms',request,'send-once')).json();assert.equal(sent.status,'QUEUED');
  assert.equal((await c.call('POST','/v1/trips/trip/companion-sms',request,'send-once')).json().id,sent.id);
  assert.equal((await c.call('POST','/v1/trips/trip/companion-sms',request)).json().id,sent.id);
  assert.equal(c.app.store.list('sms_attempt').length,1);await c.app.tick();await c.app.tick();assert.equal(c.jobs.length,1);assert.equal(c.jobs[0].channel,'SMS');
  const claim=await c.worker(`/internal/sms/${sent.id}/claim`);assert.equal(claim.statusCode,200);assert.equal(claim.json().to,contacts[1].phone);
  const link=claim.json().message.match(/https:\/\/api.example\/share\/([a-f0-9]+)/)[1];assert.equal((await c.app.inject({url:`/share/${link}/data`})).statusCode,403);
  const path='/share/'+link;
  assert.equal((await c.app.inject({method:'POST',url:path+'/code',payload:{}})).statusCode,200);
  await c.app.tick();
  const otp=c.app.store.list('sms_attempt').find(a=>a.purpose==='VERIFY');
  const codeMessage=(await c.worker('/internal/sms/'+otp.id+'/claim')).json();
  assert.equal(codeMessage.to,contacts[1].phone);
  const headers=await verifyInvitation(c.app,{url:'https://api.example'+path,code:codeMessage.message.match(/\d{8}/)[0]});
  assert.equal((await c.app.inject({url:path+'/data',headers})).statusCode,200);
  assert.equal((await c.worker(`/internal/sms/${sent.id}/claim`)).statusCode,409);
  const body={MessageSid:'SM'+'a'.repeat(32),MessageStatus:'delivered'},url=`/v1/provider/twilio/sms-status?attempt_id=${sent.id}`;
  const signature=createHmac('sha1',config.TWILIO_AUTH_TOKEN).update(config.PUBLIC_BASE_URL+url+Object.keys(body).sort().map(k=>k+body[k]).join('')).digest('base64');
  assert.equal((await c.app.inject({method:'POST',url,headers:{'content-type':'application/x-www-form-urlencoded','x-twilio-signature':signature},payload:new URLSearchParams(body).toString()})).statusCode,200);
  assert.equal((await c.call('GET',`/v1/companion-sms/${sent.id}`)).json().status,'DELIVERED');
  assert.deepEqual(c.app.store.get('trip','trip'),before);assert.equal(c.app.store.list('sos').length,0);
  await c.call('DELETE','/v1/trips/trip/share');assert.equal((await c.app.inject({url:`/share/${link}/data`})).statusCode,410);
 }finally{await c.app.close();}
});
test('ended journeys, unconfigured recipients, practice and link revocation cannot queue live companion SMS',async()=>{
 const c=await client();try{
  assert.equal((await c.call('POST','/v1/trips/trip/companion-sms',{contact:{name:'Other',phone:'+917777777777'}})).statusCode,409);
  assert.equal((await c.call('POST','/v1/trips/trip/companion-sms',{})).statusCode,400);
  const t=c.app.store.get('trip','trip');t.mode='REHEARSAL';c.app.store.put('trip',t);assert.equal((await c.call('POST','/v1/trips/trip/companion-sms',{contact:contacts[0]})).statusCode,409);
  t.mode='LIVE';c.app.store.put('trip',t);await c.call('POST','/v1/trips/trip/companion-sms',{contact:contacts[0]});await c.call('DELETE','/v1/trips/trip/share');await c.app.tick();assert.equal(c.jobs.length,0);assert.equal(c.app.store.list('sms_attempt')[0].status,'CANCELLED');
  t.state='COMPLETED';c.app.store.put('trip',t);assert.equal((await c.call('POST','/v1/trips/trip/companion-sms',{contact:contacts[1]})).statusCode,409);
  assert.equal((await c.app.inject({url:'/v1/companion-sms/anything'})).statusCode,401);
 }finally{await c.app.close();}
});
test('Circle changes update future journey alerts without changing an existing SOS or pending deadline',async()=>{
 const c=await client();try{
  const before=c.app.store.get('trip','trip');const updated=(await c.call('POST','/v1/trips/trip/contacts',{contacts:[contacts[1]]})).json();assert.deepEqual(updated.check_in,before.check_in);
  const first=(await c.call('POST','/v1/sos',{trip_id:'trip'})).json();assert.deepEqual(first.contacts,[contacts[1]]);
  await c.call('POST','/v1/trips/trip/contacts',{contacts});assert.deepEqual(c.app.store.get('sos',first.id).contacts,[contacts[1]]);
  await c.call('POST',`/v1/sos/${first.id}/cancel`,{});const next=(await c.call('POST','/v1/sos',{trip_id:'trip'})).json();assert.equal(next.sms_attempts.length,2);
 }finally{await c.app.close();}
});
test('trial recipient sync only enables verified IDs on an active Trial account and keeps explicit paid allowlists',async()=>{
 for(const type of ['Trial','Full']){
  const cfg={...config,TEST_RECIPIENT_ALLOWLIST:contacts[0].phone,TRIAL_SYNC_VERIFIED_RECIPIENTS:'true',TWILIO_ACCOUNT_SID:'AC'+'a'.repeat(32)};let requests=0;
  const registry=trialRecipientRegistry(cfg,{fetcher:async url=>{requests++;return {ok:true,json:async()=>url.endsWith('.json')?{type,status:'active'}:{outgoing_caller_ids:contacts.map(c=>({phone_number:c.phone}))}};}});
  await registry.refresh();await registry.refresh();assert.equal(requests,type==='Trial'?2:1);
  assert.equal(deliveryAvailability(cfg,contacts[1]).sms_configured,type==='Trial');assert.equal(deliveryAvailability(cfg,contacts[0]).voice_configured,false);
  assert.equal(deliveryAvailability({...cfg,SOS_CHANNEL:'voice'},contacts[0]).voice_configured,true);
  assert.equal(deliveryAvailability(cfg,{phone:'+917777777777'}).sms_configured,false);
 }
});

test('phone and server timeouts share one SMS per recipient and deletion removes linked SMS',async t=>{
 const c=await client();t.after(()=>c.app.close());
 const store=c.app.store,trip=store.get('trip','trip');
 trip.check_in.deadline_ms=Date.now()-1000;store.put('trip',trip);
 const request={trip_id:'trip',trigger:'TIMEOUT',check_in_id:'watch'};
 await Promise.all([c.app.tick(),c.call('POST','/v1/sos',request,'phone-timeout')]);
 await c.call('POST','/v1/sos',request,'phone-timeout');await c.app.tick();
 assert.equal(store.list('sos').length,1);
 assert.equal(store.list('attempt').length,0);
 assert.deepEqual(c.jobs.map(j=>j.channel),['SMS','SMS']);
 assert.deepEqual(store.list('sms_attempt').map(s=>s.contact.phone).sort(),contacts.map(s=>s.phone).sort());
 store.put('sms_attempt',{id:'otherTrip',trip_id:'other',owner:trip.owner});
 store.put('sms_attempt',{id:'direct',trip_id:trip.id,owner:trip.owner});
 assert.equal((await c.call('POST','/v1/trips/trip/end',{})).statusCode,200);
 assert.equal((await c.call('DELETE','/v1/trips/trip')).statusCode,200);
 assert.deepEqual(store.list('sms_attempt').map(s=>s.id),['otherTrip']);
 assert.equal(store.list('sos').length,0);
});

test('device SOS ignores a requested voice override and never issues a cloud job',async t=>{
 const disabled={LIVE_ALERTS_ENABLED:'false',LIVE_SMS_ENABLED:'false'};
 const c=await client({...disabled,SOS_CHANNEL:'device'});t.after(()=>c.app.close());
 const status=(await c.call('POST','/v1/delivery/check',{contacts})).json();
 assert.ok(status.contacts.every(x=>!x.voice_configured&&!x.sms_configured));
 const results=await Promise.all([1,2,3].map(()=>c.call('POST','/v1/sos',{mode:'LIVE',contacts,trigger:'MANUAL',sos_channel:'voice'})));
 const first=results[0].json();
 assert.equal(first.status,'DEVICE_ONLY');assert.equal(first.sos_channel,'device');
 assert.ok(results.every(x=>x.statusCode===200&&x.json().id===first.id));
 await c.app.tick();
 for(const kind of ['sms_attempt','attempt'])assert.equal(c.app.store.list(kind).length,0);
 assert.deepEqual(c.jobs,[]);
 let requests=0;
 await trialRecipientRegistry({...config,...disabled,TRIAL_SYNC_VERIFIED_RECIPIENTS:'true',TWILIO_ACCOUNT_SID:'AC'+'a'.repeat(32)},
     {fetcher:async()=>{requests++;throw Error('unexpected provider lookup');}}).refresh(true);
 assert.equal(requests,0);
});

test('device trip stays device-only after cloud activation, server timeout and phone retry',async t=>{
 const c=await client();t.after(()=>c.app.close());
 const store=c.app.store,trip=store.get('trip','trip');
 trip.sos_channel='device';trip.check_in.deadline_ms=Date.now()-1000;store.put('trip',trip);
 await c.app.tick();
 const request={trip_id:'trip',trigger:'TIMEOUT',check_in_id:'watch'};
 const sos=(await c.call('POST','/v1/sos',request)).json();
 assert.equal(sos.status,'DEVICE_ONLY');assert.equal(store.get('trip','trip').device_timeout_id,'watch');
 await c.app.tick();
 assert.equal(store.list('sos').length,1);
 for(const kind of ['sms_attempt','attempt'])assert.equal(store.list(kind).length,0);
 assert.deepEqual(c.jobs,[]);
 assert.equal((await c.call('POST','/v1/sos/'+sos.id+'/cancel',{})).statusCode,200);
 assert.equal(store.get('trip','trip').device_timeout_id,null);
 const manual=(await c.call('POST','/v1/sos',{trip_id:'trip'})).json();
 assert.equal(manual.status,'DEVICE_ONLY');
 assert.equal(store.get('trip','trip').device_timeout_id,null);
});

test('registered timer reports only the configured cloud channel and never assumes SIM availability',async t=>{
 const c=await client();t.after(()=>c.app.close());
 for(const [channel,expected] of [['device',0],['voice',0],['sms',2]]){
  const trip=c.app.store.get('trip','trip');
  Object.assign(trip,{state:'ACTIVE',sos_channel:channel,check_in:null});
  c.app.store.put('trip',trip);
  const res=await c.call('POST','/v1/trips/trip/check-ins',{event_id:'timer-'+channel,kind:'PERSONAL',window_seconds:120});
  assert.equal(res.statusCode,200);
  const check=res.json().check_in;
  assert.equal(check.delivery_ready,expected>0);
  assert.equal(check.eligible_contacts,expected);
 }
 assert.deepEqual(c.jobs,[]);
});
