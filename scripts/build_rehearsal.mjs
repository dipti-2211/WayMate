import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {assessRoute,labelRoutes,auditDataset} from '../api/src/evidence.js';
import {compareRehearsal,rehearsalData} from '../api/src/rehearsal.js';
const s=JSON.parse(readFileSync(new URL('../demo/kolkata_scenario.json',import.meta.url)));
const scored=labelRoutes(s.routes.map(r=>assessRoute(r,auditDataset(),Date.parse(s.evaluated_at),s.incidents)));
const {days,samples}=rehearsalData(scored);
for(const [file,records] of [['kolkata_oct_nov_2026',days],['kolkata_sections',samples]]){
 const header=Object.keys(records[0]);
 const csv=[header.join(','),...records.map(row=>header.map(k=>row[k]).join(','))].join('\n')+'\n';
 writeFileSync(new URL(`../demo/${file}.csv`,import.meta.url),csv);
}
const routes=compareRehearsal(scored,days);
const plan={id:'kolkata-rehearsal-v2',mode:'REHEARSAL',origin:s.origin,destination:s.destination,routes,attribution:s.attribution,geometry_source:s.geometry_source,expires_at_ms:0};
const dir=new URL('../android/app/src/main/assets/',import.meta.url);mkdirSync(dir,{recursive:true});writeFileSync(new URL('rehearsal_plan.json',dir),JSON.stringify(plan));
console.log('Bundled rehearsal uses the production scoring engine.');
