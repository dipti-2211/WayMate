import test from 'node:test';
import assert from 'node:assert/strict';
import {buildApp,enrollment_code} from './fixture.js';
import {validateDeparture,protection,departureContacts} from '../src/deviation.js';
import {voiceAlertMessage,smsAlertMessage} from '../src/alert_messages.js';

const start=Date.parse('2026-10-03T12:00:00Z'),route={route_id:'walk',geometry:[[88.43,22.57],[88.43,22.58]],distance_meters:1112,duration_seconds:900,route_revision:1,steps:[]};
const origin={longitude:88.43,latitude:22.57},destination={longitude:88.43,latitude:22.58};
const trip={route,origin,destination,departure_protection:{enabled:true,window_seconds:120}};
const readings=()=>Array.from({length:10},(_,i)=>({longitude:88.431,latitude:22.574+i*.00001,accuracy_meters:5,timestamp_ms:start+i*5000,sequence:i}));
const body=()=>({route_revision:1,window_seconds:120,fixes:readings()});
test('departure requires opted-in sustained accurate evidence; jumps, gaps, old routes, endpoints and uncertain GPS fail',()=>{
 assert.equal(validateDeparture(trip,body(),start+45000).sequence,9);
 assert.throws(()=>validateDeparture({...trip,departure_protection:{enabled:false}},body(),start+45000),e=>e.code==='PROTECTION_DISABLED');
 for(const alter of [b=>b.route_revision=2,b=>b.fixes=b.fixes.slice(0,3),b=>b.fixes[5].accuracy_meters=90,b=>b.fixes[5].timestamp_ms=b.fixes[4].timestamp_ms,b=>b.fixes[5].longitude=88.45,b=>b.fixes[5].longitude=88.43,b=>b.window_seconds=300]){const b=body();alter(b);assert.throws(()=>validateDeparture(trip,b,start+45000));}
 assert.throws(()=>validateDeparture(trip,body(),start+90000));
 assert.throws(()=>validateDeparture({...trip,departure_grace_until_ms:start+180000},body(),start+45000));
 const b=body();b.fixes.forEach(f=>{f.longitude=88.4301;f.latitude=22.5701});assert.throws(()=>validateDeparture(trip,b,start+45000));
 assert.deepEqual(protection(null),{enabled:false,window_seconds:120});assert.throws(()=>protection({enabled:'true',window_seconds:120}));
});
async function client(enabled=true){let time=start+45000;const app=buildApp({disableWorker:true,now:()=>time,routeLive:async()=>[structuredClone(route)],config:{INCIDENT_DATA_PATH:'',WALKING_DATA_PATH:'',LIVE_ALERTS_ENABLED:'false'}});
 const token=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json().session_token;let i=0;
 const call=(method,url,payload,k)=>app.inject({method,url,payload,headers:{authorization:'Bearer '+token,'idempotency-key':k||String(i++)}});
 const p=(await call('POST','/v1/plans',{mode:'LIVE',origin,destination})).json();
 const t=(await call('POST','/v1/trips',{plan_id:p.id,route_id:p.routes[0].route_id,departure_protection:{enabled,window_seconds:120},contacts:[]})).json();
 return {app,call,t,advance:ms=>time+=ms};
}
test('departure timer is idempotent, survives phone absence, escalates once and explains departure in calls/SMS',async()=>{
 const c=await client();try{
  const b={...body(),kind:'DEVIATION',event_id:'departure-check'};
  const first=await c.call('POST',`/v1/trips/${c.t.id}/check-ins`,b,'departure');assert.equal(first.statusCode,200);assert.equal(first.json().check_in.kind,'DEVIATION');assert.equal(first.json().check_in.deadline_ms,start+165000);
  assert.equal((await c.call('POST',`/v1/trips/${c.t.id}/check-ins`,b,'departure')).json().check_in.id,'departure-check');
  const pending=(await c.call('POST',`/v1/trips/${c.t.id}/check-ins`,{kind:'PERSONAL',window_seconds:300})).json();assert.equal(pending.check_in.deadline_ms,first.json().check_in.deadline_ms);
  c.advance(121000);await c.app.tick();await c.app.tick();assert.equal(c.app.store.list('sos').length,1);
  const incident=c.app.store.list('sos')[0];assert.equal(incident.check_in_kind,'DEVIATION');assert.match(voiceAlertMessage(incident),/moving away from their planned route/);assert.match(smsAlertMessage(incident),/moving away from their planned route/);
 }finally{await c.app.close();}
});
test('SAFE gives a detour grace period; ending closes departure escalation and disabled protection refuses it',async()=>{
 const c=await client();try{
  await c.call('POST',`/v1/trips/${c.t.id}/check-ins`,{...body(),kind:'DEVIATION',event_id:'departure-check'});
  const safe=(await c.call('POST',`/v1/trips/${c.t.id}/check-ins/departure-check/resolve`,{status:'SAFE'})).json();assert.equal(safe.state,'ACTIVE');assert.equal(safe.departure_grace_until_ms,start+225000);
  assert.equal((await c.call('POST',`/v1/trips/${c.t.id}/check-ins`,{...body(),kind:'DEVIATION'})).statusCode,409);
  c.advance(300000);await c.app.tick();assert.equal(c.app.store.list('sos').length,0);await c.call('POST',`/v1/trips/${c.t.id}/end`,{});
  assert.equal((await c.call('POST',`/v1/trips/${c.t.id}/check-ins`,{...body(),kind:'DEVIATION'})).statusCode,409);
 }finally{await c.app.close();}
 const disabled=await client(false);try{assert.equal((await disabled.call('POST',`/v1/trips/${disabled.t.id}/check-ins`,{...body(),kind:'DEVIATION'})).statusCode,409);}finally{await disabled.app.close();}
});
test('a missed departure with delivery disabled does not mint a reusable guardian link',async()=>{
 let time=start+45000;const app=buildApp({disableWorker:true,now:()=>time,routeLive:async()=>[structuredClone(route)],config:{INCIDENT_DATA_PATH:'',WALKING_DATA_PATH:'',LIVE_ALERTS_ENABLED:'false',LIVE_SMS_ENABLED:'false',PUBLIC_BASE_URL:'https://api.example.test'}});
 try{const token=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json().session_token;let n=0;const call=(method,url,payload)=>app.inject({method,url,payload,headers:{authorization:'Bearer '+token,'idempotency-key':String(n++)}});
  const p=(await call('POST','/v1/plans',{mode:'LIVE',origin,destination})).json(),t=(await call('POST','/v1/trips',{plan_id:p.id,route_id:p.routes[0].route_id,departure_protection:{enabled:true,window_seconds:120},contacts:[{name:'Isolated test contact',phone:'+919999999999'}]})).json();
  await call('POST',`/v1/trips/${t.id}/check-ins`,{...body(),kind:'DEVIATION',event_id:'departure-check'});time+=121000;await app.tick();
  assert.equal(app.store.list('sos')[0].companion_url,undefined);
  assert.equal(app.store.list('share').length,0);
  assert.equal(app.store.list('attempt').length,0);
  assert.deepEqual(app.store.list('sms_attempt'),[]);
  assert.equal(app.store.list('sos')[0].status,'DEVICE_ONLY');
  assert.equal(app.store.get('trip',t.id).device_timeout_id,'departure-check');
 }finally{await app.close();}
});

test('late timeout from a resolved check cannot start a new incident or replace another watch',async()=>{
 const c=await client();
 try{
  const path='/v1/trips/'+c.t.id+'/check-ins';
  const missed={trigger:'TIMEOUT',trip_id:c.t.id,check_in_id:'departure-old',deadline_ms:start+165000};
  await c.call('POST',path,{...body(),kind:'DEVIATION',event_id:missed.check_in_id});
  await c.call('POST',path+'/departure-old/resolve',{status:'SAFE'});
  c.advance(121000);
  assert.equal((await c.call('POST','/v1/sos',missed)).statusCode,409);
  await c.call('POST',path,{kind:'PERSONAL',window_seconds:120,event_id:'watch-new'});
  assert.equal((await c.call('POST','/v1/sos',missed)).statusCode,409);
  assert.equal(c.app.store.list('sos').length,0);
  assert.equal(c.app.store.get('trip',c.t.id).check_in.id,'watch-new');
 }finally{await c.app.close();}
});

for(const channel of ['sms','voice'])test('departure prioritizes the nearby contact via '+channel+' only and deduplicates late phone timeout',async()=>{
 let time=start+45000,seq=0;
 const people=[{name:'First',phone:'+12025550101',area:{label:'Museum',longitude:88.445,latitude:22.574}},
               {name:'Near',phone:'+12025550102',area:{label:'Park',longitude:88.431,latitude:22.574}}];
 const jobs=[];
 const app=buildApp({disableWorker:true,now:()=>time,routeLive:async()=>[structuredClone(route)],
  dispatch:async(_,options)=>{jobs.push(JSON.parse(options.body));return {ok:true};},
  config:{SOS_CHANNEL:channel,INCIDENT_DATA_PATH:'',WALKING_DATA_PATH:'',TRIAL_SYNC_VERIFIED_RECIPIENTS:'false',LIVE_ALERTS_ENABLED:'true',LIVE_SMS_ENABLED:'true',
   PUBLIC_BASE_URL:'https://api.invalid',N8N_WEBHOOK_URL:'https://worker.invalid',WORKER_TOKEN:'worker',TWILIO_AUTH_TOKEN:'test',
   TEST_RECIPIENT_ALLOWLIST:people.map(p=>p.phone).join(',')}});
 try{
  const token=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json().session_token;
  const post=async(url,payload={})=>{
   const result=await app.inject({method:'POST',url,payload,headers:{authorization:'Bearer '+token,'idempotency-key':String(seq++),'x-worker-token':'worker'}});
   assert.equal(result.statusCode,200,result.body);return result.json();
  };
  const plan=await post('/v1/plans',{mode:'LIVE',origin,destination});
  const t=await post('/v1/trips',{plan_id:plan.id,route_id:plan.routes[0].route_id,departure_protection:trip.departure_protection,contacts:people});
  const root='/v1/trips/'+t.id;
  await post(root+'/check-ins',{...body(),event_id:'departure-test',kind:'DEVIATION'});
  time+=119000;
  await post(root+'/locations',{latitude:22.575,longitude:88.432,accuracy_meters:8,sequence:time,timestamp_ms:time});
  await app.tick();assert.equal(jobs.length,0);
  time+=1000;await app.tick();await app.tick();
  assert.equal(jobs.length,channel==='sms'?2:1);
  const incident=await post('/v1/sos',{trip_id:t.id,trigger:'TIMEOUT',check_in_id:'departure-test'});
  assert.equal(app.store.list('sos').length,1);
  assert.equal(incident.contacts[0].area,undefined);
  if(channel==='sms'){
   assert.deepEqual(incident.attempts,[]);
   assert.ok(jobs.every(j=>j.channel==='SMS'));
   assert.equal(incident.sms_attempts[0].contact.phone,people[1].phone);
   assert.equal(incident.sms_attempts.length,2);
   const paths=[];
   for(const sms of incident.sms_attempts){
    const claim=await post('/internal/sms/'+sms.id+'/claim');
    assert.match(claim.message,/GPS accuracy \+\/- 8 m/);
    assert.ok(claim.message.includes('https://www.google.com/maps/place/22.575,88.432'));
    const path=claim.message.match(/\/share\/[a-f0-9]{48}/)[0];paths.push(path);
    assert.equal((await app.inject({url:path+'/data'})).statusCode,403);
   }
   await post('/v1/sos/'+incident.id+'/cancel');
   assert.equal(new Set(paths).size,2);for(const path of paths)assert.equal((await app.inject({url:path+'/data'})).statusCode,410);
  }else{
   assert.deepEqual(incident.sms_attempts,[]);
   const first='/internal/attempts/'+incident.attempts[0].id;
   const voice=await post(first+'/claim');
   assert.equal(voice.to,people[1].phone);
   assert.match(voice.message,/planned route/);
   assert.match(voice.message,/latitude 22.57500, longitude 88.43200/);
   const sid='CA'+'1'.repeat(32);
   await post(first+'/result',{call_sid:sid});
   const {createHmac}=await import('node:crypto');
   const callback=async(url,payload)=>{
    const signature=createHmac('sha1','test').update(url+Object.keys(payload).sort().map(k=>k+payload[k]).join('')).digest('base64');
    return app.inject({method:'POST',url,headers:{'x-twilio-signature':signature},payload});
   };
   for(let i=0;i<2;i++)assert.equal((await callback(voice.callback_url,{CallSid:sid,CallStatus:'no-answer'})).statusCode,200);
   await app.tick();
   assert.equal(jobs.length,2);
   const second=await post('/internal/attempts/'+jobs[1].attempt_id+'/claim');
   assert.equal(second.to,people[0].phone);
   assert.equal((await callback(second.ack_url,{Digits:'1'})).statusCode,400);
   assert.equal((await callback(second.ack_url,{CallSid:'CA'+'2'.repeat(32),Digits:'1'})).statusCode,200);
   assert.equal(app.store.get('sos',incident.id).status,'ACKNOWLEDGED');
  }
 }finally{await app.close();}
});

test('missing, distant, stale or uncertain locations preserve Circle order',()=>{
 const fix=readings()[0],a={area:{...origin,longitude:89}},b={area:{...destination,longitude:88.9}},c={area:fix};
 for(const p of [null,{...fix,accuracy_meters:101},{...fix,timestamp_ms:start-120001}]){
  assert.deepEqual(departureContacts([a,b,c],p,start),[a,b,c]);
 }
 assert.deepEqual(departureContacts([{},a,b],fix,start),[{},a,b]);
 assert.deepEqual(departureContacts([{},a,b,c],fix,start),[c,{},a,b]);
});
