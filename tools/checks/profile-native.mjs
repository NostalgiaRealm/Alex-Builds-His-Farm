import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {startWorkerThrottle} from './performance/worker-throttle.mjs';
import {minimumFramesPerSecond} from './performance/frames.mjs';

const base = process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/';
const label = process.env.ALEX_PROFILE || 'bkgd';
const rate = Number(process.env.ALEX_THROTTLE || 8);
const duration = Number(process.env.ALEX_PROFILE_MS || 8000);
const out = 'evidence/performance/';
const browser = await chromium.launch({executablePath:'/usr/bin/google-chrome',
  args:[...(process.env.ALEX_CDP_PORT?['--remote-debugging-port='+process.env.ALEX_CDP_PORT]:[]),'--autoplay-policy=no-user-gesture-required','--ignore-gpu-blocklist','--enable-gpu','--use-angle=gl','--ozone-platform=x11']});
let controller;
try {
  const page = await browser.newPage({viewport:{width:800,height:360},deviceScaleFactor:2,hasTouch:true});
  page.on('console', message => { if(message.type()==='error')console.error(message.text()); });
  const renderer=await page.evaluate(()=>{
    const gl=document.createElement('canvas').getContext('webgl2');
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    return gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL || gl.RENDERER);
  });
  const dir = process.env.ALEX_GAME_DIR;
  if (process.env.ALEX_HOST_SOURCE) {
    await page.context().route(/\/src\/host\/(?:machine|threads)\.js$/, async route => {
      const file = new URL(route.request().url()).pathname.split('/').pop();
      await route.fulfill({ path:'source/host/'+file, contentType:'text/javascript' });
    });
  }
  if (dir) await page.context().route('**/game/**', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (!name.startsWith('alex.')) return route.continue();
    await route.fulfill({ path:dir+'/'+name, contentType:name.endsWith('.wasm')?'application/wasm':name.endsWith('.json')?'application/json':'application/octet-stream' });
  });
  await page.goto(base+'?debug');
  const save = process.env.ALEX_SAVE;
  if (save) {
    const source=JSON.parse(await fs.readFile(save));
    const files=Array.isArray(source)?source:source.result.result.value;
    await page.evaluate(async rows=>{
      const {createVFS}=await import(new URL('src/host/vfs.js',document.baseURI));
      const vfs=await createVFS('en',{baseURL:new URL('assets/',document.baseURI).href});
      for(const [path,data] of rows){
        const parts=path.split('\\');
        for(let i=2;i<parts.length;i++){
          const dir=parts.slice(0,i).join('\\');
          if(!vfs.stat(dir)&&!vfs.mkdir(dir))throw Error('Could not restore native save directory '+dir);
        }
        if(!vfs.write(path,new Uint8Array(data)))throw Error('Could not restore native save '+path);
      }
      await vfs.close();
    },files);
  }
  await page.locator('input[value="en"]').check({force:true});
  await page.locator('#play').click();
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.25);
  console.log('Original video playing, sending two-second hold');
  await page.keyboard.down('e'); await page.waitForTimeout(2170); await page.keyboard.up('e');
  console.log('Waiting for original bkgd');
  await page.waitForFunction(()=>window.alexDiagnostics.errors.length ||
    (window.alexDiagnostics.scene==='bkgd' && window.alexDiagnostics.frames>15),{},{timeout:90000});
  if (await page.evaluate(()=>window.alexDiagnostics.errors.length)) {
    throw Error((await page.evaluate(()=>window.alexDiagnostics.errors))[0]);
  }
  console.log('Native menu running');
  const lake = process.env.ALEX_SCENE === 'lake';
  async function tap(key, duration=220) {
    await page.keyboard.down(key);
    await page.waitForTimeout(duration);
    await page.keyboard.up(key);
    await page.waitForTimeout(140);
  }
  async function state(predicate,timeout=90000) {
    await page.waitForFunction(predicate,{}, {timeout});
  }
  if (lake) {
    await state(()=>window.alexDiagnostics.traces.at(-1)?.state===9 && window.alexDiagnostics.frames>30);
    await tap('Enter',320);
    if(save) {
      await state(()=>window.alexDiagnostics.traces.at(-1)?.state===20);
      await page.waitForTimeout(700);
      await tap('ArrowDown',250);
      await tap('Enter',310);
    } else {
      await state(()=>window.alexDiagnostics.traces.at(-1)?.editing===true);
      for(const k of 'alex')await tap(k,220);
      await state(()=>window.alexDiagnostics.traces.at(-1)?.name==='alex');
      await tap('Enter',310);
      await state(()=>window.alexDiagnostics.scene?.toLowerCase()==='env_intro');
      console.log('Intro running');
      if(process.env.ALEX_SKIP==='1'){
        await page.locator('#skip').waitFor({state:'visible',timeout:60000});
        await tap('e',2250);
      }
    }
    await state(()=>window.alexDiagnostics.scene?.toLowerCase()==='envir_maison_lac'||window.alexDiagnostics.errors.length,240000);
    await state(()=>window.alexDiagnostics.traces.at(-1)?.scene.toLowerCase()==='envir_maison_lac' && window.alexDiagnostics.traces.at(-1)?.state===9);
    console.log('Lake reached');
  }
  const wc = await browser.newBrowserCDPSession();
  const target = (await wc.send('Target.getTargets')).targetInfos.find(t=>t.type==='worker'&&t.url.includes('worker.js'));
  if (!target) throw Error('Native game worker missing');
  const {sessionId} = await wc.send('Target.attachToTarget',{targetId:target.targetId,flatten:false});
  let id=0;
  const pending=new Map();
  wc.on('Target.receivedMessageFromTarget', e=>{
    if(e.sessionId!==sessionId)return;
    const event=JSON.parse(e.message);
    if(event.id && pending.has(event.id)) {
      pending.get(event.id)(event);
      pending.delete(event.id);
    }
  });
  async function send(method,params={}) {
    const n=++id;
    const reply = new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Worker CDP timeout '+method)),15000);
      pending.set(n,v=>{clearTimeout(timer);resolve(v);});
    });
    await wc.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({id:n,method,params})});
    const result = await reply;
    if(result.error)throw Error(method+' '+result.error.message);
    return result.result;
  }
  console.log('Worker attached');
  if(process.env.ALEX_INSPECT) {
    await send('Runtime.evaluate',{expression:`(() => {
      const m=self.alex.m;
      self.probe={};
      const count=(name,fn)=>(...args)=>{
        const stats=self.probe[name]??=[0,0];
        stats[0]++;
        const t=performance.now();
        try{return fn(...args);}finally{stats[1]+=performance.now()-t;}
      };
      m.thunks.forEach((v,i)=>{m.thunks[i]=count(m.thunkNames[i]||('id'+i),v);});
      for(const name of ['saveRegisters','restoreRegisters','withNativeContext']){
        if(m[name])m[name]=count(name,m[name].bind(m));
      }
    })()`});
  }
  const pageCDP=await page.context().newCDPSession(page);
  await pageCDP.send('Emulation.setCPUThrottlingRate',{rate});
  let throttle='CDP worker and page', unsupportedWorkerMethod;
  if (rate>1) {
    try {
      await send('Emulation.setCPUThrottlingRate',{rate});
    } catch (e) {
      unsupportedWorkerMethod=e.message;
      controller=await startWorkerThrottle(browser,{rate,expectedWorkerUrl:'worker.js'});
      throttle='CDP page and calibrated dedicated-worker CPU time controller';
    }
  }
  console.log('Throttle active',throttle);
  await page.waitForTimeout(2200);
  // The Linux CPU limiter stops this worker with ptrace. V8's sampling
  // profiler needs asynchronous stack capture on that same worker, so collect
  // the timing run and unobstructed CPU profile in separate browser sessions.
  const profiling = !controller;
  if (profiling) {
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval',{interval:1000});
    await send('Profiler.start');
  }
  console.log(profiling ? 'Profiling' : 'Measuring frame intervals');
  const evaluate = async expression => (await send('Runtime.evaluate',{expression,returnByValue:true})).result.value;
  const details = await evaluate(`(() => {
    const {m,h}=self.alex;
    const original=h.onPresent;
    self.frameSamples=[];
    h.onPresent=info=>{
      self.frameSamples.push([performance.now(),...(h.lastFrame?.position||[0,0,0])]);
      original?.(info);
    };
    return {sha256:m.meta.wasmSha256,layout:h.graphics.dimensions()};
  })()`);
  const initial=await page.evaluate(()=>({frame:window.alexDiagnostics.frames,now:performance.now()}));
  let selectionStart,selectionEnd;
  if(lake && save){
    const sequence=[['ArrowUp',2500],['ArrowLeft',1250],['ArrowUp',2200],['ArrowRight',1500],['ArrowUp',2000],['ArrowLeft',850],['ArrowUp',2400]];
    // Use all movement and turning inputs once to warm their native paths.
    for(const [key,ms] of sequence)await tap(key,Math.min(ms,420));
    const start=await evaluate('performance.now()');
    for(let i=0;i<2;i++)for(const [key,ms] of sequence)await tap(key,ms);
    const stop=await evaluate('performance.now()');
    selectionStart=await evaluate('performance.now()');
    await tap('Space',280);
    await page.waitForTimeout(2900);
    selectionEnd=await evaluate('performance.now()');
    await page.screenshot({path:out+label+'-interact.png'});
    await evaluate('self.walkWindow='+JSON.stringify([start,stop]));
  } else if (lake) {
    const reminded=()=>page.evaluate(()=>window.alexDiagnostics.reads.some(r=>r.scene.toLowerCase()==='envir_maison_lac' && /alxxxx0[56]\.mpu$/i.test(r.path)));
    const limit=Date.now()+320000;
    let lastCheckpoint=0;
    while(!await reminded() && Date.now()<limit){
      await tap('ArrowUp',1050);
      await page.waitForTimeout(3500);
      if(Date.now()-lastCheckpoint>12000){
        lastCheckpoint=Date.now();
        const progress=await page.evaluate(()=>({frame:window.alexDiagnostics.frames,trace:window.alexDiagnostics.traces.at(-1),sound:window.alexDiagnostics.reads.at(-1)}));
        console.log('Lake progress',progress.frame,progress.trace?.position,progress.sound?.path);
      }
    }
    if(!await reminded())throw Error('Missing native Oscar reminder');
    await page.waitForTimeout(7200);
    selectionStart=await evaluate('performance.now()');
    await tap('Space',280);
    await page.waitForTimeout(3000);
    selectionEnd=await evaluate('performance.now()');
    await page.screenshot({path:out+label+'-oscar.png'});
  } else {
    await page.waitForTimeout(duration);
  }
  const exactSamples=await evaluate('self.frameSamples');
  const end=await page.evaluate(()=>({frame:window.alexDiagnostics.frames,now:performance.now(),
    scene:window.alexDiagnostics.scene,graphics:window.alexDiagnostics.graphics,
    times:window.alexDiagnostics.intervals.slice(),errors:window.alexDiagnostics.errors}));
  const profile=profiling ? (await send('Profiler.stop')).profile : {nodes:[],samples:[],timeDeltas:[]};
  const hostTotals=process.env.ALEX_INSPECT ? (await send('Runtime.evaluate',{
    expression:'Object.entries(self.probe).sort((a,b)=>b[1][1]-a[1][1]).slice(0,40)',returnByValue:true
  })).result.value : undefined;
  const timing=controller?await controller.stop():null;
  controller=null;
  const frames=end.frame-initial.frame, samples=(frames > 0 ? end.times.slice(-frames) : []).sort((a,b)=>a-b);
  const counts=new Map(profile.nodes.map(n=>[n.id,0]));
  for(let i=0;i<profile.samples.length;i++){
    const n=profile.samples[i];
    counts.set(n,(counts.get(n)||0)+profile.timeDeltas[i]);
  }
  const total=profile.timeDeltas.reduce((a,b)=>a+b,0)||1;
  const top=profile.nodes.map(n=>({function:n.callFrame.functionName,url:n.callFrame.url,msec:(counts.get(n.id)||0)/1000,
    share:(counts.get(n.id)||0)*100/total})).sort((a,b)=>b.msec-a.msec).slice(0,40);
  function summarizeWindow(rows){
    if(rows.length<2)return null;
    const times=rows.slice(1).map((r,i)=>r[0]-rows[i][0]).sort((a,b)=>a-b);
    const ms=rows.at(-1)[0]-rows[0][0];
    return {frames:times.length,durationMs:ms,fps:1000*times.length/ms,
      oneSecondWindows:minimumFramesPerSecond(rows),
      p50Ms:times[Math.floor(times.length*.5)],p95Ms:times[Math.floor(times.length*.95)],
      p99Ms:times[Math.floor(times.length*.99)],startPosition:rows[0].slice(1),endPosition:rows.at(-1).slice(1)};
  }
  let longest=[],moving=[];
  for(const [i,row] of exactSamples.entries()){
    if(!i)continue;
    const prev=exactSamples[i-1];
    if(Math.hypot(...row.slice(1).map((v,k)=>v-prev[k+1]))>0.00005){
      if(!moving.length)moving.push(prev);
      moving.push(row);
      if(moving.length>longest.length)longest=moving;
    }else moving=[];
  }
  const walkWindow=lake&&save?await evaluate('self.walkWindow'):null;
  const active=lake?{
    continuousMotion:summarizeWindow(longest),
    movementAndTurning:walkWindow?summarizeWindow(exactSamples.filter(r=>r[0]>=walkWindow[0]&&r[0]<=walkWindow[1])):undefined,
    selection:summarizeWindow(exactSamples.filter(r=>r[0]>=selectionStart&&r[0]<=selectionEnd)),
    voicePaths:await page.evaluate(()=>window.alexDiagnostics.reads.filter(r=>r.scene?.toLowerCase()==='envir_maison_lac' && /alxxxx0[567]\.mpu$/i.test(r.path)))
  }:undefined;
  const summary={browser:await browser.version(),renderer,scene:end.scene,frames,elapsed:end.now-initial.now,
    fps:1000*frames/(end.now-initial.now),p50:samples[Math.floor(samples.length*.5)],p95:samples[Math.floor(samples.length*.95)],
    nominalThrottle:rate,throttle,unsupportedWorkerMethod,controllerLog:timing?.logs,graphics:end.graphics,
    errors:end.errors,details,active,exact:summarizeWindow(exactSamples),hostTotals,top};
  await fs.mkdir(out,{recursive:true});
  if(lake)await fs.writeFile(out+label+'-frames.json',JSON.stringify(exactSamples));
  await fs.writeFile(out+label+'.json',JSON.stringify(summary,null,2));
  if(profiling)await fs.writeFile(out+label+'.cpuprofile',JSON.stringify(profile));
  console.log(JSON.stringify({...summary,top:top.slice(0,8)},null,2));
} finally {
  if(controller)await controller.stop();
  await browser.close();
}
