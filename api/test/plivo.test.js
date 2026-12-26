import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {buildApp} from '../src/app.js';
const first={name:'One',phone:'+919000000001'},second={name:'Two',phone:'+919000000002'};
const base='https://voice.example.invalid',sender='+912200000000',token=randomUUID();
const auth='a'.repeat(64),owner=randomUUID(),now=1800000000000;
const location={latitude:22.55783,longitude:88.35124,accuracy_meters:12,timestamp_ms:now-120000};
function harness(t,opts={}){
  let time=now;
  const calls=[],callId=randomUUID(),request=randomUUID();
  const app=buildApp({disableWorker:true,now:()=>time,config:{
    DATABASE_PATH:':memory:',
    VOICE_PROVIDER:'plivo',SOS_CHANNEL:'voice',LIVE_ALERTS_ENABLED:'true',LIVE_SMS_ENABLED:'false',
    PUBLIC_BASE_URL:base,PLIVO_AUTH_ID:'MOCK123456',PLIVO_AUTH_TOKEN:token,PLIVO_FROM_NUMBER:sender,
    PLIVO_APPROVED_CONTACTS:JSON.stringify({[owner]:[first.phone,second.phone]}),...opts.config
  },locationResolver:async()=>opts.address||null,dispatch:async(url,init)=>{
    calls.push({url,body:JSON.parse(init.body),redirect:init.redirect});
    if(opts.timeout)throw Error('timeout');
    return {ok:true,status:201,json:async()=>({request_uuid:request})};
  }});
  t.after(()=>app.close());
  app.store.put('session',{id:createHash('sha256').update(auth).digest('hex'),owner,expires_at_ms:now+1e6});
  const post=(url,payload={})=>app.inject({url,method:'POST',headers:{authorization:'Bearer '+auth,'idempotency-key':randomUUID()},payload});
  const start=async()=>{
    const s=(await post('/v1/sos',{mode:'LIVE',contacts:[first,second],location})).json();
    await app.tick();return s;
  };
  function callback(step,extra={},nonce=randomUUID(),key=token){
    const url=new URL(calls[0].body.answer_url).pathname.replace(/answer$/,step);
    const fields={CallUUID:callId,To:first.phone.slice(1),From:sender.slice(1),...extra};
    const input=base+url+'?'+Object.entries(fields).sort().flat().join('')+'.'+nonce;
    const signature=createHmac('sha256',key).update(input).digest('base64');
    return app.inject({url,method:'POST',payload:new URLSearchParams(fields).toString(),headers:{
      'content-type':'application/x-www-form-urlencoded','x-plivo-signature-v3':signature,
      'x-plivo-signature-v3-nonce':nonce}});
  }
  return {app,post,calls,start,callback,advance:ms=>{time+=ms;}};
}
test('Plivo voice requires an approved installation, explicit enablement and credentials',async t=>{
  for(const config of [{SOS_CHANNEL:undefined},{SOS_CHANNEL:'sms'},{PLIVO_APPROVED_CONTACTS:'{}'},{LIVE_ALERTS_ENABLED:'false'},{PLIVO_AUTH_TOKEN:''},{PUBLIC_BASE_URL:'http://example.invalid'}]){
    const h=harness(t,{config});
    assert.equal((await h.start()).status,'UNAVAILABLE');assert.equal(h.calls.length,0);
  }
});
test('private voice prompt, authenticated input, address, explicit receipt and no further calls',async t=>{
  const h=harness(t,{address:'Museum & Park <East>'}),s=await h.start();
  const call=h.calls[0];
  assert.equal(call.body.to,first.phone.slice(1));assert.equal(call.redirect,'error');
  assert.ok(!JSON.stringify(call).includes('Museum'));
  const ready=(await h.app.inject('/ready')).json();
  assert.ok(ready.live_alerts&&!ready.cloud_sms&&!ready.n8n);
  assert.equal((await h.callback('answer',{},'nonce','wrong')).statusCode,403);
  assert.equal((await h.callback('answer',{To:second.phone})).statusCode,409);
  assert.equal((await h.callback('ring')).statusCode,200);
  const prompt=await h.callback('answer',{},'nonce');
  assert.match(prompt.body,/trusted contact/);assert.doesNotMatch(prompt.body,/Museum|22\.55/);
  assert.equal((await h.callback('answer',{},'nonce')).statusCode,409);
  assert.equal((await h.callback('ack',{Digits:'1'})).statusCode,409);
  const details=await h.callback('listen',{Digits:'1'});
  assert.match(details.body,/Museum &amp; Park &lt;East&gt;/);assert.match(details.body,/2 minutes ago/);
  assert.match(details.body,/12 meters/);
  assert.equal(h.app.store.get('sos',s.id).status,'CONTACTING');
  assert.equal((await h.callback('ack',{Digits:'1'})).statusCode,200);
  assert.equal(h.app.store.get('sos',s.id).status,'ACKNOWLEDGED');
  await h.callback('end');await h.app.tick();assert.equal(h.calls.length,1);
});
test('coordinates when address missing, hangup escalates once, cancellation closes callbacks',async t=>{
  const h=harness(t),s=await h.start();await h.callback('answer');
  assert.match((await h.callback('listen',{Digits:'1'})).body,/latitude 22 point 5 5 7 8 3/);
  await h.callback('end');await h.callback('end');await h.app.tick();
  assert.equal(h.calls.length,2);assert.equal(h.calls[1].body.to,second.phone.slice(1));
  await h.post('/v1/sos/'+s.id+'/cancel');await h.app.tick();
  assert.equal(h.app.store.get('sos',s.id).status,'CANCELLED');
});
test('unknown acceptance never redials the same contact, cancellation blocks speech',async t=>{
  const h=harness(t,{timeout:true}),s=await h.start();
  await h.app.tick();assert.equal(h.calls.length,1);
  assert.equal(h.app.store.get('attempt',s.attempt_ids[0]).status,'REQUEST_UNKNOWN');
  await h.post('/v1/sos/'+s.id+'/cancel');
  assert.equal((await h.callback('answer')).statusCode,409);
  h.advance(181000);await h.app.tick();assert.equal(h.calls.length,1);
});
test('worker service fails closed on missing enrollment code and returns private headers',async t=>{
  const app=buildApp({config:{DATABASE_PATH:':memory:',ENROLLMENT_CODE:'',PUBLIC_BASE_URL:base}});
  t.after(()=>app.close());
  const r=await app.inject({method:'POST',url:'/v1/sessions',payload:{}});
  assert.equal(r.statusCode,503);assert.equal(r.headers['cache-control'],'no-store');
  assert.equal(r.headers['x-frame-options'],'DENY');
  assert.match((await app.inject('/share/invalid')).headers['content-security-policy'],/sha256/);
});
test('deleting a finished journey removes replay snapshots, reports, links and plan',async t=>{
  const {app,post}=harness(t);
  const plan=(await post('/v1/plans',{mode:'REHEARSAL',recorded_scenario:true})).json();
  const trip=(await post('/v1/trips',{plan_id:plan.id,route_id:plan.routes[0].route_id})).json();
  const url='/v1/trips/'+trip.id;
  await post(url+'/share');await post('/v1/sos',{trip_id:trip.id});await post(url+'/end');
  assert.equal((await app.inject({method:'DELETE',url,headers:{authorization:'Bearer '+auth}})).statusCode,200);
  for(const kind of ['share','plan','trip','sos','attempt'])assert.equal(app.store.list(kind).length,0,kind);
  assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM commands').get().n,0);
});
test('unknown provider response advances after deadline without calling the same number again',async t=>{
  const h=harness(t,{timeout:true});await h.start();
  h.advance(181000);await h.app.tick();await h.app.tick();
  assert.deepEqual(h.calls.map(x=>x.body.to),[first.phone.slice(1),second.phone.slice(1)]);
  assert.equal((await h.callback('answer')).statusCode,409);
});
test('rehearsal and a separate installation cannot dial the approved contact',async t=>{
  const h=harness(t);
  await h.post('/v1/sos',{mode:'REHEARSAL',contacts:[first],location});
  const other='b'.repeat(64);
  h.app.store.put('session',{id:createHash('sha256').update(other).digest('hex'),owner:randomUUID(),expires_at_ms:now+1e6});
  const r=await h.app.inject({method:'POST',url:'/v1/sos',payload:{mode:'LIVE',contacts:[first],location},
    headers:{authorization:'Bearer '+other,'idempotency-key':randomUUID()}});
  assert.equal(r.json().status,'UNAVAILABLE');
  await h.app.tick();assert.equal(h.calls.length,0);
});
test('a missed live check-in calls the approved Circle even with the app closed',async t=>{
  const h=harness(t);
  h.app.store.put('trip',{id:randomUUID(),owner,mode:'LIVE',state:'CHECK_IN_PENDING',contacts:[first],
    last_location:location,check_in:{id:'watch',deadline_ms:now-1,status:'PENDING',kind:'PERSONAL'}});
  await h.app.tick();
  assert.equal(h.calls.length,1);
  await h.callback('answer');
  const voice=await h.callback('listen',{Digits:'1'});
  assert.match(voice.body,/missed a safety check-in/);
  assert.match(voice.body,/2 minutes ago/);
});

test('a signed opt-out stops private speech and suppresses future automated calls from the same installation',async t=>{
 const h=harness(t);
 await h.start();
 const prompt=await h.callback('answer');
 assert.match(prompt.body,/press 9/);
 assert.equal((await h.callback('listen',{Digits:'9'},'invalid','wrong')).statusCode,403);
 assert.equal(h.app.store.get('voice_preferences',owner),null);
 const stopped=await h.callback('listen',{Digits:'9'});
 assert.equal(stopped.statusCode,200);
 assert.doesNotMatch(stopped.body,/latitude|longitude|Museum/);
 assert.equal((await h.callback('listen',{Digits:'1'})).statusCode,409);
 await h.app.tick();
 assert.equal(h.calls.length,2);
 assert.equal(h.calls[1].body.to,second.phone.slice(1));
 const result=(await h.post('/v1/delivery/check',{contacts:[first,second]})).json();
 assert.equal(result.contacts[0].voice_configured,false);
 assert.equal(result.contacts[1].voice_configured,true);
 h.advance(200000);
 await h.app.tick();
 await h.start();
 assert.equal(h.calls.filter(x=>x.body.to===first.phone.slice(1)).length,1);
});
