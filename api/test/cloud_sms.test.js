import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {buildApp,enrollment_code} from './fixture.js';

const config={LIVE_ALERTS_ENABLED:'true',LIVE_SMS_ENABLED:'true',N8N_WEBHOOK_URL:'https://cloud.example/webhook/sheshield-delivery',WORKER_TOKEN:'worker',PUBLIC_BASE_URL:'https://api.example',TWILIO_AUTH_TOKEN:'test-token',TEST_RECIPIENT_ALLOWLIST:'+919999999999,+918888888888'};
const contacts=[{name:'One',phone:'+919999999999'},{name:'Two',phone:'+918888888888'}];
async function client(overrides={},dispatch=async()=>({ok:true})){
 const app=buildApp({disableWorker:true,config:{...config,...overrides},dispatch});
 const session=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json();let counter=0;
 const call=(method,url,payload,key)=>app.inject({method,url,payload,headers:{authorization:'Bearer '+session.session_token,'idempotency-key':key||'cmd-'+counter++}});
 const worker=(url,payload={})=>app.inject({method:'POST',url,headers:{'x-worker-token':'worker'},payload});
 function callback(attempt,payload,signature){const url=`/v1/provider/twilio/sms-status?attempt_id=${attempt}`;const input=config.PUBLIC_BASE_URL+url+Object.keys(payload).sort().map(k=>k+payload[k]).join('');return app.inject({method:'POST',url,headers:{'content-type':'application/x-www-form-urlencoded','x-twilio-signature':signature||createHmac('sha1',config.TWILIO_AUTH_TOKEN).update(input).digest('base64')},payload:new URLSearchParams(payload).toString()});}
 return {app,call,worker,callback};
}
test('cloud SMS queues once per contact and command replay does not duplicate requests',async()=>{
 const jobs=[];const c=await client({},async(url,options)=>{jobs.push(JSON.parse(options.body));return {ok:true};});
 try{const body={mode:'LIVE',contacts};const first=(await c.call('POST','/v1/sos',body,'sos')).json();const repeat=(await c.call('POST','/v1/sos',body,'sos')).json();assert.equal(first.id,repeat.id);assert.equal(first.sms_attempts.length,2);
  await c.app.tick();await c.app.tick();assert.equal(jobs.filter(j=>j.channel==='SMS').length,2);assert.equal(jobs.filter(j=>!j.channel).length,0);
  assert.deepEqual(first.attempts,[]);assert.equal(first.sos_channel,'sms');assert.equal(c.app.store.list('attempt').length,0);
  const sms=first.sms_attempts[0];const claim=await c.worker(`/internal/sms/${sms.id}/claim`);assert.equal(claim.statusCode,200);assert.ok(claim.json().message.includes('No location was shared'));assert.equal(claim.json().to,contacts[0].phone);assert.equal((await c.worker(`/internal/sms/${sms.id}/claim`)).statusCode,409);
  const sid='SM'+'a'.repeat(32);assert.equal((await c.worker(`/internal/sms/${sms.id}/result`,{message_sid:sid})).statusCode,200);
  assert.equal((await c.callback(sms.id,{MessageSid:sid,MessageStatus:'sent'})).statusCode,200);assert.equal(c.app.store.get('sms_attempt',sms.id).status,'SENT');
  await c.callback(sms.id,{MessageSid:sid,MessageStatus:'queued'});assert.equal(c.app.store.get('sms_attempt',sms.id).status,'SENT');
  await c.callback(sms.id,{MessageSid:sid,MessageStatus:'delivered'});await c.callback(sms.id,{MessageSid:sid,MessageStatus:'failed'});assert.equal(c.app.store.get('sms_attempt',sms.id).status,'DELIVERED');assert.notEqual(c.app.store.get('sos',first.id).status,'ACKNOWLEDGED');
  assert.equal((await c.callback(sms.id,{MessageSid:'SM'+'b'.repeat(32),MessageStatus:'delivered'})).statusCode,400);
  assert.equal((await c.callback(sms.id,{MessageSid:sid,MessageStatus:'delivered'},'invalid')).statusCode,403);
 }finally{await c.app.close();}
});
test('disabled cloud SMS, missing callbacks and unapproved recipients never dispatch a text',async()=>{
 for(const overrides of [{LIVE_SMS_ENABLED:'false'},{LIVE_ALERTS_ENABLED:'false'},{TWILIO_AUTH_TOKEN:''},{TEST_RECIPIENT_ALLOWLIST:''}]){
  const jobs=[];const c=await client({SOS_CHANNEL:'sms',...overrides},async(url,options)=>{jobs.push(JSON.parse(options.body));return {ok:true};});
  try{const incident=(await c.call('POST','/v1/sos',{mode:'LIVE',contacts})).json();assert.ok(incident.sms_attempts.every(s=>s.status==='UNAVAILABLE'));await c.app.tick();assert.equal(jobs.length,0);}finally{await c.app.close();}
 }
});
test('SMS cancellation prevents queued delivery; an uncertain dispatch is never blindly repeated',async()=>{
 const jobs=[];const c=await client({},async(url,options)=>{const job=JSON.parse(options.body);jobs.push(job);if(job.channel==='SMS')throw Error('lost response');return {ok:true};});
 try{const first=(await c.call('POST','/v1/sos',{mode:'LIVE',contacts})).json();await c.call('POST',`/v1/sos/${first.id}/cancel`,{});await c.app.tick();assert.equal(jobs.length,0);assert.ok(c.app.store.list('sms_attempt').every(s=>s.status==='CANCELLED'));
  const next=(await c.call('POST','/v1/sos',{mode:'LIVE',contacts})).json();await c.app.tick();await c.app.tick();assert.equal(jobs.filter(j=>j.channel==='SMS').length,2);assert.ok(next.sms_attempts.every(s=>c.app.store.get('sms_attempt',s.id).status==='REQUEST_UNKNOWN'));
 }finally{await c.app.close();}
});
test('SMS claimed before cancellation can still report delivery without acknowledging safety',async()=>{
 const c=await client();try{const incident=(await c.call('POST','/v1/sos',{mode:'LIVE',contacts})).json();await c.app.tick();const sms=incident.sms_attempts[0];await c.worker(`/internal/sms/${sms.id}/claim`);await c.call('POST',`/v1/sos/${incident.id}/cancel`,{});
  await c.callback(sms.id,{MessageSid:'SM'+'c'.repeat(32),MessageStatus:'delivered'});assert.equal(c.app.store.get('sms_attempt',sms.id).status,'DELIVERED');assert.equal(c.app.store.get('sos',incident.id).status,'CANCELLED');
 }finally{await c.app.close();}
});
test('n8n Cloud worker has separate voice and SMS branches and builds valid encoded SMS fields',()=>{
 const workflow=JSON.parse(readFileSync(new URL('../../n8n/workflows/04_cloud_delivery_v2.json',import.meta.url)));
 const nodes=Object.fromEntries(workflow.nodes.map(n=>[n.name,n]));assert.equal(nodes['Delivery Job'].parameters.authentication,'headerAuth');assert.equal(workflow.connections['Is SMS Job'].main[0][0].node,'Claim SMS');assert.equal(workflow.connections['Is SMS Job'].main[1][0].node,'Claim Attempt');
 const message='Help & location unavailable.';const build=new Function('$input','$',nodes['Build SMS'].parameters.jsCode);
 const result=build({first:()=>({json:{attempt_id:'test',to:contacts[0].phone,message,callback_url:'https://api.example/status'}})},()=>({first:()=>({json:{from_number:'+12345678901'}})}));const form=new URLSearchParams(result[0].json.form_body);assert.equal(form.get('Body'),message);assert.equal(form.get('To'),contacts[0].phone);assert.equal(form.get('From'),'+12345678901');
 assert.equal(nodes['Send SMS'].parameters.genericAuthType,'httpBasicAuth');assert.equal(nodes['Claim SMS'].parameters.genericAuthType,'httpHeaderAuth');assert.equal(nodes['Record SMS Result'].parameters.genericAuthType,'httpHeaderAuth');
 assert.equal(workflow.settings.saveDataSuccessExecution,'none');
});
test('persisted SMS work is not dispatched after live delivery is disabled on restart',async()=>{
 const jobs=[];const c=await client({SOS_CHANNEL:'sms',LIVE_ALERTS_ENABLED:'false'},async(url,options)=>{jobs.push(options);return {ok:true};});
 try{
  const incident=(await c.call('POST','/v1/sos',{mode:'LIVE',contacts})).json();
  const sms=c.app.store.get('sms_attempt',incident.sms_attempts[0].id);sms.status='QUEUED';c.app.store.put('sms_attempt',sms);
  await c.app.tick();assert.equal(jobs.length,0);assert.equal(c.app.store.get('sms_attempt',sms.id).status,'UNAVAILABLE');
 }finally{await c.app.close();}
});
test('a cloud job accepted without a claim becomes outcome unknown without another request',async()=>{
 let time=Date.now(),requests=0;const app=buildApp({disableWorker:true,now:()=>time,config,dispatch:async()=>{requests++;return {ok:true};}});
 try{
  const s=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json();
  const incident=(await app.inject({method:'POST',url:'/v1/sos',headers:{authorization:'Bearer '+s.session_token,'idempotency-key':'watchdog'},payload:{mode:'LIVE',contacts}})).json();
  await app.tick();const before=requests;time+=61000;await app.tick();await app.tick();assert.equal(requests,before);assert.ok(incident.sms_attempts.every(s=>app.store.get('sms_attempt',s.id).status==='REQUEST_UNKNOWN'));assert.equal(requests,2);assert.deepEqual(incident.attempts,[]);
 }finally{await app.close();}
});
test('queued voice work cannot dispatch after cloud calling is disabled on restart',async()=>{
 const jobs=[];const c=await client({SOS_CHANNEL:'voice',LIVE_ALERTS_ENABLED:'false'},async(u,o)=>{jobs.push(o);return {ok:true};});
 try{
  const incident=(await c.call('POST','/v1/sos',{mode:'LIVE',contacts:[contacts[0]]})).json();
  const attempt=c.app.store.get('attempt',incident.attempts[0].id);attempt.status='QUEUED';c.app.store.put('attempt',attempt);
  await c.app.tick();assert.equal(jobs.length,0);assert.equal(c.app.store.get('attempt',attempt.id).status,'UNAVAILABLE');assert.equal(c.app.store.get('sos',incident.id).status,'UNAVAILABLE');
 }finally{await c.app.close();}
});

test('a worker result binds the provider ID before the first SMS callback',async()=>{
 const c=await client();
 try{
  const incident=(await c.call('POST','/v1/sos',{mode:'LIVE',contacts})).json();
  await c.app.tick();
  const id=incident.sms_attempts[0].id;
  await c.worker('/internal/sms/'+id+'/claim');
  const sid='SM'+'c'.repeat(32);
  await c.worker('/internal/sms/'+id+'/result',{message_sid:sid});
  assert.equal(c.app.store.get('sms_attempt',id).provider_id,sid);
  assert.equal((await c.callback(id,{MessageSid:'SM'+'b'.repeat(32),MessageStatus:'delivered'})).statusCode,400);
 }finally{await c.app.close();}
});

test('a cancellation while dispatch waits cannot revive a later queued incident',async()=>{
 let next,waiting;
 const blocked=new Promise(resolve=>{waiting=resolve;});
 const jobs=[];
 const c=await client({SOS_CHANNEL:'voice'},async(url,options)=>{
  jobs.push(JSON.parse(options.body));
  if(jobs.length===1){waiting();await new Promise(resolve=>{next=resolve;});}
  return {ok:true};
 });
 try{
  const first=(await c.call('POST','/v1/sos',{mode:'LIVE',contacts})).json();
  const other=(await c.app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json();
  const headers={authorization:'Bearer '+other.session_token,'idempotency-key':'other'};
  const second=(await c.app.inject({method:'POST',url:'/v1/sos',headers,payload:{mode:'LIVE',contacts}})).json();
  const tick=c.app.tick();await blocked;
  const later=jobs[0].attempt_id===first.attempts[0].id?second:first;
  const path='/v1/sos/'+later.id+'/cancel';
  if(later===first)await c.call('POST',path,{});
  else await c.app.inject({method:'POST',url:path,headers:{...headers,'idempotency-key':'cancel'},payload:{}});
  next();await tick;
  assert.equal(c.app.store.get('attempt',later.attempts[0].id).status,'CANCELLED');
  assert.equal(jobs.filter(j=>!j.channel).length,1);
 }finally{await c.app.close();}
});

test('a slow voice dispatch cannot stop another deadline or overwrite an accepted claim',async t=>{
 t.mock.timers.enable({apis:['setInterval']});
 let time=Date.now(),finish;
 const response=new Promise(resolve=>{finish=resolve;});
 const app=buildApp({now:()=>time,config:{...config,SOS_CHANNEL:'voice',ENROLLMENT_CODE:'test-service-0123',DATABASE_PATH:':memory:',LIVE_SMS_ENABLED:'false',TRIAL_SYNC_VERIFIED_RECIPIENTS:'false'},dispatch:()=>response});
 try{
  const {session_token}=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code:'test-service-0123'}})).json();
  const headers={authorization:'Bearer '+session_token,'idempotency-key':'first'};
  const first=(await app.inject({method:'POST',url:'/v1/sos',headers,payload:{mode:'LIVE',contacts}})).json();
  const attempt=first.attempts[0].id;
  t.mock.timers.tick(1000);
  const claim=await app.inject({method:'POST',url:'/internal/attempts/'+attempt+'/claim',headers:{'x-worker-token':'worker'},payload:{}});
  assert.equal(claim.statusCode,200);
  app.store.put('trip',{id:'second',owner:'other',mode:'LIVE',state:'CHECK_IN_PENDING',contacts:[],
   check_in:{id:'watch',status:'PENDING',deadline_ms:time+1000,kind:'PERSONAL'}});
  time+=1000;t.mock.timers.tick(1000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(app.store.get('trip','second').state,'SOS_ACTIVE');
  finish({ok:false});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(app.store.get('attempt',attempt).status,'REQUESTED');
  assert.equal(app.store.list('attempt').length,1);
 }finally{finish({ok:false});await app.close();}
});

function outageFixture(t,channel='sms'){
 let now=Date.now();
 const jobs=[];
 const app=buildApp({disableWorker:true,now:()=>now,config:{...config,SOS_CHANNEL:channel,VOICE_PROVIDER:'twilio'},
  dispatch:async(_url,options)=>{jobs.push(JSON.parse(options.body));throw Error('Simulated callback loss');}});
 t.after(()=>app.close());
 const create=async()=>{
  const session=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json();
  const response=await app.inject({method:'POST',url:'/v1/sos',payload:{mode:'LIVE',contacts},
   headers:{authorization:'Bearer '+session.session_token,'idempotency-key':'new-outage'}});
  assert.equal(response.statusCode,200);
  return response.json();
 };
 return {app,jobs,create,advance:ms=>now+=ms};
}

for(const channel of ['sms','voice'])test('a worker restart cannot initiate hour-old '+channel+' requests',async t=>{
 const {app,jobs,create,advance}=outageFixture(t,channel);
 const incident=await create();
 advance(3600000);
 await app.tick();await app.tick();
 assert.equal(jobs.length,0);
 assert.notEqual(app.store.get('sos',incident.id).status,'CONTACTING');
 assert.ok(app.store.list('sms_attempt').every(row=>row.status==='CANCELLED'));
});

test('lost call callback advances once to a different contact without redialing',async t=>{
 const {app,jobs,create,advance}=outageFixture(t,'voice');
 const incident=await create();
 await app.tick();
 advance(179999);await app.tick();
 const voice=()=>jobs.filter(job=>!job.channel);
 assert.equal(voice().length,1);
 advance(2);await app.tick();await app.tick();await app.tick();
 assert.equal(voice().length,2);
 assert.deepEqual(voice().map(job=>app.store.get('attempt',job.attempt_id).contact.phone),contacts.map(c=>c.phone));
 assert.equal(jobs.filter(job=>job.channel==='SMS').length,0);
 advance(180001);await app.tick();
 assert.equal(app.store.get('sos',incident.id).status,'EXHAUSTED');
});

test('separately enabled voice mode never also queues an SOS text',async t=>{
 const c=await client({SOS_CHANNEL:'voice'});t.after(()=>c.app.close());
 const first=(await c.call('POST','/v1/sos',{mode:'LIVE',contacts})).json();
 assert.deepEqual(first.sms_attempts,[]);await c.app.tick();
  const voiceClaim=await c.worker(`/internal/attempts/${first.attempts[0].id}/claim`);assert.equal(voiceClaim.statusCode,200);assert.ok(!/location|latitude|longitude|unavailable|error/i.test(voiceClaim.json().message));assert.ok(voiceClaim.json().message.includes('Press 1'));
});

test('SMS-only readiness matches dispatch, clients cannot force voice and failed texts never call',async t=>{
 const jobs=[];
 const c=await client({},async(_,opt)=>{jobs.push(JSON.parse(opt.body));return {ok:false};});
 t.after(()=>c.app.close());
 const ready=(await c.app.inject('/ready')).json();
 assert.equal(ready.live_alerts,false);
 assert.equal(ready.cloud_sms,true);
 assert.equal(ready.sos_channel,'sms');
 const check=(await c.call('POST','/v1/delivery/check',{contacts})).json();
 assert.ok(check.contacts.every(x=>!x.voice_configured&&x.sms_configured));
 const data={mode:'LIVE',contacts,trigger:'MANUAL',sos_channel:'voice'};
 const alerts=await Promise.all(Array.from({length:8},()=>c.call('POST','/v1/sos',data)));
 assert.ok(alerts.every(x=>x.statusCode===200));
 assert.equal(new Set(alerts.map(x=>x.json().id)).size,1);
 const incident=alerts[0].json();
 assert.equal(incident.sos_channel,'sms');
 await c.app.tick();await c.app.tick();
 assert.deepEqual(jobs.map(j=>j.channel),['SMS','SMS']);
 assert.equal(c.app.store.get('sos',incident.id).status,'UNAVAILABLE');
 assert.deepEqual(c.app.store.list('attempt'),[]);
});

test('a carrier receipt is separate from acknowledgement, even with multiple contacts',async t=>{
 const c=await client();t.after(()=>c.app.close());
 const incident=(await c.call('POST','/v1/sos',{mode:'LIVE',contacts})).json();
 await c.app.tick();
 for(const [index,sms] of incident.sms_attempts.entries()){
  assert.equal((await c.worker('/internal/sms/'+sms.id+'/claim')).statusCode,200);
  assert.equal((await c.callback(sms.id,{MessageSid:'SM'+String(index).repeat(32),MessageStatus:'delivered'})).statusCode,200);
  assert.equal(c.app.store.get('sos',incident.id).status,index===0?'CONTACTING':'SMS_DELIVERED');
 }
 assert.equal((await c.call('POST','/v1/sos',{mode:'LIVE',contacts})).json().id,incident.id);
 assert.equal(c.app.store.list('sms_attempt').length,2);
});

test('SMS mode refuses pre-upgrade queued voice jobs, stale claims and subsequent escalation',async t=>{
 const jobs=[];
 const c=await client({},async(_,req)=>{jobs.push(JSON.parse(req.body));return {ok:true};});
 t.after(()=>c.app.close());
 const incident=(await c.call('POST','/v1/sos',{mode:'LIVE',contacts})).json();
 const store=c.app.store;
 const old={mode:'LIVE',owner:incident.owner,id:'old',status:'CONTACTING',attempt_ids:['pending','dispatch'],contacts,next_contact_index:1,timeline:[],created_at_ms:Date.now()};
 store.put('sos',old);
 for (const [id,status] of [['pending','QUEUED'],['dispatch','DISPATCHING']]){
  store.put('attempt',{id,status,mode:'LIVE',provider:'twilio',incident_id:old.id,contact:contacts[0],owner:old.owner,created_at_ms:Date.now(),updated_at_ms:Date.now()});
 }
 assert.equal((await c.worker('/internal/attempts/dispatch/claim')).statusCode,409);
 await c.app.tick();await c.app.tick();
 assert.deepEqual(jobs.map(j=>j.channel),['SMS','SMS']);
 assert.equal(store.get('attempt','pending').status,'UNAVAILABLE');
 assert.equal(store.list('attempt').length,2);
});

test('missing SMS confirmation expires without an automatic retry or a phone call',async t=>{
 const {app,jobs,create,advance}=outageFixture(t);
 const incident=await create();
 await app.tick();advance(901000);await app.tick();
 assert.equal(app.store.get('sos',incident.id).status,'SMS_UNCONFIRMED');
 assert.deepEqual(jobs.map(x=>x.channel),['SMS','SMS']);
});
