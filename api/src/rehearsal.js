// This module only scores the recorded walk. Never accept user-selected live geometry here.
import {readFileSync} from 'node:fs';
import {haversine} from './risk.js';

const landmarks=JSON.parse(readFileSync(new URL('../../demo/kolkata_landmarks.json',import.meta.url)));
const police=landmarks.places.filter(p=>p.category==='police');
const venues=landmarks.places.filter(p=>p.category!=='police');
const distance=(a,b)=>1000*haversine(a[1],a[0],b[1],b[0]);
function nearest(point,places){
 return places.map(p=>({id:p.id,meters:Math.round(distance(point,p.point)),point:p.point}))
  .sort((a,b)=>a.meters-b.meters)[0];
}

// Fictional evening conditions, consistent wherever routes share the same grid cell.
// These bands are scenario design, not measured neighbourhood boundaries.
function simulatedBlock([x,y]){
 const cell=Math.floor(x*1000)*31+Math.floor(y*1000);
 const open=y<22.561&&x<88.3465+(y-22.55)*.30;
 const mixed=x>=88.35||y>=22.561;
 const locality=open?'open_space':mixed?'mixed_use':'park_edge';
 const houses=(open?0:mixed?12:4)+cell%4;
 const lamps=(open?1:mixed?5:3)+cell%2;
 return {cell,locality,houses,lamps};
}

function sections(route){
 const rows=[];
 for(let i=1;i<route.geometry.length;i++){
  const a=route.geometry[i-1],b=route.geometry[i],length=distance(a,b);
  if(length===0)continue;
  const point=[(a[0]+b[0])/2,(a[1]+b[1])/2];
  const station=nearest(point,police),venue=nearest(point,venues),link=nearest(station.point,venues);
  rows.push({kind:'SIMULATED',route_id:route.route_id,edge:i-1,lon:point[0],lat:point[1],meters:length,
    ...simulatedBlock(point),station:station.id,station_m:station.meters,public_place:venue.id,public_m:venue.meters,
    station_nearest_place:link.id,station_to_place_m:link.meters});
 }
 return rows;
}

// Lower burden favours shorter stretches without support. These weights are
// illustrative, uncalibrated and intentionally have no role in incident scores.
export function sectionPenalty({working,lamps,houses,locality,station_m,public_m}){
 return .30*(1-working/lamps)+.15*(1-Math.min(houses/15,1))+
  .10*({open_space:1,park_edge:.5,mixed_use:0}[locality])+
  .20*Math.min(station_m/1200,1)+.25*Math.min(public_m/500,1);
}

function evening(rows,day){
 let total=0,light=0,houses=0,open=0,police=0,places=0,gap=0,longest=0,cost=0;
 for(const row of rows){
  const {cell,meters,lamps,locality,station_m,public_m}=row;
  const outage=(cell*17+day*13)%11<3;
  const working=lamps-(outage?1:0);
  total+=meters;
  light+=meters*working/lamps;
  houses+=meters*row.houses;
  if(locality==='open_space')open+=meters;
  police+=meters*station_m;
  places+=meters*public_m;
  gap=public_m>350?gap+meters:0;
  longest=Math.max(gap,longest);
  cost+=meters*sectionPenalty({...row,working});
 }
 return {kind:'SIMULATED',date_ist:new Date(Date.UTC(2026,9,1+day)).toISOString().slice(0,10),
  route_id:rows[0].route_id,working_lamps_pct:Math.round(100*light/total),mean_houses_per_cell:Math.round(houses/total),
  open_space_m:Math.round(open),mean_station_m:Math.round(police/total),mean_public_m:Math.round(places/total),
  longest_public_gap_m:Math.round(longest),burden:Math.round(cost+.2*longest)};
}

export function rehearsalData(routes){
 if(!routes.length||!routes.every(r=>r.is_demo_data===true))throw Error('Only recorded practice routes can use simulated conditions');
 const samples=routes.map(sections);
 const days=samples.flatMap(rows=>Array.from({length:61},(_,day)=>evening(rows,day)));
 return {samples:samples.flat(),days};
}

export function compareRehearsal(routes,days,extraMinutes=5){
 if(!routes.length||!routes.every(r=>r.is_demo_data===true))return routes;
 const fastest=Math.min(...routes.map(r=>r.duration_seconds));
 const results=routes.map(route=>{
  const rows=days.filter(d=>d.route_id===route.route_id);
  if(rows.length!==61)throw Error('Incomplete rehearsal series');
  const mean=k=>Math.round(rows.reduce((sum,d)=>sum+d[k],0)/rows.length);
  const reasons=[
   {kind:'LIGHTS',text:`${mean('working_lamps_pct')}% of sample lights working on average. About ${mean('mean_houses_per_cell')} simulated houses per block.`},
   {kind:'PLACES',text:`Mean distance to the nearest listed police station ${mean('mean_station_m')} m. To a metro station or hospital ${mean('mean_public_m')} m.`},
   {kind:'ISOLATION',text:`${mean('open_space_m')} m in simulated open space. Longest stretch over 350 m from a listed public place is ${mean('longest_public_gap_m')} m.`},
   {kind:'LIMITS',text:'Straight-line distances to a limited map sample. Access, opening hours and actual safety are unknown. Practice alerts use separate fictional reports.'}
  ];
  const decision={basis:'RECORDED_CONDITIONS',summary:'61 simulated evenings · Oct–Nov 2026',reasons,burden:mean('burden')};
  return {...route,decision,label:route.duration_seconds===fastest?'Fastest walking route':'Alternative walking route'};
 });
 const eligible=results.filter(r=>r.duration_seconds-fastest<=extraMinutes*60);
 const choice=eligible.sort((a,b)=>a.decision.burden-b.decision.burden||a.duration_seconds-b.duration_seconds)[0];
 choice.label='Demo choice';
 choice.decision.summary+=` · Best support within ${extraMinutes} extra minutes`;
 return [choice,...results.filter(r=>r!==choice).sort((a,b)=>a.duration_seconds-b.duration_seconds)];
}
