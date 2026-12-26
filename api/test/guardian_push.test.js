import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,verify} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {Store} from '../src/store.js';
import {installSharing} from '../src/sharing.js';
import {installGuardianPush} from '../src/guardian_push.js';

const target='https://fcm.googleapis.com/fcm/send/synthetic-endpoint-12345';
async function setup(t,status=201,enabled=true){
 let clock=Date.now();
 const now=()=>clock,requests=[],events=[],routes={};
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const config={WEB_PUSH_ENABLED:String(enabled),WEB_PUSH_PRIVATE_KEY:privateKey.export({format:'der',type:'pkcs8'}).toString('base64'),
  PRIVACY_CONTACT_EMAIL:'support@example.org',DATA_KEY:randomBytes(32).toString('base64'),PUBLIC_BASE_URL:'https://example.org'};
 const store=new Store(':memory:',config);
 t.after(()=>store.close());
 const app={post:(route,...args)=>routes[route]=args.at(-1),get:(route,handler)=>routes[route]=handler};
 const sharing=installSharing(app,{config,store,now,smsConfigured:()=>false});
 const send=async(url,options)=>{requests.push({url,options});if(!status)throw Error('synthetic');return {status}};
 const push=installGuardianPush(app,{config,store,now,sharing,audit:e=>events.push(e),send});
 const trip={id:'journey',owner:'owner',state:'SOS_ACTIVE',mode:'LIVE',contacts:[{phone:'+12025550101'}],sos_id:'alert'};
 store.put('trip',trip);
 store.put('sos',{id:'alert',owner:'owner',trip_id:trip.id,mode:'LIVE',created_at_ms:now(),status:'UNAVAILABLE'});
 const invite=await sharing.invite(trip,trip.contacts[0].phone);
 const req={params:{token:new URL(invite.url).pathname.split('/').at(-1)},headers:{}};
 const grant=async()=>{
  const result=await routes['/share/:token/verify']({...req,body:{code:invite.code}});
  req.headers.authorization='Bearer '+result.viewer;
 };
 const toggle=(endpoint=target,enabled=true)=>routes['/share/:token/push']({...req,body:{endpoint,enabled}});
 return {routes,store,trip,requests,events,push,sharing,grant,toggle,publicKey,advance:ms=>clock+=ms};
}

test('only verified live guardians can opt in to supported services',async t=>{
 const {grant,toggle,store,trip}=await setup(t);
 await assert.rejects(toggle(),{status:403});
 await grant();
 for(const url of ['http://example.org',target+'?leak=1',target+'#fragment','https://127.0.0.1/fcm/send/synthetic-endpoint-12345',
  target.replace('googleapis.com','googleapis.com.evil.example'),target.replace('fcm.', 'user@fcm.'),target.replace('com/', 'com:1234/')]){
  await assert.rejects(toggle(url),{status:400});
 }
 store.put('trip',{...trip,mode:'REHEARSAL'});
 await assert.rejects(toggle(),{status:409});
});

test('SOS sends a single authenticated empty push, persists no plaintext endpoint, does not acknowledge',async t=>{
 const {grant,toggle,requests,push,publicKey,store}=await setup(t);
 await grant();await toggle();
 await Promise.all([push.tick(),push.tick()]);
 assert.equal(requests.length,1);
 const {url,options}=requests[0];
 assert.equal(url,target);assert.equal(options.body,undefined);assert.equal(options.redirect,'error');
 assert.equal(options.headers.TTL,'60');
 const [head,body,sig]=options.headers.Authorization.split('vapid t=')[1].split(',')[0].split('.');
 assert.equal(JSON.parse(Buffer.from(body,'base64url')).aud,'https://fcm.googleapis.com');
 assert.ok(verify('sha256',Buffer.from(head+'.'+body),{key:publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(sig,'base64url')));
 assert.equal(store.list('share')[0].pushStatus,'ACCEPTED');
 assert.equal(store.list('sos')[0].status,'UNAVAILABLE');
 assert.equal(store.db.prepare('SELECT count(*) AS n FROM records WHERE instr(data,?)').get(target).n,0);
});

test('stop, expiry, old incident, complete, cancellation, removal and revocation suppress sends',async t=>{
 const {grant,toggle,store,trip,push,requests,sharing,advance}=await setup(t);
 await grant();await toggle();await toggle(undefined,false);await push.tick();
 await toggle();
 const alert=store.get('sos','alert');
 for(const change of [{cancelled:true},{created_at_ms:0},{status:'ACKNOWLEDGED'},{mode:'REHEARSAL'}]){
  store.put('sos',{...alert,...change});await push.tick();
 }
 store.put('sos',alert);
 for(const change of [{contacts:[]},{state:'COMPLETED'}]){
  store.put('trip',{...trip,...change});await push.tick();
  store.put('trip',trip);await toggle();
 }
 advance(7200001);await push.tick();
 assert.equal(store.list('share')[0].pushEndpoint,undefined);
 await sharing.revoke(trip);await push.tick();
 await assert.rejects(toggle(),{status:410});
 assert.equal(requests.length,0);
});

test('service rejections, ambiguous delivery and disabled configuration fail closed',async t=>{
 for(const status of [410,0,503]){
  const {grant,toggle,store,requests,events,push}=await setup(t,status);
  await grant();await toggle();await push.tick();await push.tick();
  assert.equal(requests.length,1);
  assert.deepEqual(events,[status?'delivery_failed':'delivery_unknown']);
  const share=store.list('share')[0];
  assert.equal(share.pushStatus,status?'FAILED':'UNCONFIRMED');
  if(status===410)assert.equal(share.pushEndpoint,undefined);
 }
 const {grant,toggle}=await setup(t,201,false);
 await grant();await assert.rejects(toggle(),{status:409});
});

test('worker ignores incoming content and has a generic fallback when the tab closed',async t=>{
 const {routes}=await setup(t),listeners={},notifications=[],opened=[];
 const script=await routes['/share/guardian-worker.js']({},{type:()=>({send:s=>s})});
 runInNewContext(script,{URL,self:{addEventListener:(key,fn)=>listeners[key]=fn,
  registration:{showNotification:(...args)=>notifications.push(args)},
  clients:{matchAll:async()=>[],openWindow:url=>opened.push(url)}}},{filename:'waymate-guardian-worker.js'});
 let done;
 const waitUntil=promise=>done=promise;
 listeners.push({waitUntil,data:'private example'});await done;
 assert.equal(notifications.length,1);
 assert.doesNotMatch(JSON.stringify(notifications),/private example|https|share\//);
 listeners.notificationclick({waitUntil,notification:{close(){}}});await done;
 assert.deepEqual(opened,['/guardian-alert']);
});

test('two verified invitations for the same browser and incident create one request',async t=>{
 const {trip,sharing,grant,toggle,requests,push,routes}=await setup(t);
 await grant();await toggle();
 const invite=await sharing.invite(trip,trip.contacts[0].phone);
 const params={token:new URL(invite.url).pathname.split('/').at(-1)};
 const {viewer}=await routes['/share/:token/verify']({params,body:{code:invite.code}});
 await routes['/share/:token/push']({params,headers:{authorization:'Bearer '+viewer},body:{enabled:true,endpoint:target}});
 await push.tick();await push.tick();
 assert.equal(requests.length,1);
});
