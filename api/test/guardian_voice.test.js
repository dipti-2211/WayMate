import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const html=readFileSync(new URL('../src/share.html',import.meta.url),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const english={lang:'en-IN',localService:true};

function guardian(voices=[english],browser={}){
 const elements={},events={},messages=[],requests=[],timers={};
 for(const [,id] of html.matchAll(/ id="([^"]+)"/g)){
  elements[id]={hidden:true,value:'',setAttribute(){},removeAttribute(){},addEventListener(){}};
 }
 elements.lang.value='en';
 const document={hidden:false,documentElement:{},getElementById:id=>elements[id],
  querySelector:()=>elements.route,addEventListener:(name,fn)=>events[name]=fn};
 const now=Date.now();
 const journey={mode:'LIVE',state:'SOS_ACTIVE',alert_at_ms:now-1000,server_now_ms:now,
  started_at_ms:now-200000,expires_at_ms:now+60000,geometry:[[1,2]],
  location:{latitude:2,longitude:1,timestamp_ms:now-120000,address:'Sample Square'}};
 const mock={status:200,cancelled:0};
 const speechSynthesis={getVoices:()=>voices,speak:u=>messages.push(u),cancel:()=>mock.cancelled++};
 const fetch=async(path,options)=>{
  requests.push({path,options});
  if(path.endsWith('/push')){
   journey.push.enabled=JSON.parse(options.body).enabled;
   return {ok:true,status:200,json:async()=>({enabled:journey.push.enabled})};
  }
  if(mock.delay && path.endsWith('/data'))await mock.delay();
  const verify=path.endsWith('/verify');
  return {ok:mock.status===200,status:mock.status,json:async()=>verify?{viewer:'synthetic'}:structuredClone(journey)};
 };
 runInNewContext(script,{document,atob,...browser,window:{speechSynthesis,addEventListener(){},...browser},
  SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
  location:{pathname:'/share/example'},fetch,setInterval(fn,ms){timers[ms]=fn},AbortSignal},{filename:'waymate-guardian-page.js'});
 return {el:elements,events,document,messages,requests,journey,mock,timers};
}

test('private replay verifies again, reads the latest fix and never acknowledges',async()=>{
 const {el,requests,messages,journey}=guardian();
 await el.voicePlay.onclick();
 assert.equal(requests.length,0);
 await el.verify.onclick();
 assert.equal(el.voicePlay.hidden,false);
 assert.equal(messages.length,0);
 journey.location.address='Example Park';
 await el.voicePlay.onclick();
 assert.equal(requests.length,3);
 assert.equal(requests.at(-1).options.headers.Authorization,'Bearer synthetic');
 assert.match(messages[0].text,/Example Park.*2 minutes ago/);
 assert.equal(messages[0].voice,english);
 messages[0].onend({type:'end'});
 await el.voicePlay.onclick();
 assert.equal(messages.length,2);
 assert.ok(requests.slice(1).every(r=>r.path.endsWith('/data')));
});

test('automatic playback runs once per visible incident and stops when hidden',async()=>{
 const {el,document,events,journey,messages,mock}=guardian();
 journey.state='ACTIVE';
 await el.verify.onclick();
 el.voiceToggle.onclick();
 assert.equal(messages.length,1);
 messages[0].onend({type:'end'});
 journey.state='SOS_ACTIVE';
 await el.refresh.onclick();
 await el.refresh.onclick();
 assert.equal(messages.length,2);
 document.hidden=true;
 events.visibilitychange();
 assert.equal(mock.cancelled,1);
 journey.alert_at_ms++;
 await el.refresh.onclick();
 assert.equal(messages.length,2);
 document.hidden=false;
 await el.refresh.onclick();
 assert.equal(messages.length,3);
 journey.state='ACTIVE';
 await el.refresh.onclick();
 assert.equal(mock.cancelled,2);
});

test('unauthorized, revoked, expired, offline and rehearsal responses suppress playback',async()=>{
 for(const status of [401,403,404,410,503,'expired','practice','closed']){
  const {el,journey,messages,mock}=guardian();
  await el.verify.onclick();
  if(typeof status==='number')mock.status=status;
  if(status==='expired')journey.expires_at_ms=journey.server_now_ms;
  if(status==='practice')journey.mode='REHEARSAL';
  if(status==='closed')journey.state='ACTIVE';
  await el.voicePlay.onclick();
  assert.equal(messages.length,0,String(status));
 }
});

test('no remote speech even when it is the only voice available',async()=>{
 const {el,messages}=guardian([{lang:'en-IN',localService:false}]);
 await el.verify.onclick();
 assert.equal(el.voice.hidden,true);
 await el.voicePlay.onclick();
 assert.equal(messages.length,0);
});

test('local translations, English fallback and unavailable location',async()=>{
 for(const [language,index,expected] of [['hi',1,'स्थान उपलब्ध नहीं'],['bn',2,'অবস্থান জানা যায়নি'],['en',1,'No location']]){
  const {el,messages,journey}=guardian([english,{lang:language,localService:true}]);
  journey.location=null;
  await el.verify.onclick();
  el.lang.selectedIndex=index;
  el.lang.value=index===1?'hi':'bn';
  el.lang.onchange();
  await el.voicePlay.onclick();
  assert.ok(messages[0].text.includes(expected));
  assert.equal(messages[0].voice.lang.slice(0,2),language);
 }
});

test('manual stop and revocation cancel active audio, playback errors are visible',async()=>{
 const {el,messages,mock}=guardian();
 await el.verify.onclick();
 await el.voicePlay.onclick();
 await el.voicePlay.onclick();
 assert.equal(mock.cancelled,1);
 await el.voicePlay.onclick();
 messages.at(-1).onerror({type:'error'});
 assert.equal(el.voiceError.hidden,false);
 await el.voicePlay.onclick();
 mock.status=410;
 await el.refresh.onclick();
 assert.equal(mock.cancelled,2);
 assert.equal(el.voice.hidden,true);
});

test('coordinates are spoken digit by digit without guessing an address or age',async()=>{
 const {el,messages,journey}=guardian();
 journey.location={latitude:-1.23456,longitude:2.12345,timestamp_ms:null};
 await el.verify.onclick();
 await el.voicePlay.onclick();
 assert.match(messages[0].text,/minus 1 point 2 3 4 5 6, longitude 2 point 1 2 3 4 5/);
 assert.match(messages[0].text,/Recording time unknown/);
});

test('browser asks only on explicit opt-in, sends no subscription secrets and allows opt-out',async()=>{
 const actions=[];
 const browser={isSecureContext:true,PushManager:class{},
  Notification:{permission:'granted',requestPermission:async()=>{actions.push('request');return 'granted'}},
  navigator:{serviceWorker:{register:async path=>actions.push(path),ready:Promise.resolve({pushManager:{
   subscribe:async options=>{
    assert.equal(options.userVisibleOnly,true);
    assert.equal(options.applicationServerKey.length,65);
    return {endpoint:'https://example.invalid/mock',keys:{auth:'synthetic'}};
   }
  }})}}};
 const {el,journey,requests}=guardian([english],browser);
 journey.push={key:Buffer.alloc(65,1).toString('base64url'),enabled:false};
 await el.verify.onclick();
 assert.equal(el.push.hidden,false);
 assert.deepEqual(actions,[]);
 await el.pushToggle.onclick();
 assert.deepEqual(actions,['request','/share/guardian-worker.js']);
 assert.deepEqual(JSON.parse(requests.at(-2).options.body),{enabled:true,endpoint:'https://example.invalid/mock'});
 await el.pushToggle.onclick();
 assert.deepEqual(JSON.parse(requests.at(-2).options.body),{enabled:false});
 assert.equal(actions.length,2);
});

test('a slow response survives the next scheduled polling interval',async()=>{
 const {el,journey,mock,timers}=guardian();
 journey.state='ACTIVE';
 await el.verify.onclick();
 const pending=[];
 mock.delay=()=>new Promise(resolve=>pending.push(resolve));
 journey.state='SOS_ACTIVE';
 const first=timers[3000]();
 const next=timers[3000]();
 pending.shift()();
 await first;
 assert.equal(el.alert.hidden,false);
 assert.equal(pending.length,0);
 await next;
});

test('a slow revocation response cannot be discarded by a scheduled poll',async()=>{
 const {el,mock,timers}=guardian();
 await el.verify.onclick();
 mock.status=410;
 const pending=[];
 mock.delay=()=>new Promise(resolve=>pending.push(resolve));
 const revocation=timers[3000]();
 timers[3000]();
 pending.shift()();
 await revocation;
 assert.equal(el.map.hidden,true);
 assert.equal(el.status.textContent,'Location sharing stopped.');
});

test('an unknown GPS timestamp and absent precision do not turn into a fake age or NaN',async()=>{
 const {el,journey}=guardian();
 journey.location.timestamp_ms=null;
 await el.verify.onclick();
 assert.doesNotMatch(el.age.textContent,/NaN|undefined|\d{6,}/);
 assert.match(el.age.textContent,/unknown/i);
});

test('switching to a fresh pending watch clears the previous expired countdown message',async()=>{
 const {el,journey}=guardian();
 journey.state='CHECK_IN_PENDING';
 journey.check_in={status:'PENDING',deadline_ms:journey.server_now_ms-1};
 await el.verify.onclick();
 journey.check_in={status:'PENDING',deadline_ms:journey.server_now_ms+60000};
 await el.refresh.onclick();
 assert.doesNotMatch(el.watchText.textContent,/Time reached/);
});

test('disabling notifications overrides an old accepted status',async()=>{
 const browser={isSecureContext:true,PushManager:class{},Notification:{permission:'granted'},navigator:{serviceWorker:{}}};
 const {el,journey}=guardian([english],browser);
 journey.push={enabled:true,status:'ACCEPTED'};
 await el.verify.onclick();
 await el.pushToggle.onclick();
 assert.match(el.pushStatus.textContent,/stopped/i);
});

test('requesting an SMS code does not open the viewer or assert delivery',async()=>{
 const {el,requests}=guardian();
 await el.requestCode.onclick();
 assert.equal(requests.length,1);
 assert.ok(requests[0].path.endsWith('/code'));
 assert.match(el.verification.textContent,/unconfirmed/);
 assert.equal(el.refresh.disabled,true);
});

test('local Hindi and Bengali messages include the age of the last fix',async()=>{
 for(const [lang,index,unit] of [['hi',1,'मिनट'],['bn',2,'মিনিট']]){
  const {el,messages}=guardian([{lang,localService:true}]);
  await el.verify.onclick();
  el.lang.selectedIndex=index;el.lang.value=lang;el.lang.onchange();
  await el.voicePlay.onclick();
  assert.ok(messages[0].text.includes('2 '+unit));
 }
});
