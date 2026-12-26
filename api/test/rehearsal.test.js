import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {rehearsalData,compareRehearsal,sectionPenalty} from '../src/rehearsal.js';
import {buildApp,enrollment_code} from './fixture.js';
const read=name=>readFileSync(new URL('../../'+name,import.meta.url),'utf8');
const plan=JSON.parse(read('android/app/src/main/assets/rehearsal_plan.json'));
const {samples,days}=rehearsalData(plan.routes);

test('183 dated simulation rows and sub-50 m samples reproduce the offline plan',()=>{
 assert.equal(days.length,183);
 const csv=read('demo/kolkata_oct_nov_2026.csv').trim().split('\n').slice(1);
 assert.deepEqual(csv.sort(),days.map(row=>Object.values(row).join(',')).sort());
 assert.deepEqual(read('demo/kolkata_sections.csv').trim().split('\n').slice(1).sort(),samples.map(row=>Object.values(row).join(',')).sort());
 assert.ok(samples.every(r=>r.meters>0&&r.meters<=50.01&&r.station_m>=0&&r.public_m>=0&&r.station_to_place_m>=0));
 for(const r of plan.routes){
  const dates=days.filter(row=>row.route_id===r.route_id).map(row=>row.date_ist);
  assert.equal(new Set(dates).size,61);assert.equal(dates[0],'2026-10-01');assert.equal(dates.at(-1),'2026-11-30');
 }
 assert.deepEqual(compareRehearsal(plan.routes,days),plan.routes);
});
test('each demo factor increases burden independently and never ranks live geometry',()=>{
 const base={working:4,lamps:4,houses:15,locality:'mixed_use',station_m:0,public_m:0};
 for(const change of [{working:1},{houses:0},{locality:'open_space'},{station_m:1000},{public_m:600}])
  assert.ok(sectionPenalty({...base,...change})>sectionPenalty(base));
 const live=[{...plan.routes[0],is_demo_data:false}];
 assert.throws(()=>rehearsalData(live));assert.equal(compareRehearsal(live,days),live);
 assert.throws(()=>compareRehearsal(plan.routes,days.slice(1)));
});
test('API and Android use the same recorded decision and respect exact time budgets',async()=>{
 const app=buildApp({disableWorker:true,config:{LIVE_ALERTS_ENABLED:'false',ENROLLMENT_CODE:'',WALKING_DATA_PATH:'',INCIDENT_DATA_PATH:''}});
 try{
  const token=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json().session_token;
  const post=async(url,payload)=>(await app.inject({method:'POST',url,payload,headers:{authorization:'Bearer '+token}})).json();
  const recorded=await post('/v1/plans',{mode:'REHEARSAL',recorded_scenario:true});
  assert.deepEqual(recorded.routes,plan.routes);
  for(const [minutes,choice] of [[0,'route-1'],[4,'route-1'],[5,'route-0'],[9,'route-0'],[10,'route-2']]){
   const result=await post('/v1/plans/'+recorded.id+'/compare',{max_extra_minutes:minutes});
   assert.equal(result.routes[0].route_id,choice);
   assert.equal(result.routes.filter(r=>r.label==='Demo choice').length,1);
   assert.ok(result.routes.every(r=>!r.condition_preview&&r.is_demo_data));
  }
  assert.equal(app.store.list('attempt').length,0);
  assert.equal(app.store.list('sms_attempt').length,0);
 }finally{await app.close();}
});

test('the same paths with an old map on a custom walk do not inherit the demo ranking',async()=>{
 const scenario=JSON.parse(read('demo/kolkata_scenario.json'));
 const app=buildApp({disableWorker:true,now:()=>Date.parse('2026-12-13T12:00:00Z'),
  config:{ENROLLMENT_CODE:'',LIVE_ALERTS_ENABLED:'false',INCIDENT_DATA_PATH:'',WALKING_DATA_PATH:'',SALT_LAKE_CONDITION_PREVIEW:'false'},
  walkingDataset:JSON.parse(read('evidence/kolkata/environment/walking.v1.json')),
  evidenceDataset:JSON.parse(read('evidence/kolkata/reports.v4.json')),routeLive:async()=>scenario.routes});
 try{
  const token=(await app.inject({method:'POST',url:'/v1/sessions',payload:{enrollment_code}})).json().session_token;
  const result=await app.inject({method:'POST',url:'/v1/plans',headers:{authorization:'Bearer '+token},
   payload:{mode:'LIVE',origin:scenario.origin,destination:scenario.destination,preference:'LIGHTING'}});
  assert.equal(result.statusCode,200);
  const {routes}=result.json();
  assert.equal(routes[0].route_id,'route-1');
  assert.ok(routes.every(r=>r.environment.stale&&r.environment.help_places.length>0&&!r.is_demo_data&&
   r.decision.basis==='WALKING_TIME'&&r.decision.burden===undefined&&r.risk_level==='UNKNOWN'&&!r.condition_preview));
 }finally{await app.close();}
});
