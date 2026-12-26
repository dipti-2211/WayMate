import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {Store} from '../src/store.js';
import {installSharing} from '../src/sharing.js';
import {installGuardianPush} from '../src/guardian_push.js';
import {boundary} from '../src/boundary.js';

test('guardian subscription HTTP boundary, authentication, opt-out and public worker',async t=>{
 const app=Fastify({logger:false});
 const config={WEB_PUSH_ENABLED:'true',PUBLIC_BASE_URL:'https://example.org',PRIVACY_CONTACT_EMAIL:'safety@example.org',
  WEB_PUSH_PRIVATE_KEY:generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({type:'pkcs8',format:'der'}).toString('base64'),
  DATA_KEY:randomBytes(32).toString('base64')};
 const store=new Store(':memory:',config),now=Date.now;
 t.after(async()=>{await app.close();store.close()});
 boundary(app,config,now);
 app.setErrorHandler((error,req,reply)=>reply.code(error.status||error.statusCode||500).send({code:'ERROR'}));
 const sharing=installSharing(app,{store,now,config,smsConfigured:()=>false});
 installGuardianPush(app,{config,now,store,sharing,audit:()=>{},send:async()=>assert.fail('Unexpected push')});
 app.get('/share/:token',async()=>({}));
 const phone='+12025550102';
 const trip=store.put('trip',{id:'t',owner:'subscriber',mode:'LIVE',state:'ACTIVE',contacts:[{phone}]});
 const invite=await sharing.invite(trip,phone),root=new URL(invite.url).pathname;
 const post=(path,payload,headers)=>app.inject({url:root+path,method:'POST',payload,headers});
 const request={enabled:true,endpoint:'https://fcm.googleapis.com/fcm/send/synthetic-endpoint-12345'};
 assert.equal((await post('/push',request)).statusCode,403);
 const grant=await post('/verify',{code:invite.code});
 assert.equal(grant.statusCode,200);
 const headers={authorization:'Bearer '+grant.json().viewer,origin:config.PUBLIC_BASE_URL};
 assert.equal((await post('/push',request,{...headers,origin:'https://other.invalid'})).statusCode,403);
 assert.equal((await post('/push',{...request,extra:'X'.repeat(3000)},headers)).statusCode,413);
 assert.deepEqual((await post('/push',request,headers)).json(),{enabled:true});
 assert.deepEqual((await post('/push',{enabled:false},headers)).json(),{enabled:false});
 const worker=await app.inject('/share/guardian-worker.js');
 assert.match(worker.headers['content-type'],/javascript/);
 assert.equal(worker.headers['cache-control'],'no-store');
 await sharing.revoke(trip);
 assert.equal((await post('/push',request,headers)).statusCode,410);
});
