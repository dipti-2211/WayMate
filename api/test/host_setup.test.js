import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {randomUUID} from 'node:crypto';
import {prepareHost} from '../../scripts/prepare_host.mjs';
test('new host setup separates keys, applies approved policy and refuses overwrite or unsafe settings',t=>{
 const parent=mkdtempSync(join(tmpdir(),'wm-host-')),directory=join(parent,'secrets');
 t.after(()=>rmSync(parent,{recursive:true,force:true}));
 const valid={DOMAIN:'walk.test.example.org',EDGE_IP:'172.22.11.3',EDGE_SUBNET:'172.22.11.0/24',
  RELEASE_TAG:'test-1',PRIVACY_CONTACT_EMAIL:'privacy@example.org',ORS_API_KEY:randomUUID()};
 for(const change of [{DOMAIN:'host.trycloudflare.com'},{DOMAIN:'1.2.3.4'},{EDGE_IP:'172.22.11.1'},
  {EDGE_SUBNET:'10.1.0.0/24'},{ORS_API_KEY:'bad\nKEY=1'},{RELEASE_TAG:'latest'}])
  assert.throws(()=>prepareHost({...valid,...change},directory));
 prepareHost(valid,directory);
 const read=name=>{
  const path=join(directory,name+'.env');
  assert.equal(statSync(path).mode&0o777,0o600);
  return parseEnv(readFileSync(path,'utf8'));
 };
 const api=read('api'),backup=read('backup'),compose=read('compose');
 assert(api.DATA_KEY&&backup.BACKUP_KEY&&api.DATA_KEY!==backup.BACKUP_KEY);
 assert(!api.BACKUP_KEY&&!backup.DATA_KEY&&!compose.ORS_API_KEY);
 assert.equal(api.RETENTION_DAYS,'7');assert.equal(api.AUDIT_RETENTION_DAYS,'14');
 assert.equal(compose.BACKUP_RETENTION_DAYS,'30');
 assert.equal(api.SOS_CHANNEL,'device');assert.equal(api.VOICE_PROVIDER,'twilio');assert.equal(api.LIVE_SMS_ENABLED,'false');
 assert.equal(api.LIVE_ALERTS_ENABLED,'false');assert.equal(api.PUBLIC_SIGNUP_ENABLED,'false');
 assert.throws(()=>prepareHost(valid,directory));
 assert(api.DATA_KEY===read('api').DATA_KEY);
});

import {configureHost} from '../../scripts/configure_host.mjs';
test('first install validates a walking route before saving secrets, and stays private',async t=>{
 const parent=mkdtempSync(join(tmpdir(),'wm-install-')),directory=join(parent,'secrets');
 t.after(()=>rmSync(parent,{recursive:true,force:true}));
 const credential=randomUUID(),text=['walk.test.example.org','contact@example.org',credential,'wm-test'].join('\n');
 for(const response of [new Response('',{status:403}),Response.json({features:[]})]){
  await assert.rejects(configureHost(text,directory,async()=>response));
  assert.throws(()=>statSync(directory),{code:'ENOENT'});
 }
 await configureHost(text,directory,async(url,opts)=>{
  assert.equal(url,'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson');
  assert.equal(opts.headers.Authorization,credential);
  assert.equal(opts.redirect,'error');
  return Response.json({features:[{geometry:{coordinates:[[1,2],[3,4]]}}]});
 });
 const settings=parseEnv(readFileSync(join(directory,'api.env'),'utf8'));
 assert.equal(settings.ORS_API_KEY,credential);
 assert.equal(settings.PUBLIC_SIGNUP_ENABLED,'false');
 assert.equal(settings.SOS_CHANNEL,'device');
 assert.equal(settings.LIVE_ALERTS_ENABLED,'false');
 assert.equal(settings.LIVE_SMS_ENABLED,'false');
});

test('private deployment boots, refuses public access and restores a device-only SOS from backup',async t=>{
 const {buildApp}=await import('../src/app.js');
 const {snapshot,restore}=await import('../src/backup.js');
 const {Store}=await import('../src/store.js');
 const parent=mkdtempSync(join(tmpdir(),'wm-private-')),dir=join(parent,'secrets');
 t.after(()=>rmSync(parent,{recursive:true,force:true}));
 const host='walk.test.example.org',proxy='172.28.249.3';
 prepareHost({DOMAIN:host,EDGE_IP:proxy,EDGE_SUBNET:'172.28.249.0/24',RELEASE_TAG:'wm-test',
   PRIVACY_CONTACT_EMAIL:'contact@example.org',ORS_API_KEY:randomUUID()},dir);
 const settings=name=>parseEnv(readFileSync(join(dir,name+'.env'),'utf8'));
 const config={...settings('api'),NODE_ENV:'production',PUBLIC_BASE_URL:'https://'+host,TRUSTED_PROXY_IP:proxy,
   DATABASE_PATH:join(parent,'test.sqlite'),AUDIT_DIR:join(parent,'audit')};
 const jobs=[];
 const app=buildApp({config,disableWorker:true,dispatch:async()=>{jobs.push(1);throw Error('unexpected dispatch');}});
 let id;
 try{
  const call=(url,payload,extra={})=>app.inject({url,method:payload?'POST':'GET',payload,remoteAddress:proxy,
    headers:{host,'x-forwarded-proto':'https','x-forwarded-for':'192.0.2.11',...extra}});
  assert.equal((await app.inject({url:'/ready'})).statusCode,403);
  for(const path of ['/ready','/privacy','/delete-account','/health'])assert.equal((await call(path)).statusCode,200);
  const status=(await call('/ready')).json();
  assert.equal(status.sos_channel,'device');
  assert.equal(status.live_alerts,false);assert.equal(status.cloud_sms,false);
  assert.equal((await call('/v1/registration',{accept:true})).statusCode,403);
  const {ENROLLMENT_CODE:enrollment_code}=config;
  const session=await call('/v1/sessions',{enrollment_code});
  assert.equal(session.statusCode,200);
  const response=await call('/v1/sos',{mode:'LIVE',contacts:[{name:'Test',phone:'+12025550101'}]},
     {authorization:'Bearer '+session.json().session_token,'idempotency-key':randomUUID()});
  assert.equal(response.statusCode,200);assert.equal(response.json().status,'DEVICE_ONLY');
  id=response.json().id;
  await app.tick();
  assert.equal(jobs.length,0);
  assert.equal(app.store.list('sms_attempt').length,0);
  assert.equal(app.store.list('attempt').length,0);
  await snapshot(config.DATABASE_PATH,join(parent,'backup.enc'),settings('backup').BACKUP_KEY);
 }finally{await app.close();}
 const restored=join(parent,'restored.sqlite');
 await restore(join(parent,'backup.enc'),restored,settings('backup').BACKUP_KEY);
 const copy=new Store(restored,config);
 try{assert.equal(copy.get('sos',id).status,'DEVICE_ONLY');}finally{copy.db.close();}
});
