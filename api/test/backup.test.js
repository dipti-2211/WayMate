import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/store.js';
import {snapshot,restore} from '../src/backup.js';
import {validateRuntime} from '../src/boundary.js';
const key=()=>randomBytes(32).toString('base64');
test('encrypted SQLite snapshot restores with both keys and refuses replacement or wrong keys',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'wm-test-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'test.sqlite'),copy=join(dir,'copy.enc'),output=join(dir,'recovered.sqlite');
 const config={DATA_KEY:key()},db=new Store(file,config),backupKey=key();
 try{
  db.put('trip',{id:'trip',owner:'test',place:'synthetic-library'});
  await snapshot(file,copy,backupKey);
  assert(!readFileSync(copy).includes('synthetic-library'));
  await assert.rejects(restore(copy,output,key()));assert(!existsSync(output));
  await assert.rejects(restore(copy,file,backupKey));
  await restore(copy,output,backupKey);
  const recovered=new Store(output,config);
  try{assert.equal(recovered.get('trip','trip').place,'synthetic-library');}finally{recovered.close();}
  assert.throws(()=>new Store(output,{DATA_KEY:key()}),/protected storage/);
  assert.throws(()=>new Store(output),/protected storage/);
 }finally{db.close();}
});
test('production rejects missing storage keys, untrusted origins and partial provider credentials',()=>{
 const c={NODE_ENV:'production',ENROLLMENT_CODE:key(),TRUSTED_PROXY_IP:'192.0.2.1',PUBLIC_BASE_URL:'https://api.example.org',DATABASE_PATH:'/data/test.sqlite',ORS_API_KEY:key(),DATA_KEY:key()};
 assert.doesNotThrow(()=>validateRuntime(c));
 for(const change of [{PUBLIC_BASE_URL:'https://x.trycloudflare.com'},{DATABASE_PATH:':memory:'},{DATA_KEY:''},{TRUSTED_PROXY_IP:''},{LIVE_ALERTS_ENABLED:'true'}])
  assert.throws(()=>validateRuntime({...c,...change}));
});

import {protectedCopy} from '../src/protected_copy.js';
test('offline migration preserves legacy and keyed records, refuses wrong keys and never replaces files',t=>{
 const dir=mkdtempSync(join(tmpdir(),'waymate-copy-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const source=join(dir,'source.sqlite'),dest=join(dir,'new.sqlite');
 const old=key(),next=key();
 const legacy=new Store(source);
 const row={id:'walk',owner:'owner',note:'private synthetic canary'};
 legacy.put('trip',row);
 legacy.cacheCommand(row.owner,'event','body-hash',row);
 legacy.close();
 const mixed=new Store(source,{DATA_KEY:old});
 mixed.put('sos',{...row,id:'alert'});
 mixed.close();
 const original=readFileSync(source);
 assert.throws(()=>protectedCopy(source,dest,key(),next));
 assert(!existsSync(dest));
 assert.throws(()=>protectedCopy(source,source,old,next));
 assert.deepEqual(protectedCopy(source,dest,old,next),{records:2,commands:1});
 assert.deepEqual(readFileSync(source),original);
 assert(!readFileSync(dest).includes(row.note));
 assert.throws(()=>new Store(dest,{DATA_KEY:old}));
 const copy=new Store(dest,{DATA_KEY:next});
 try{
  assert.deepEqual(copy.get('trip','walk'),row);
  assert.deepEqual(copy.response(copy.db.prepare('SELECT * FROM commands').get()),row);
  assert.equal(copy.get('sos','alert').note,row.note);
 }finally{copy.close();}
});

import {scheduledSnapshot} from '../src/backup.js';
test('backup retention is opt-in and keeps unstamped copies and two newest successful generations',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'wm-retention-')),at=1800000000000,day=86400000;
 const file=join(dir,'synthetic.sqlite'),db=new Store(file),secret=key();
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
 await scheduledSnapshot(file,dir,secret,0,at);
 const make=n=>scheduledSnapshot(file,dir,secret,1,at+n*day);
 const exists=n=>existsSync(join(dir,'waymate-'+(at+n*day)+'-until-'+(at+(n+1)*day)+'.enc'));
 await make(1);await make(2);
 assert(exists(1)&&exists(2));
 await assert.rejects(scheduledSnapshot(file,dir,secret,-1,at+3*day));
 assert(exists(1));
 await make(3);
 assert(!exists(1)&&exists(2)&&exists(3));
 assert(existsSync(join(dir,'waymate-'+at+'.enc')));
});

test('runtime rejects unknown SOS modes, voice-only providers in SMS mode and missing SMS enablement',()=>{
 const sms={ENROLLMENT_CODE:key(),VOICE_PROVIDER:'twilio',
  LIVE_ALERTS_ENABLED:'true',LIVE_SMS_ENABLED:'true',N8N_WEBHOOK_URL:'https://jobs.invalid/sms',
  WORKER_TOKEN:key(),TWILIO_AUTH_TOKEN:key(),PUBLIC_BASE_URL:'https://api.invalid',TEST_RECIPIENT_ALLOWLIST:'+12025550101'};
 assert.doesNotThrow(()=>validateRuntime(sms));
 for(const change of [{SOS_CHANNEL:'device'},{SOS_CHANNEL:'both'},{SOS_CHANNEL:'VOICE'},{VOICE_PROVIDER:'plivo'},{LIVE_SMS_ENABLED:'false'}]){
  assert.throws(()=>validateRuntime({...sms,...change}));
 }
});
