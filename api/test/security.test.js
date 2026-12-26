import test from 'node:test';
import assert from 'node:assert/strict';
import {buildApp,enrollment_code} from './fixture.js';
export function setup(t,config={}){
 let time=Date.now();
 const app=buildApp({disableWorker:true,now:()=>time,config:{PUBLIC_BASE_URL:'https://service.invalid',...config}});
 t.after(()=>app.close());
 const call=(url,payload,token,method='POST',headers={})=>app.inject({url,payload,method,headers:{...headers,...(token?{authorization:'Bearer '+token}:{})}});
 const enroll=async()=> (await call('/v1/sessions',{enrollment_code})).json();
 return {app,call,enroll,advance:ms=>time+=ms};
}
test('access expires, rotation preserves the owner, replay and logout invalidate credentials',async t=>{
 const {call,enroll,advance}=setup(t),a=await enroll();
 const read=token=>call('/v1/trips',undefined,token,'GET'),refresh=refresh_token=>call('/v1/sessions/refresh',{refresh_token});
 assert.equal((await read()).statusCode,401);
 assert.equal((await read(a.session_token)).statusCode,200);
 advance(3600000);assert.equal((await read(a.session_token)).statusCode,401);
 const b=(await refresh(a.refresh_token)).json();
 assert.equal(b.installation_id,a.installation_id);
 assert.equal((await refresh(a.refresh_token)).statusCode,401);
 assert.equal((await call('/v1/sessions/logout-all',{},b.session_token)).statusCode,200);
 assert.equal((await read(b.session_token)).statusCode,401);
 assert.equal((await refresh(b.refresh_token)).statusCode,401);
});
test('throttled failures, deletion requires reauthentication, other owners survive',async t=>{
 const {app,enroll,call,advance}=setup(t),a=await enroll(),b=await enroll();
 const url='/v1/installation/delete',confirm='DELETE_MY_INSTALLATION';
 assert.equal((await call(url,{confirm},a.session_token)).statusCode,403);
 assert.equal((await call(url,{confirm,enrollment_code},a.session_token)).statusCode,429);
 advance(501);
 assert.equal((await call(url,{confirm,enrollment_code,owner:b.installation_id},a.session_token)).statusCode,200);
 assert.equal(app.store.list('session',a.installation_id).length,0);
 assert.equal(app.store.list('session',b.installation_id).length,1);
});

import {Store} from '../src/store.js';
import {randomBytes} from 'node:crypto';
test('protected SQLite payloads and replies, wrong key, owner guard and opt-in expiry',async()=>{
 const store=new Store(':memory:',{DATA_KEY:randomBytes(32).toString('base64'),RETENTION_DAYS:'1'});
 try{
  const row={id:'new',owner:'a',state:'COMPLETED',ended_at_ms:1,retention_days:1,place:'synthetic-location'};
  store.put('trip',row);store.put('trip',{...row,id:'existing',retention_days:undefined});
  store.cacheCommand('a','cmd','hash',row);
  assert.equal(store.get('trip','new').place,row.place);
  const reply=store.db.prepare('SELECT * FROM commands').get();
  assert(!reply.response.includes(row.place));
  assert(!store.db.prepare('SELECT data FROM records').get().data.includes(row.place));
  assert.deepEqual(store.response(reply),row);
  assert.throws(()=>store.put('trip',{...row,owner:'b'}));
  assert.throws(()=>store.response({...reply,owner:'b'}));
  await store.sweep(86400002);
  assert.equal(store.get('trip','new'),null);
  assert.ok(store.get('trip','existing'));
  assert.equal(store.db.prepare('SELECT count(*) n FROM commands').get().n,0);
 }finally{store.close();}
});

test('a link alone cannot access data or acknowledge, preview cannot consume code, revocation invalidates viewer',async t=>{
 const {app,call,enroll}=setup(t);
 const {installation_id:owner,session_token:token}=await enroll();
 const phone='+12025550111';
 app.store.put('trip',{owner,id:'walk',state:'ACTIVE',mode:'LIVE',contacts:[{phone,name:'Private contact'}],destination:{label:'Library'},route:{geometry:[]}});
 const path='/v1/trips/walk/share';
 assert.equal((await call(path,{phone:'+12025550112'},token)).statusCode,409);
 const {url,code}=(await call(path,{phone},token)).json(),root=new URL(url).pathname;
 assert.equal((await app.inject(root)).body.includes('Library'),false);
 assert.equal((await app.inject(root+'/data')).statusCode,403);
 assert.equal((await call(root+'/companion',{})).statusCode,403);
 const saved=app.store.list('share')[0];
 assert(!JSON.stringify(saved).includes(root.split('/').at(-1)));
 assert(!Object.hasOwn(saved,'code'));
 const grant=await call(root+'/verify',{code});
 assert.equal(grant.statusCode,200);
 assert.equal((await call(root+'/verify',{code})).statusCode,403);
 const read=()=>call(root+'/data',undefined,grant.json().viewer,'GET');
 const view=await read();
 assert.equal(view.statusCode,200);
 assert(!view.body.includes(phone));assert(!view.body.includes(owner));
 assert.equal((await app.inject(root+'/data')).statusCode,403);
 await call(path,undefined,token,'DELETE');assert.equal((await read()).statusCode,410);
});
test('verification is bounded and invitations expire by server time',async t=>{
 const {app,call,enroll,advance}=setup(t,{SHARE_TTL_MINUTES:'1'});
 const {installation_id:owner,session_token:token}=await enroll();
 app.store.put('trip',{owner,id:'walk',state:'ACTIVE',mode:'REHEARSAL'});
 const {url,code}=(await call('/v1/trips/walk/share',{},token)).json(),root=new URL(url).pathname;
 for(let i=0;i<5;i++)assert.equal((await call(root+'/verify',{code:code==='00000000'?'11111111':'00000000'})).statusCode,403);
 assert.equal((await call(root+'/verify',{code})).statusCode,403);
 advance(60000);assert.equal((await app.inject(root+'/data')).statusCode,410);
});

test('same-origin requests only, safe errors, payload limits and rate caps',async t=>{
 const {app,call}=setup(t);
 const bad=await app.inject({url:'/health',headers:{origin:'https://other.invalid'}});
 assert.equal(bad.statusCode,403);assert.equal(bad.headers['access-control-allow-origin'],undefined);
 const unknown=await app.inject('/unknown/sensitive-example');
 assert(!unknown.body.includes('sensitive-example'));
 const malformed=await call('/v1/sessions',['private']);
 assert.equal(malformed.statusCode,400);assert(!malformed.body.includes('private'));
 assert.equal((await call('/v1/sessions',{value:'x'.repeat(270000)})).statusCode,413);
 let r;for(let i=0;i<13;i++)r=await call('/v1/sessions',{});
 assert.equal(r.statusCode,429);assert(r.headers['retry-after']);
});
test('only the configured HTTPS edge can forward production traffic',async t=>{
 const {app}=setup(t,{NODE_ENV:'production',TRUSTED_PROXY_IP:'192.0.2.1',HSTS_ENABLED:'true'});
 const headers={host:'service.invalid','x-forwarded-proto':'https'};
 assert.equal((await app.inject({url:'/ready',headers,remoteAddress:'192.0.2.2'})).statusCode,403);
 const response=await app.inject({url:'/ready',headers,remoteAddress:'192.0.2.1'});
 assert.equal(response.statusCode,200);assert(response.headers['strict-transport-security']);
});

test('security events accept only event names and timestamps, with no private request fields',async t=>{
 const lines=[],app=buildApp({disableWorker:true,auditSink:line=>lines.push(JSON.parse(line))});
 t.after(()=>app.close());
 const enroll=await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}});
 await app.inject({method:'GET',url:'/v1/trips/private-location',headers:{authorization:'Bearer '+enroll.json().session_token}});
 for(let i=0;i<12;i++)await app.inject({url:'/v1/trips',headers:{authorization:'Bearer synthetic-private'}});
 for(const key of ['session_created','access_denied','auth_denied','traffic_warning'])assert(lines.some(x=>x.event===key));
 assert(lines.every(row=>Object.keys(row).sort().join()==='at,event'));
 for(const value of [enrollment_code,enroll.json().session_token,'private-location','synthetic-private'])assert(!JSON.stringify(lines).includes(value));
});

import {mkdtempSync,readdirSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

test('another installation cannot read, replace contacts or submit a location, removing a recipient closes access',async t=>{
 const {app,call,enroll}=setup(t);
 const {installation_id:owner,session_token:alice}=await enroll(),bob=(await enroll()).session_token;
 const phone='+12025550111',path='/v1/trips/walk';
 const original={owner,id:'walk',mode:'LIVE',state:'ACTIVE',last_sequence:0,contacts:[{phone,name:'Guardian'}],route:{geometry:[]},destination:{label:'Library'}};
 app.store.put('trip',original);
 const contact=(token)=>call(path+'/contacts',{contacts:[],owner},token,'POST',{'idempotency-key':'contacts-update-1'});
 const fix={owner,latitude:22.5,longitude:88.3,timestamp_ms:Date.now(),accuracy_meters:12,sequence:1};
 for(const r of [await call(path,undefined,bob,'GET'),await contact(bob),await call(path+'/locations',fix,bob)]){
  assert.equal(r.statusCode,404);assert(!r.body.includes(phone));
 }
 assert.equal((await call(path+'/locations',{...fix,latitude:92},alice)).statusCode,400);
 assert.deepEqual(app.store.get('trip','walk'),original);
 const {url,code}=(await call(path+'/share',{phone},alice)).json(),root=new URL(url).pathname;
 const {viewer}=(await call(root+'/verify',{code})).json();
 assert.equal((await call(root+'/data',undefined,viewer,'GET')).statusCode,200);
 assert.equal((await contact(alice)).statusCode,200);
 assert.equal((await call(root+'/data',undefined,viewer,'GET')).statusCode,410);
});

test('guardian page restricts scripts to exact published content and disallows caching and referral',async t=>{
 const {app}=setup(t),r=await app.inject('/share/example');
 const script=r.body.split('<script>')[1].split('</script>')[0];
 assert(r.headers['content-security-policy'].includes("script-src 'sha256-"+createHash('sha256').update(script).digest('base64')+"'"));
 assert.equal(r.headers['cache-control'],'no-store');
 assert.equal(r.headers['referrer-policy'],'no-referrer');
 assert.match(r.headers['x-robots-tag'],/noindex/);
});
test('audit files have private modes and retention only removes dated security events',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'waymate-events-'));
 writeFileSync(join(dir,'security-2000-01-01.jsonl'),'');
 writeFileSync(join(dir,'unrelated.jsonl'),'');
 const {app}=setup(t,{AUDIT_DIR:dir,AUDIT_RETENTION_DAYS:'2'});
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 await app.ready();
 const files=readdirSync(dir);
 assert(files.includes('unrelated.jsonl'));assert.equal(files.length,2);
 const name=files.find(n=>n.startsWith('security-'));
 assert(!name.includes('2000-01-01'));
 assert.equal(statSync(join(dir,name)).mode & 0o777,0o600);
});

test('opted-in standalone alert expiry removes closed snapshots and preserves active, legacy and unrelated data',async()=>{
 const db=new Store(':memory:',{RETENTION_DAYS:'1'});
 try{
  const incident={id:'closed',owner:'owner',status:'UNAVAILABLE',updated_at_ms:5,retention_days:1,attempt_ids:['attempt']};
  db.put('sos',incident);
  db.put('sos',{...incident,id:'old',retention_days:undefined,attempt_ids:[]});
  db.put('sos',{...incident,id:'live',status:'CONTACTING',attempt_ids:[]});
  db.put('attempt',{id:'attempt',owner:'owner'});
  db.put('plivo_receipt',{id:'attempt',owner:'owner'});
  db.put('sms_attempt',{id:'sms',owner:'owner',incident_id:'closed'});
  db.cacheCommand('owner','first','hash',incident);
  db.cacheCommand('owner','other','hash',{status:'ok'});
  await db.sweep(86400004);assert(db.get('sos','closed'));
  await db.sweep(86400005);
  for(const kind of ['attempt','plivo_receipt','sms_attempt'])assert.equal(db.list(kind).length,0);
  assert(!db.get('sos','closed'));assert(db.get('sos','old'));assert(db.get('sos','live'));
  assert.equal(db.db.prepare('SELECT key FROM commands').get().key,'other');
 }finally{db.close();}
});
