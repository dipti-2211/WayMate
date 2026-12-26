import {readFileSync} from 'node:fs';
import {prepareHost} from './prepare_host.mjs';
import {pathToFileURL} from 'node:url';

export async function configureHost(input,directory,request=fetch){
 const [DOMAIN,PRIVACY_CONTACT_EMAIL,ORS_API_KEY,RELEASE_TAG,...extra]=input.trimEnd().split('\n');
 if(extra.length || !DOMAIN || !PRIVACY_CONTACT_EMAIL || !RELEASE_TAG ||
    !/^[-a-zA-Z0-9_.=+]{16,}$/.test(ORS_API_KEY||''))throw Error('Invalid input');
 // Confirm routing with fixed public coordinates. No device data enters this check.
 const response=await request('https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson',{
  method:'POST',headers:{Authorization:ORS_API_KEY,'Content-Type':'application/json'},
  body:JSON.stringify({coordinates:[[88.4198,22.5850],[88.4206,22.5860]]}),
  redirect:'error',signal:AbortSignal.timeout(20000)
 });
 if(!response.ok||!(await response.json())?.features?.[0]?.geometry?.coordinates?.length)throw Error('Routing unavailable');
 prepareHost({DOMAIN,PRIVACY_CONTACT_EMAIL,ORS_API_KEY,RELEASE_TAG,
  EDGE_IP:'172.26.249.3',EDGE_SUBNET:'172.26.249.0/24'},directory);
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 process.umask(0o077);
 try{await configureHost(readFileSync(0,'utf8'),'secrets');}
 catch{console.error('Setup stopped. Check the domain, privacy email, routing key, network and destination permissions.');process.exitCode=1;}
}
