import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomBytes} from 'node:crypto';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {PostgresStore,postgresOptions} from '../src/postgres_store.js';
import {importSqlite} from '../src/import_sqlite.js';
import {Store} from '../src/store.js';
import {buildApp} from '../src/app.js';
import {validateRuntime} from '../src/boundary.js';

const key=()=>randomBytes(32).toString('base64');
const config={DATA_KEY:key(),ENROLLMENT_CODE:key(),STORAGE_BACKEND:'supabase',SOS_CHANNEL:'device',
 LIVE_ALERTS_ENABLED:'false',LIVE_SMS_ENABLED:'false',RETENTION_DAYS:'7',PUBLIC_SIGNUP_ENABLED:'false'};
const owner='owner-a',contact={phone:'+12025550101',name:'Test'};
const trip={id:'walk',owner,mode:'LIVE',sos_channel:'device',state:'CHECK_IN_PENDING',version:1,contacts:[contact],
 check_in:{id:'watch-1',kind:'PERSONAL',status:'PENDING',deadline_ms:4000}};
let db,store;
function adapter(pg){
 return {query:async(sql,args)=> (await pg.query(sql,args)).rows,
  transaction:fn=>pg.transaction(tx=>fn(adapter(tx))),close:async()=>{}};
}
before(async()=>{
 db=await PGlite.create();
 await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;");
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261226000100_waymate_backend.sql',import.meta.url),'utf8'));
 store=new PostgresStore(adapter(db),config);
 await store.initialize();
});
after(async()=>{await db?.close();});
beforeEach(async()=>{await db.exec('TRUNCATE waymate_private.records,waymate_private.commands');});

test('private schema excludes Data API roles and all tables have RLS',async()=>{
 for(const role of ['anon','authenticated','service_role']){
  const [r]=await store.query("SELECT has_schema_privilege($1,'waymate_private','USAGE') AS allowed",[role]);
  assert.equal(r.allowed,false);
 }
 const rows=await store.query("SELECT relrowsecurity FROM pg_class WHERE relnamespace='waymate_private'::regnamespace AND relkind='r'");
 assert.equal(rows.length,3);assert.ok(rows.every(r=>r.relrowsecurity));
});
test('read-only schema check reports the expected protected objects',async()=>{
 const sql=readFileSync(new URL('../../supabase/verify_waymate.sql',import.meta.url),'utf8');
 const [row]=await store.query(sql);
 assert.equal(row.schema_version,1);
 assert.equal(Number(row.protected_tables),3);
 assert.equal(Number(row.expected_indexes),5);
 assert.equal(Number(row.exposed_roles),0);
 assert.equal(row.storage_initialized,true);
});

test('encrypted records and idempotency replies, rollback, owner isolation and wrong key',async()=>{
 await store.put('trip',trip);
 await assert.rejects(store.put('trip',{...trip,owner:'other'}));
 await assert.rejects(store.atomic(async()=>{await store.remove('trip',trip.id);throw Error('abort');}));
 assert.deepEqual(await store.get('trip',trip.id),trip);
 await store.cacheCommand(owner,'start','hash',trip);
 const row=await store.commandRow(owner,'start');
 assert.deepEqual(store.response(row),trip);
 assert.equal(await store.commandRow('other','start'),undefined);
 for(const data of [row.response,(await store.query('SELECT data FROM waymate_private.records'))[0].data]){
  assert.ok(data.startsWith('wm1:'));assert.ok(!data.includes(contact.phone));
 }
 await assert.rejects(new PostgresStore(adapter(db),{DATA_KEY:key()}).initialize());
});
test('cold start recovers overdue check and concurrent phone retry leaves one device incident',async()=>{
 const application=(s,time)=>buildApp({store:s,disableWorker:true,now:()=>time,config,dispatch:()=>assert.fail('Unexpected dispatch')});
 const first=application(store,3000);
 const {ENROLLMENT_CODE:enrollment_code}=config;
 const session=(await first.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json();
 const item={...trip,owner:session.installation_id};
 await store.put('trip',item);
 await first.tick();
 assert.equal((await store.list('sos')).length,0);
 await first.close();
 const reopened=new PostgresStore(adapter(db),config);
 await reopened.initialize();
 const app=application(reopened,5000);
 try{
  const trigger=()=>app.inject({method:'POST',url:'/v1/sos',payload:{trip_id:'walk',trigger:'TIMEOUT',check_in_id:'watch-1'},
    headers:{authorization:'Bearer '+session.session_token,'idempotency-key':'missed'}});
  await app.ready();
  const [,a,b]=await Promise.all([app.tick(),trigger(),trigger()]);
  assert.equal(a.statusCode,200);assert.equal(b.statusCode,200);
  assert.equal(a.json().id,b.json().id);assert.equal(a.json().status,'DEVICE_ONLY');
  assert.equal((await reopened.get('trip','walk')).device_timeout_id,'watch-1');
  assert.equal((await reopened.list('sos')).length,1);
  assert.equal((await reopened.list('attempt')).length,0);
  assert.equal((await reopened.list('sms_attempt')).length,0);
  assert.equal((await reopened.due('trip',6000)).length,0);
 }finally{await app.close();}
});
test('verified import re-encrypts rows, keeps source unchanged, rejects an occupied target',async t=>{
 const tmp=mkdtempSync(join(tmpdir(),'waymate-import-'));t.after(()=>rmSync(tmp,{recursive:true,force:true}));
 const file=join(tmp,'source.sqlite'),old=key(),source=new Store(file,{DATA_KEY:old});
 source.put('trip',trip);source.cacheCommand(owner,'start','hash',trip);source.close();
 const original=readFileSync(file);
 await assert.rejects(importSqlite(file,store,key()));
 assert.equal((await store.list('trip')).length,0);
 assert.deepEqual(await importSqlite(file,store,old),{records:1,commands:1});
 assert.deepEqual(await store.get('trip','walk'),trip);
 assert.deepEqual(store.response(await store.commandRow(owner,'start')),trip);
 await assert.rejects(importSqlite(file,store,old),/empty/);
 assert.deepEqual(original,readFileSync(file));
});
test('failed partial import rolls back rows already written',async t=>{
 const tmp=mkdtempSync(join(tmpdir(),'waymate-import-'));t.after(()=>rmSync(tmp,{recursive:true,force:true}));
 const file=join(tmp,'source.sqlite'),source=new Store(file);
 source.put('trip',trip);
 source.db.prepare('INSERT INTO commands VALUES(?,?,?,?)').run(owner,'bad','hash','invalid json');
 source.close();
 await assert.rejects(importSqlite(file,store));
 assert.equal((await store.list('trip')).length,0);
});
test('journey deletion removes associated alerts and reply cache while preserving unrelated records',async()=>{
 await store.put('trip',trip);
 await store.put('sos',{id:'s',attempt_ids:[],owner,trip_id:'walk'});
 await store.put('sms_attempt',{id:'sms',owner,incident_id:'s'});
 await store.put('sms_attempt',{id:'other',owner:'b'});
 await store.cacheCommand(owner,'send','hash',{id:'sms'});
 await store.deleteJourney(trip);
 assert.deepEqual((await store.list('sms_attempt')).map(x=>x.id),['other']);
 assert.equal(await store.commandRow(owner,'send'),undefined);
 assert.equal(await store.get('sos','s'),null);
});
test('Render deployment requires TLS, credentials and a real storage selection',()=>{
 const host='https://waymate-test.onrender.com';
 const c={...config,NODE_ENV:'production',RENDER:'true',RENDER_EXTERNAL_URL:host,PUBLIC_BASE_URL:host,
  DATABASE_URL:'postgresql://test:'+encodeURIComponent(key())+'@db.example.org:5432/postgres',
  ORS_API_KEY:key(),PRIVACY_CONTACT_EMAIL:'privacy@example.org'};
 assert.doesNotThrow(()=>validateRuntime(c));
 assert.equal(postgresOptions(c).ssl.rejectUnauthorized,true);
 for(const change of [{DATABASE_URL:''},{STORAGE_BACKEND:'sqlite'},{DATABASE_URL:c.DATABASE_URL+'?sslmode=disable'},
  {DATA_KEY:''},{PUBLIC_BASE_URL:'https://other.onrender.com'},{LIVE_SMS_ENABLED:'true'}])
  assert.throws(()=>validateRuntime({...c,...change}));
 assert.throws(()=>buildApp({config:c}),/PostgreSQL/);
});

test('the production Postgres.js driver writes, reads due jobs and rolls back through the PostgreSQL protocol',async()=>{
 const {Duplex}=await import('node:stream');
 const {default:postgres}=await import('postgres');
 const {connectPool}=await import('../src/postgres_store.js');
 // One local in-memory wire connection. TLS is tested separately in config validation.
 const socket=()=>Object.assign(new Duplex({
  read(){},
  write(chunk,encoding,done){
   if(chunk[0]===88){done();this.destroy();return;} // protocol Terminate
   db.execProtocolRaw(chunk).then(data=>{if(data.length)this.push(Buffer.from(data));done();},done);
  }
 }),{readyState:'open'});
 const pool=postgres({socket,onnotice:()=>{},database:'postgres',user:'postgres',prepare:false,max:1,connect_timeout:4});
 const wired=await connectPool(pool,config);
 try{
  await wired.atomic(()=>wired.put('trip',trip));
  await assert.rejects(wired.atomic(async()=>{await wired.remove('trip','walk');throw Error('abort');}),/abort/);
  assert.deepEqual(await wired.due('trip',4000),[trip]);
 }finally{await wired.close();}
});
