import test from 'node:test';
import {createHmac} from 'node:crypto';
import assert from 'node:assert/strict';
import {buildApp,enrollment_code,verifyInvitation} from './fixture.js';

async function setup(t,overrides={}){
 let now=Date.now(),seq=0;
 const jobs=[],contacts=[{name:'One',phone:'+12025550101'},{name:'Two',phone:'+12025550102'}];
 const app=buildApp({disableWorker:true,now:()=>now,dispatch:async(_,o)=>{jobs.push(JSON.parse(o.body));return {ok:true}},config:{
  ENROLLMENT_CODE:'',LIVE_ALERTS_ENABLED:'true',LIVE_SMS_ENABLED:'true',N8N_WEBHOOK_URL:'https://worker.invalid',
  WORKER_TOKEN:'worker',PUBLIC_BASE_URL:'https://api.invalid',TWILIO_AUTH_TOKEN:'test',TRIAL_SYNC_VERIFIED_RECIPIENTS:'false',
  TEST_RECIPIENT_ALLOWLIST:contacts[0].phone
 }});
 t.after(()=>app.close());
 const session=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json();
 const call=(path,payload,key=String(seq++))=>app.inject({method:payload?'POST':'GET',url:'/v1/trips/trip'+path,payload,headers:{authorization:'Bearer '+session.session_token,'idempotency-key':key}});
 app.store.put('trip',{id:'trip',owner:session.installation_id,mode:'LIVE',state:'ACTIVE',contacts,started_at_ms:now-120000,route:{geometry:[[88.35,22.56],[88.36,22.57]]},destination:{label:'Destination'},version:1,...overrides});
 const claim=id=>app.inject({method:'POST',url:'/internal/sms/'+id+'/claim',payload:{},headers:{'x-worker-token':'worker'}});
 return {app,jobs,call,claim,body:{notify_arrival:true,arrived_at_ms:now},advance:ms=>{now+=ms}};
}

test('arrival sends once to eligible contacts only, closes sharing and reports actual SMS state',async t=>{
 const {app,call,jobs,claim,body}=await setup(t);
 const invite=(await call('/share',{phone:app.store.get('trip','trip').contacts[0].phone})).json(),url=new URL(invite.url).pathname+'/data';
 const view=(await app.inject({url,headers:await verifyInvitation(app,invite)})).json();
 assert.ok(view.expires_at_ms>view.started_at_ms);
 assert.equal(view.contacts,undefined);
 assert.equal(view.owner,undefined);
 for(const key of ['one','one','two'])assert.equal((await call('/end',body,key)).statusCode,200);
 assert.equal((await app.inject(url)).statusCode,410);
 assert.deepEqual((await call('/arrival')).json().statuses,['QUEUED','UNAVAILABLE']);
 await app.tick();await app.tick();
 assert.equal(jobs.length,1);
 const id=jobs[0].attempt_id;
 const sms=(await claim(id)).json();
 assert.match(sms.message,/confirmed they arrived safely/);
 assert.doesNotMatch(sms.message,/https|Destination|SOS/);
 assert.equal((await claim(id)).statusCode,409);
 assert.deepEqual((await call('/arrival')).json().statuses,['REQUESTED','UNAVAILABLE']);
 assert.equal((await app.inject('/v1/trips/trip/arrival')).statusCode,401);
 const other=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json();
 assert.equal((await app.inject({url:'/v1/trips/trip/arrival',headers:{authorization:'Bearer '+other.session_token}})).statusCode,404);
 const callback='/v1/provider/twilio/sms-status?attempt_id='+id;
 const form={MessageSid:'SM'+'a'.repeat(32),MessageStatus:'delivered'};
 const signature=createHmac('sha1','test').update('https://api.invalid'+callback+Object.keys(form).sort().map(k=>k+form[k]).join('')).digest('base64');
 const response=await app.inject({method:'POST',url:callback,headers:{'content-type':'application/x-www-form-urlencoded','x-twilio-signature':signature},payload:new URLSearchParams(form).toString()});
 assert.equal(response.statusCode,200);
 assert.deepEqual((await call('/arrival')).json().statuses,['DELIVERED','UNAVAILABLE']);
});

test('practice, cancellation, SOS, stale or missing consent suppress arrival SMS',async t=>{
 for(const [trip,change] of [[{mode:'REHEARSAL'},{}],[{state:'SOS_ACTIVE'},{}],[{},{cancelled:true}],[{},{arrived_at_ms:0}],[{},{notify_arrival:false}],[{contacts:[]},{}]]){
  const {app,call,body,jobs}=await setup(t,trip);
  assert.equal((await call('/end',{...body,...change})).statusCode,200);
  await app.tick();assert.equal(jobs.length,0);assert.equal(app.store.list('sms_attempt').length,0);
 }
});

test('expired arrival cannot dispatch or be claimed',async t=>{
 for(const sent of [true,false]){
  const {app,call,jobs,claim,body,advance}=await setup(t);
  await call('/end',body);
  if(sent)await app.tick();
  advance(300001);
  if(sent)assert.equal((await claim(jobs[0].attempt_id)).statusCode,409);
  else {await app.tick();assert.equal(jobs.length,0);assert.equal((await call('/arrival')).json().statuses[0],'CANCELLED')}
 }
});
