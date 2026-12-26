import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {verifyPlivo} from '../../scripts/verify_plivo.mjs';

test('carrier preflight limits reads to the configured account and its own voice number',async()=>{
 const c={VOICE_PROVIDER:'plivo',PLIVO_AUTH_ID:'SYNTHETIC123',PLIVO_AUTH_TOKEN:randomUUID(),
  PLIVO_FROM_NUMBER:'+912200000000',PLIVO_APPROVED_CONTACTS:JSON.stringify({[randomUUID()]:['+919000000001']})};
 let count=0;
 const send=async(url,options)=>{
  count++;
  assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert(!options.body);
  const base='https://api.plivo.com/v1/Account/'+c.PLIVO_AUTH_ID+'/';
  assert([base,base+'Number/'+c.PLIVO_FROM_NUMBER.slice(1)+'/'].includes(url));
  return Response.json(url===base?{auth_id:c.PLIVO_AUTH_ID,account_type:'standard'}:
    {number:c.PLIVO_FROM_NUMBER.slice(1),voice_enabled:true});
 };
 assert.equal(await verifyPlivo({...c,PLIVO_AUTH_TOKEN:''},send),'INCOMPLETE_INDIA_CONFIGURATION');
 assert.equal(count,0);
 assert.equal(await verifyPlivo(c,send),'ACCOUNT_AND_VOICE_NUMBER_FOUND');assert.equal(count,2);
 assert.equal(await verifyPlivo({...c,PLIVO_APPROVED_CONTACTS:'{}'},send),'NO_APPROVED_RECIPIENTS');
 assert.equal(await verifyPlivo(c,async()=>Response.json({},{status:401})),'ACCOUNT_UNCONFIRMED');
 assert.equal(await verifyPlivo(c,async()=>Response.json({auth_id:c.PLIVO_AUTH_ID,account_type:'developer'})),'PRODUCTION_ACCOUNT_UNCONFIRMED');
 assert.equal(await verifyPlivo(c,async()=>{throw Error('synthetic failure')}),'PROVIDER_UNREACHABLE_OR_INVALID');
});
