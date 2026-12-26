// Bootstrap only a fresh deployment. No network calls, service changes or live dispatch.
import {randomBytes,generateKeyPairSync} from 'node:crypto';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {isIPv4} from 'node:net';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseEnv} from 'node:util';
import {validateRuntime} from '../api/src/boundary.js';
import {privacyContact} from '../api/src/privacy.js';

function address(ip){
 if(!isIPv4(ip))throw Error('Invalid address');
 return ip.split('.').reduce((n,o)=>n*256+Number(o),0);
}
function checkNetwork(ip,subnet){
 const parts=String(subnet).split('/');
 if(parts.length!==2||!/^\d{2}$/.test(parts[1]))throw Error('Invalid subnet');
 const start=address(parts[0]),edge=address(ip),prefix=Number(parts[1]);
 const privateRange=[['10.0.0.0',8],['172.16.0.0',12],['192.168.0.0',16]].some(([base,bits])=>
  prefix>=bits&&start>=address(base)&&start<address(base)+2**(32-bits));
 const size=2**(32-prefix);
 if(!privateRange||prefix>29||start%size||edge<=start+1||edge>=start+size-1)throw Error('Invalid private edge');
}
export function prepareHost(input,directory){
 const {DOMAIN,RELEASE_TAG,EDGE_IP,EDGE_SUBNET,PRIVACY_CONTACT_EMAIL,ORS_API_KEY}=input;
 if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(DOMAIN||'')||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(RELEASE_TAG||'')||RELEASE_TAG==='latest'||
    !privacyContact(input)||!/^[-a-zA-Z0-9_.=+/]{16,}$/.test(ORS_API_KEY||''))throw Error('Invalid host input');
 checkNetwork(EDGE_IP,EDGE_SUBNET);
 const template=name=>parseEnv(readFileSync(new URL('../deploy/'+name+'.env.example',import.meta.url),'utf8'));
 const compose={...template('compose'),DOMAIN,RELEASE_TAG,EDGE_IP,EDGE_SUBNET};
 const api={...template('api'),PRIVACY_CONTACT_EMAIL:PRIVACY_CONTACT_EMAIL.trim(),ORS_API_KEY,
  WEB_PUSH_PRIVATE_KEY:generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({format:'der',type:'pkcs8'}).toString('base64'),
  ENROLLMENT_CODE:randomBytes(32).toString('hex'),DATA_KEY:randomBytes(32).toString('base64')};
 const backup={...template('backup'),BACKUP_KEY:randomBytes(32).toString('base64')};
 validateRuntime({...api,NODE_ENV:'production',PUBLIC_BASE_URL:'https://'+DOMAIN,TRUSTED_PROXY_IP:EDGE_IP,DATABASE_PATH:'/data/waymate.sqlite'});
 if(api.SOS_CHANNEL!=='device'||api.LIVE_ALERTS_ENABLED!=='false'||api.LIVE_SMS_ENABLED!=='false'||api.PUBLIC_SIGNUP_ENABLED!=='false'||api.DATA_KEY===backup.BACKUP_KEY)
  throw Error('Unsafe template');
 // Deliberately refuse even an existing empty directory. Never overwrite or mix keys.
 mkdirSync(directory,{mode:0o700});
 for(const [name,entries] of Object.entries({compose,api,backup})){
  const body=Object.entries(entries).map(([key,value])=>key+'='+value+'\n').join('');
  writeFileSync(join(directory,name+'.env'),body,{flag:'wx',mode:0o600});
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 process.umask(0o077);
 try{
  prepareHost(process.env,resolve('secrets'));
  console.log('Fresh host secrets created. Escrow keys before deployment. Public signup and live delivery disabled.');
 }catch{
  console.error('Host setup blocked. Check the required environment, private subnet and unused secrets directory.');
  process.exitCode=1;
 }
}
