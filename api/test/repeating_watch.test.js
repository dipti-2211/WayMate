import test from 'node:test';
import assert from 'node:assert/strict';
import {buildApp,enrollment_code,verifyInvitation} from './fixture.js';
import {Store} from '../src/store.js';

async function walk(t){
 let time=Date.parse('2026-12-17T10:00:00Z'),seq=0;
 const store=new Store(':memory:');
 const setup=()=>buildApp({store,now:()=>time,disableWorker:true,config:{ENROLLMENT_CODE:'',TRIAL_SYNC_VERIFIED_RECIPIENTS:'false',LIVE_ALERTS_ENABLED:'false',LIVE_SMS_ENABLED:'false',PUBLIC_BASE_URL:'https://example.invalid'}});
 let app=setup();
 t.after(async()=>{await app.close();store.close()});
 const {session_token,installation_id}= (await app.inject({url:'/v1/sessions',method:'POST',payload:{enrollment_code}})).json();
 const root='/v1/trips/current';
 store.put('trip',{id:'current',owner:installation_id,state:'ACTIVE',mode:'LIVE',version:1,
  contacts:[{name:'Friend',phone:'+12025550101'}],departure_protection:{enabled:true,window_seconds:300},
  route:{route_revision:1,geometry:[[88.43,22.57],[88.43,22.58]]},
  origin:{longitude:88.43,latitude:22.57},destination:{longitude:88.43,latitude:22.58}});
 let viewer;
 async function post(path,payload={},key=String(seq++),status=200){
  if(path==='/share')payload={phone:'+12025550101'};
  const r=await app.inject({method:'POST',url:root+path,payload,headers:{authorization:'Bearer '+session_token,'idempotency-key':key}});
  assert.equal(r.statusCode,status);if(path==='/share')viewer=await verifyInvitation(app,r.json());return r.json();
 }
 return {store,post,now:()=>time,trip:()=>store.get('trip','current'),
  start:(seconds=600,status=200)=>post('/check-ins',{event_id:'watch-first',kind:'RECURRING',started_at_ms:time,repeat_seconds:seconds},undefined,status),
  advance:async ms=>{time+=ms;await app.tick()},
  restart:async()=>{await app.close();app=setup();await app.ready()},
  seen:(url,id)=>app.inject({headers:viewer,url:url+'/companion',method:'POST',payload:{event_id:id}})};
}

test('10 min walk cadence waits to prompt, re-arms once per SAFE and survives server restart',async t=>{
 const w=await walk(t),initial=await w.start(),{url}=await w.post('/share');
 assert.equal(initial.state,'ACTIVE');
 assert.equal(initial.check_in.prompt_at_ms,w.now()+600000);
 assert.equal(initial.check_in.deadline_ms,w.now()+720000);
 assert.equal((await w.seen(url,'watch-first')).statusCode,409);
 await w.post('/check-ins/watch-first/resolve',{status:'SAFE'},undefined,409);
 await w.start(300,409);
 let event='watch-first';
 for(let i=1;i<=3;i++){
  await w.advance(599999);assert.equal(w.trip().check_in.status,'SCHEDULED');
  await w.advance(1);assert.equal(w.trip().state,'CHECK_IN_PENDING');
  assert.equal(w.trip().check_in.id,event);
  assert.equal((await w.seen(url,event)).statusCode,200);
  await w.advance(12000);
  const path='/check-ins/'+event+'/resolve',body={status:'SAFE',resolved_at_ms:w.now(),next_event_id:'watch-'+i};
  const result=await w.post(path,body,'safe-'+i);
  assert.equal(result.check_in.companion_seen_at_ms,null);
  assert.equal(result.check_in.prompt_at_ms,w.now()+600000);
  assert.equal(result.check_in.id,body.next_event_id);
  await w.restart();
  assert.deepEqual(await w.post(path,body,'safe-'+i),result);
  await w.post(path,body,undefined,409);
  event=body.next_event_id;
 }
 await w.post('/end');await w.advance(800000);
 assert.equal(w.trip().check_in.status,'CANCELLED');assert.equal(w.store.list('sos').length,0);
});

test('no reply triggers one SOS after the response window, including with no further phone requests',async t=>{
 const w=await walk(t);await w.start();await w.advance(719999);
 assert.equal(w.store.list('sos').length,0);
 await w.advance(1);await w.advance(30000);
 assert.equal(w.trip().state,'SOS_ACTIVE');
 assert.equal(w.store.list('sos').length,1);
 assert.equal(w.store.list('attempt').length,0);
 assert.deepEqual(w.store.list('sms_attempt'),[]);
 assert.equal(w.trip().device_timeout_id,'watch-first');
 assert.equal(w.store.list('sos')[0].status,'DEVICE_ONLY');
 await w.post('/check-ins/watch-first/resolve',{status:'SAFE',resolved_at_ms:w.now()});
 assert.equal(w.trip().state,'SOS_ACTIVE');
});

test('stopping before the first prompt or on reply keeps navigation active and cancels repeats',async t=>{
 const w=await walk(t);
 await w.start(20,400);await w.start(300);
 await w.post('/check-ins/watch-first/resolve',{status:'SAFE',stop_repeating:true});
 await w.advance(600000);
 assert.equal(w.trip().state,'ACTIVE');
 await w.post('/check-ins',{kind:'RECURRING',repeat_seconds:120,event_id:'watch-second'});
 await w.advance(120000);
 await w.post('/check-ins/watch-second/resolve',{status:'SAFE',stop_repeating:true});
 await w.advance(600000);
 assert.equal(w.trip().state,'ACTIVE');assert.equal(w.store.list('sos').length,0);
});

test('an earlier departure check preserves the original deadline and resumes the interval after SAFE',async t=>{
 const w=await walk(t),first=await w.start(120);
 await w.advance(60000);
 const fixes=Array.from({length:10},(_,i)=>({longitude:88.431,latitude:22.574+i*.00001,accuracy_meters:5,timestamp_ms:w.now()-45000+i*5000}));
 const changed=await w.post('/check-ins',{kind:'DEVIATION',route_revision:1,window_seconds:300,event_id:'departure-test',fixes});
 assert.equal(changed.check_in.kind,'DEVIATION');
 assert.equal(changed.check_in.deadline_ms,first.check_in.deadline_ms);
 await w.advance(5000);
 const next=await w.post('/check-ins/departure-test/resolve',{status:'SAFE',next_event_id:'watch-next'});
 assert.equal(next.departure_grace_until_ms,w.now()+180000);
 assert.equal(next.check_in.prompt_at_ms,w.now()+120000);
 assert.equal(next.check_in.kind,'PERSONAL');
 await w.advance(120000);assert.equal(w.trip().state,'CHECK_IN_PENDING');
});
