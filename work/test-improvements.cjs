// Unit and Playwright E2E checks for atmosphere, quality presets, context recovery,
// portrait FOV, map fetch retry, offscreen minimap cache, and Blender soft budgets.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const {setTimeout:pause}=require('node:timers/promises');
const esbuild=require('esbuild');
const THREE=require('three');
const {chromium}=require('playwright-core');

const root=path.resolve(__dirname,'..');
const origin='http://127.0.0.1:18784';

function loadCjs(rel){
 const file=path.join(root,rel);
 const code=esbuild.transformSync(fs.readFileSync(file,'utf8'),{format:'cjs',loader:'js'}).code;
 return Function('require','module','exports',code+';return module.exports')(require,{exports:{}},{});
}

function testAtmosphereUnit(){
 const {TIMES,TIME_LABELS,ATMOSPHERE}=loadCjs('src/atmosphere.js');
 assert.deepEqual(TIMES,['day','golden','twilight','night']);
 for(const k of TIMES){
  assert.ok(TIME_LABELS[k],'Missing label for '+k);
  const p=ATMOSPHERE[k];
  assert.ok(p,'Missing preset for '+k);
  assert.equal(p.sunPos.length,3);
  assert.equal(p.skyTop.length,3);
  assert.equal(p.skyMid.length,3);
  assert.equal(p.skyHorizon.length,3);
  assert.equal(p.skyHorizonSun.length,3);
  assert.equal(p.sunHaloColor.length,3);
  assert.equal(typeof p.fogDensity,'number');
  assert.equal(typeof p.lightsOn,'boolean');
  assert.equal(typeof p.darkUI,'boolean');
  assert.equal(typeof p.waterNight,'boolean');
  assert.equal(typeof p.starSky,'boolean');
 }
 console.log('PASS unit: atmosphere presets & labels');
}

function testPortraitFovUnit(){
 const {createMotor}=require('../src/motor.js');
 const {thirdPerson}=loadCjs('src/follow.js');
 let time=100;
 const origPerf=globalThis.performance;
 Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:()=>time}});
 try{
  const world={ground:()=>0,ceiling:()=>100,distance:(_,__,d)=>d,slide:()=>{}};
  const motor=createMotor(world,require('../src/player.json'));
  const player=thirdPerson(new THREE.Scene(),{world,motor,actor:{root:new THREE.Group(),light(){},pose(){}}});
  const check=(aspect,riding=false)=>{
   motor.reset();
   if(riding)motor.ride(true);
   const focus=new THREE.PerspectiveCamera(58,aspect,0.1,1000);
   time+=32;
   return player.view({},focus,false).fov;
  };
  const portrait=check(390/844);
  const square=check(1);
  const landscape=check(16/9);
  assert.ok(portrait>66,'Expected portrait FOV > 66, got '+portrait);
  assert.equal(square,58,'Square aspect must remain exact 58');
  assert.equal(landscape,58,'Landscape aspect must remain exact 58');
  console.log('PASS unit: portrait FOV adaptation',{portrait:+portrait.toFixed(2),square,landscape});
 }finally{
  Object.defineProperty(globalThis,'performance',{configurable:true,value:origPerf});
 }
}

async function testMapRetryUnit(){
 const {fetchWithRetry}=loadCjs('src/map-cache.js');
 const glb=new Uint8Array(16);
 const view=new DataView(glb.buffer);
 view.setUint32(0,0x46546c67,true);
 view.setUint32(4,2,true);
 view.setUint32(8,glb.byteLength,true);
 const streamOf=bytes=>new ReadableStream({start(c){c.enqueue(bytes);c.close()}});

 let calls=0;
 const notes=[];
 const okBuf=await fetchWithRetry('/campus.glb',glb.byteLength,msg=>notes.push(msg),{
  maxAttempts:3,
  baseDelayMs:1,
  sleep:async()=>{},
  fetchImpl:async()=>{
   calls++;
   if(calls===1)throw new TypeError('network down');
   if(calls===2)return {ok:false,status:503};
   return {ok:true,status:200,body:streamOf(glb)};
  }
 });
 assert.equal(calls,3);
 assert.equal(okBuf.byteLength,glb.byteLength);
 assert.ok(notes.some(n=>n.includes('2/3')),'Expected retry 2/3 notice');
 assert.ok(notes.some(n=>n.includes('3/3')),'Expected retry 3/3 notice');

 let calls404=0;
 await assert.rejects(()=>fetchWithRetry('/missing.glb',16,()=>{},{
  maxAttempts:3,
  baseDelayMs:1,
  sleep:async()=>{},
  fetchImpl:async()=>{calls404++;return {ok:false,status:404}}
 }),/Model HTTP 404/);
 assert.equal(calls404,1,'HTTP 404 must not retry');
 console.log('PASS unit: map-cache fetchWithRetry');
}

function testZoneBudgetUnit(){
 const pyCode=`
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(root,'maps'))})
import zone

def mk(faces, mats, action='add'):
    return {'action': action, 'geometry': {'faces': [[0,1,2]] * faces}, 'materials': mats}

small = zone.summarize_budget({'garden_bench': mk(120, ['Wood', 'garden_paint'])}, {'Wood': [1,1,1,1]})
assert small['total_faces'] == 120 and small['new_materials'] == ['garden_paint'] and not small['warnings'], small

big_obj = zone.summarize_budget({'garden_statue': mk(35000, ['Wood'])}, {'Wood': [1,1,1,1]})
assert len(big_obj['warnings']) == 1 and 'garden_statue' in big_obj['warnings'][0], big_obj

big_total = zone.summarize_budget({
    'garden_a': mk(25000, []),
    'garden_b': mk(25000, []),
    'garden_c': mk(15000, []),
    'garden_old': {'action': 'delete'}
}, {})
assert big_total['total_faces'] == 65000 and any('合计面数' in w for w in big_total['warnings']), big_total

many_mats = zone.summarize_budget({'garden_m': mk(10, [f'garden_m{i}' for i in range(9)])}, {})
assert len(many_mats['new_materials']) == 9 and any('新增材质数' in w for w in many_mats['warnings']), many_mats
print('PASS')
`;
 const out=execFileSync('python3',['-c',pyCode],{encoding:'utf8'}).trim();
 assert.equal(out,'PASS');
 console.log('PASS unit: maps/zone.py summarize_budget');
}

async function testBrowserE2E(){
 const py=process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python';
 const proc=spawn(py,['-B','online/preview.py'],{cwd:root,stdio:'ignore'});
 let browser;
 try{
  let ready=false;
  for(let i=0;i<80;i++){
   if(proc.exitCode!==null)throw Error('Preview server exited');
   try{if((await fetch(origin+'/',{method:'HEAD'})).ok){ready=true;break}}catch{}
   await pause(100);
  }
  assert.ok(ready,'Preview server did not start');
  browser=await chromium.launch({
   channel:process.env.BROWSER_CHANNEL||'chrome',
   args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']
  });

  // Desktop E2E
  const desktopCtx=await browser.newContext({viewport:{width:1280,height:720},deviceScaleFactor:1});
  const page=await desktopCtx.newPage();
  page.setDefaultTimeout(60000);
  const errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(origin))external.push(r.url())});

  const t0=Date.now();
  const mark=msg=>console.log(`[e2e +${((Date.now()-t0)/1000).toFixed(1)}s] ${msg}`);
  await page.goto(origin+'/#frog',{timeout:90000});
  await page.waitForSelector('#cover',{state:'detached',timeout:90000});
  await pause(400);
  mark('desktop loaded');

  // Open performance panel and test atmosphere cycling via #timeMode, KeyT, KeyN
  await page.evaluate(()=>document.getElementById('meter').click());
  await page.waitForSelector('#perfPanel:not([hidden])');
  assert.equal(await page.inputValue('#timeMode'),'day');

  await page.selectOption('#timeMode','golden');
  assert.equal(await page.evaluate(()=>document.body.classList.contains('night')),false);
  assert.equal(await page.textContent('#walkNight span'),'夜景');
  mark('golden ok');

  await page.selectOption('#timeMode','twilight');
  assert.equal(await page.evaluate(()=>document.body.classList.contains('night')),true);
  assert.equal(await page.textContent('#walkNight span'),'日景');
  mark('twilight ok');

  await page.keyboard.press('KeyT');
  assert.equal(await page.inputValue('#timeMode'),'night');
  await page.keyboard.press('KeyT');
  assert.equal(await page.inputValue('#timeMode'),'day');
  assert.equal(await page.evaluate(()=>document.body.classList.contains('night')),false);
  await page.keyboard.press('KeyN');
  assert.equal(await page.inputValue('#timeMode'),'night');
  await page.keyboard.press('KeyN');
  assert.equal(await page.inputValue('#timeMode'),'day');
  mark('KeyT/KeyN cycle ok');

  // Test quality presets and persistence (including genuine downscale cap at 1920x1080)
  for(const q of ['low','medium','high','auto']){
   await page.selectOption('#qualityMode',q);
   assert.equal(await page.evaluate(()=>localStorage.getItem('zhyz.quality.v1')),q);
  }
  await page.selectOption('#qualityMode','low');
  await page.setViewportSize({width:1920,height:1080});
  await pause(150);
  const px=await page.evaluate(()=>{const c=document.querySelector('#stage canvas');return c.width*c.height});
  assert.ok(px<=1250000,'Low quality exceeded pixel cap at 1920x1080: '+px);
  await page.setViewportSize({width:1280,height:720});
  mark('quality caps ok (low@1080p px='+px+')');

  await page.reload({timeout:90000});
  await page.waitForSelector('#cover',{state:'detached',timeout:90000});
  assert.equal(await page.inputValue('#qualityMode'),'low');
  mark('quality persistence ok');

  // Test WebGL context lost / restored recovery overlay
  const prevented=await page.evaluate(()=>{
   const c=document.querySelector('#stage canvas');
   const ev=new Event('webglcontextlost',{cancelable:true});
   c.dispatchEvent(ev);
   return ev.defaultPrevented;
  });
  assert.equal(prevented,true,'webglcontextlost must call preventDefault()');
  assert.equal(await page.isVisible('#contextLost'),true);
  await page.evaluate(()=>document.querySelector('#stage canvas').dispatchEvent(new Event('webglcontextrestored')));
  assert.equal(await page.isHidden('#contextLost'),true);
  mark('webglcontextlost recovery ok');

  // Test offscreen-cached minimap rendering
  await page.evaluate(()=>document.getElementById('openNav').click());
  await page.waitForSelector('#tourBox:not([hidden])');
  const painted=await page.evaluate(()=>{
   const m=document.getElementById('tourMap');
   const d=m.getContext('2d').getImageData(0,0,m.width,m.height).data;
   let nonZero=0;
   for(let i=3;i<d.length;i+=40)if(d[i]>0)nonZero++;
   return nonZero;
  });
  assert.ok(painted>50,'Expected #tourMap to contain painted pixels, got '+painted);
  mark('minimap cache ok ('+painted+' samples)');

  assert.deepEqual(errors,[],'Desktop errors: '+JSON.stringify(errors));
  assert.deepEqual(external,[],'Desktop external requests: '+JSON.stringify(external));
  await desktopCtx.close();

  // Mobile portrait E2E
  const mobileCtx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  const mp=await mobileCtx.newPage();
  mp.setDefaultTimeout(60000);
  const mErrors=[],mExternal=[];
  mp.on('pageerror',e=>mErrors.push(e.message));
  mp.on('console',m=>{if(m.type()==='error')mErrors.push(m.text())});
  mp.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(origin))mExternal.push(r.url())});
  await mp.goto(origin+'/#frog',{timeout:90000});
  await mp.waitForSelector('#cover',{state:'detached',timeout:90000});
  await mp.evaluate(()=>document.getElementById('touchMore').click());
  await mp.waitForSelector('#touchMenu:not([hidden])');
  assert.ok(await mp.isVisible('#touchMenu #timeMode'),'timeMode should be visible in mobile menu');
  assert.ok(await mp.isVisible('#touchMenu #qualityMode'),'qualityMode should be visible in mobile menu');
  await mp.evaluate(()=>{
   const s=document.querySelector('#touchMenu #timeMode');
   s.value='golden';s.dispatchEvent(new Event('change',{bubbles:true}));
  });
  assert.equal(await mp.inputValue('#timeMode'),'golden');
  assert.deepEqual(mErrors,[],'Mobile errors: '+JSON.stringify(mErrors));
  assert.deepEqual(mExternal,[],'Mobile external requests: '+JSON.stringify(mExternal));
  await mobileCtx.close();
  mark('mobile portrait ok');

  console.log('PASS e2e: atmosphere sync, quality persistence, context lost recovery, minimap cache, mobile portrait menu');
 }finally{
  await browser?.close();
  proc.kill();
 }
}

async function main(){
 testAtmosphereUnit();
 testPortraitFovUnit();
 await testMapRetryUnit();
 testZoneBudgetUnit();
 await testBrowserE2E();
}

main().catch(e=>{console.error(e);process.exitCode=1});
