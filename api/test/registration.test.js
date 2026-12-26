import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {buildApp,enrollment_code} from './fixture.js';
import {validateRuntime} from '../src/boundary.js';

const origin='https://service.example.org';
const config={PUBLIC_BASE_URL:origin,PUBLIC_SIGNUP_ENABLED:'true',PRIVACY_CONTACT_EMAIL:'privacy@example.org',
 RETENTION_DAYS:'7',DATA_KEY:randomBytes(32).toString('base64')};
function harness(t,overrides={}){
 let at=Date.now();
 const lines=[];
 const app=buildApp({disableWorker:true,now:()=>at,config:{...config,...overrides},auditSink:x=>lines.push(x)});
 t.after(()=>app.close());
 const post=(url,payload,token)=>app.inject({method:'POST',url,payload,headers:token?{authorization:'Bearer '+token}:{}});
 const signup=async()=> (await post('/v1/registration',{accept:true})).json().personal_code;
 const login=(code,expected_installation_id)=>post('/v1/sessions',{enrollment_code:code,expected_installation_id});
 const form=(code,confirmed=true,source=origin)=>app.inject({url:'/delete-account',method:'POST',
  headers:{origin:source,'content-type':'application/x-www-form-urlencoded'},
  payload:new URLSearchParams({enrollment_code:code,confirm:confirmed?'DELETE_MY_INSTALLATION':''}).toString()});
 return {app,post,signup,login,form,lines,advance:ms=>at+=ms};
}
test('public registration has explicit production gates and cannot reuse the pilot secret',async t=>{
 const c={...config,NODE_ENV:'production',TRUSTED_PROXY_IP:'192.0.2.3',DATABASE_PATH:'/data/test.sqlite',ORS_API_KEY:'synthetic'};
 assert.doesNotThrow(()=>validateRuntime(c));
 for(const change of [{PRIVACY_CONTACT_EMAIL:''},{PRIVACY_CONTACT_EMAIL:'bad<>@example.org'},{RETENTION_DAYS:'0'},{DATA_KEY:''}])
  assert.throws(()=>validateRuntime({...c,...change}));
 const h=harness(t);
 assert.equal((await h.post('/v1/registration',{})).statusCode,400);
 assert.equal((await h.login(enrollment_code)).statusCode,403);
 const pilot=harness(t,{PUBLIC_SIGNUP_ENABLED:'false'});
 assert.equal((await pilot.post('/v1/registration',{accept:true})).statusCode,403);
 assert.equal((await pilot.login(enrollment_code)).statusCode,200);
 assert.equal((await pilot.form(enrollment_code)).statusCode,403);
});
test('generated personal credentials expire before activation and recover the same owner after logout',async t=>{
 const h=harness(t),key=await h.signup();
 assert(/^wm1_[a-zA-Z0-9_-]{32}$/.test(key));
 const a=(await h.login(key)).json();
 assert(a.installation_id);
 assert.equal(h.app.store.list('registration').length,0);
 assert.equal((await h.post('/v1/sessions/logout-all',{},a.session_token)).statusCode,200);
 h.advance(31*86400000);
 const b=(await h.login(key,a.installation_id)).json();
 assert.equal(b.installation_id,a.installation_id);
 assert(b.session_token!==a.session_token);
 assert.equal((await h.login(key,'unrelated-installation')).statusCode,401);
 assert.equal(h.app.store.list('session').length,1);
 assert(!JSON.stringify(h.lines).includes(key));
 assert(!JSON.stringify(h.app.store.list('identity')).includes(key));
 const unused=await h.signup();
 h.advance(1800000);assert.equal((await h.login(unused)).statusCode,403);
 await h.app.tick();
 assert.equal(h.app.store.list('registration').length,0);
});
test('personal deletion needs the current owner code even with a live authenticated session',async t=>{
 const h=harness(t),a=await h.signup(),b=await h.signup();
 const alice=(await h.login(a)).json(),bob=(await h.login(b)).json();
 const erase=code=>h.post('/v1/installation/delete',{enrollment_code:code,confirm:'DELETE_MY_INSTALLATION',owner:bob.installation_id},alice.session_token);
 for(const other of [b,enrollment_code]){
  assert.equal((await erase(other)).statusCode,403);h.advance(120000);
 }
 assert.equal(h.app.store.list('identity').length,2);
 assert.equal((await erase(a)).statusCode,200);
 assert.equal(h.app.store.list('identity',alice.installation_id).length,0);
 assert.equal(h.app.store.list('identity',bob.installation_id).length,1);
 assert.equal((await h.login(a)).statusCode,403);
});
test('web deletion requires origin, code, explicit action and idle state and invalidates all sessions',async t=>{
 const h=harness(t),code=await h.signup(),a=(await h.login(code)).json();
 const page=await h.app.inject('/delete-account');
 assert.equal(page.statusCode,200);assert.match(page.body,/method="post"/);
 assert.match(page.headers['content-security-policy'],/form-action 'self'/);
 assert.equal(page.headers['cache-control'],'no-store');
 assert.equal((await h.form(code,true,'https://other.invalid')).statusCode,403);
 assert.equal((await h.form(code,false)).statusCode,400);
 h.app.store.put('trip',{id:'test',owner:a.installation_id,state:'ACTIVE'});
 assert.equal((await h.form(code)).statusCode,409);
 h.app.store.put('trip',{id:'test',owner:a.installation_id,state:'COMPLETED'});
 const result=await h.form(code);
 assert.equal(result.statusCode,200);assert(!result.body.includes(code));
 assert.equal(h.app.store.list('trip').length,0);
 assert.equal(h.app.store.list('session').length,0);
 assert.equal((await h.login(code)).statusCode,403);
 assert(!h.lines.join('').includes(code));
});
test('privacy and deletion pages are public, registration is throttled and outputs are not cached',async t=>{
 const h=harness(t,{BACKUP_RETENTION_DAYS:'30'});
 const page=await h.app.inject('/privacy');
 assert.equal(page.statusCode,200);assert.match(page.body,/privacy@example.org/);
 for(const period of ['7 days','14 days','30 days','365 days'])assert(page.body.includes(period));assert(!page.body.includes('<script'));
 for(let i=0;i<4;i++){
  const r=await h.post('/v1/registration',{accept:true});assert.equal(r.statusCode,200);
  assert.equal(r.headers['cache-control'],'no-store');
 }
 assert.equal((await h.post('/v1/registration',{accept:true})).statusCode,429);
});

test('recovery atomically rotates the same owner, closes links and rejects replay or a lost response',async t=>{
 const h=harness(t),original=await h.signup(),a=(await h.login(original)).json(),owner=a.installation_id;
 h.app.store.put('trip',{id:'finished',owner,state:'COMPLETED'});
 h.app.store.put('share',{id:'stale-link',owner});
 const backup=(await h.post('/v1/recovery/issue',{enrollment_code:original},a.session_token)).json().backup_code;
 assert(/^wmr_[A-Za-z0-9_-]{32}$/.test(backup));
 const recover={backup_code:backup,expected_installation_id:owner};
 const replacement=(await h.post('/v1/recovery/prepare',recover)).json().personal_code;
 assert(/^wm1_[A-Za-z0-9_-]{32}$/.test(replacement));
 assert.equal((await h.login(replacement)).statusCode,403);
 h.advance(61000);
 const confirm=()=>h.post('/v1/recovery/confirm',{...recover,personal_code:replacement});
 assert.deepEqual((await confirm()).json(),{status:'RECOVERED'});
 assert.equal(h.app.store.list('session',owner).length,0);
 assert.equal((await confirm()).statusCode,401);
 assert.equal((await h.post('/v1/sessions/refresh',{refresh_token:a.refresh_token})).statusCode,401);
 assert.equal((await h.post('/v1/sessions/logout-all',{},a.session_token)).statusCode,401);
 assert.equal(h.app.store.list('share').length,0);
 assert.equal(h.app.store.list('trip',owner).length,1);
 assert.equal((await h.login(original)).statusCode,403);
 h.advance(61000);
 assert.equal((await h.login(replacement)).json().installation_id,owner);
 for(const secret of [backup,replacement,original])assert(!h.lines.join('').includes(secret));
});
test('backup issue requires a matching account and idle state. Expiry and owner mismatch fail closed',async t=>{
 const h=harness(t),personal=await h.signup(),a=(await h.login(personal)).json(),owner=a.installation_id;
 const issue=code=>h.post('/v1/recovery/issue',{enrollment_code:code},a.session_token);
 assert.equal((await issue(enrollment_code)).statusCode,403);
 h.advance(1000);
 const backup=(await issue(personal)).json().backup_code;
 assert(backup);
 const prepare=(expected=owner)=>h.post('/v1/recovery/prepare',{backup_code:backup,expected_installation_id:expected});
 assert.equal((await prepare('other')).statusCode,401);
 h.app.store.put('trip',{id:'active',owner,state:'ACTIVE'});
 assert.equal((await prepare()).statusCode,409);
 h.app.store.put('trip',{id:'active',owner,state:'COMPLETED'});
 h.advance(61000);
 const key=(await prepare()).json().personal_code;
 assert(key);h.advance(600000);
 assert.equal((await h.post('/v1/recovery/confirm',{backup_code:backup,personal_code:key})).statusCode,401);
 assert.equal((await h.login(personal)).json().installation_id,owner);
 h.advance(365*86400000);
 assert.equal((await prepare()).statusCode,401);
});
