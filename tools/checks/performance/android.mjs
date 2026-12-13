// Run in Chrome on a connected Android test device. Use a disposable loopback
// origin for the English save fixture. See docs/mobile-performance.md.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {minimumFramesPerSecond} from './frames.mjs';

const intro = process.argv.includes('--intro');
const endpoint = process.env.ALEX_CDP || 'http://127.0.0.1:9222';
const url = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
assert.ok(url.origin === 'http://127.0.0.1:'+url.port && url.pathname === '/playmobil_alex/');
url.search = '?debug';
url.hash = 'android-'+Date.now();
const out = process.env.ALEX_CHECK_OUT || 'work/android/'+(intro?'intro':'walk');
await fs.mkdir(out,{recursive:true});
const adb = (...args)=>execFileSync('adb',args,{encoding:'utf8'}).trim();
const report = {android:adb('shell','getprop','ro.build.version.release'),
  abi:adb('shell','getprop','ro.product.cpu.abi'),model:adb('shell','getprop','ro.product.model'),errors:[]};
// Open a normal Chrome tab. Record actual dimensions as well as fullscreen
// state since a debugger can keep the address bar visible on Android.
adb('shell','am','start','-W','-a','android.intent.action.VIEW','-d',url.href,'com.android.chrome');
const browser = await chromium.connectOverCDP(endpoint);
let page;
try {
  report.chrome = browser.version();
  for(let i=0;i<80 && !page;i++) {
    page = browser.contexts()[0].pages().find(p=>p.url()===url.href);
    if(!page)await new Promise(r=>setTimeout(r,100));
  }
  assert.ok(page,'Chrome did not open the test tab');
  const cdp = await page.context().newCDPSession(page);
  const wait = ms=>page.waitForTimeout(ms);
  const touch = (type,touchPoints=[])=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  async function tap(id,ms=100,dx=0,dy=0) {
    const target=page.locator('#'+id);
    await target.waitFor({state:'visible', timeout:15000});
    const box=await target.boundingBox();
    await touch('touchStart',[{x:box.x+box.width*(.5+.43*dx),y:box.y+box.height*(.5+.43*dy)}]);
    await wait(ms);
    await touch('touchEnd');
    await wait(140);
  }
  const key = async k=>{await page.keyboard.press(k,{delay:180});await wait(250);};
  const trace = (scene,state)=>page.waitForFunction(([scene,state])=>{
    const f=alexDiagnostics.traces.at(-1);
    return f?.scene===scene && f.state===state;
  },[scene,state],{timeout:90000});
  page.on('pageerror',err=>report.errors.push(err.message));
  let requests=0,bytes=0;
  page.on('response',r=>{
    if(r.status()===206 && r.url().includes('/assets/')){
      requests++;
      bytes+=Number(r.headers()['content-length']);
    }
  });
  await page.locator('input[value=en]').check({force:true});
  if(!intro){
    const fixture=JSON.parse(await fs.readFile(new URL('../../../evidence/performance/lake-save.en.json',import.meta.url)));
    await page.evaluate(async rows=>{
      const {createVFS}=await import('./src/host/vfs.js');
      const vfs=await createVFS('en');
      for(const [path,data] of rows){
        const previous=vfs.read(path);
        if(previous && (previous.length!==data.length || previous.some((b,i)=>b!==data[i])))
          throw Error('Use an empty test origin to preserve the existing save');
      }
      for(const [path,data] of rows){
        const a=path.split('\\');
        for(let i=2;i<a.length;i++){
          const dir=a.slice(0,i).join('\\');
          if(!vfs.stat(dir))vfs.mkdir(dir);
        }
        if(!vfs.write(path,new Uint8Array(data)))throw Error(path);
      }
      await vfs.close();
    },fixture);
  }
  const display=()=>page.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,
    screenHeight:screen.height,fullscreen:document.fullscreenElement===document.documentElement}));
  report.chooser=await display();
  await tap('play');
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.25);
  report.logo=await display();
  await tap('skip');
  await page.waitForFunction(()=>alexDiagnostics.traces.some(f=>f.scene==='bkgd' && f.state===9 &&
    f.native?.[4846080]>30),null,{timeout:90000});
  report.menuRanges={requests,bytes};
  const worker=page.workers().find(w=>w.url().endsWith('worker.js'));
  report.engine=await worker.evaluate(()=>{
    const {m,h}=alex,gl=h.graphics.gl;
    return {sha256:m.meta.wasmSha256,renderer:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL||gl.RENDERER)};
  });
  async function measure(label,action){
    const pcm=await page.evaluate(()=>alexDiagnostics.pcmFrames);
    await worker.evaluate(()=>{
      const {h}=alex;
      self.framesSeen=[];
      self.originalPresent=h.onPresent;
      h.onPresent=info=>{
        framesSeen.push([performance.now(),...(h.lastFrame?.position || [])]);
        originalPresent(info);
      };
    });
    await action();
    const {rows,layout}=await worker.evaluate(()=>{
      const {h}=alex;
      h.onPresent=originalPresent;
      return {rows:framesSeen,layout:h.graphics.dimensions()};
    });
    await fs.writeFile(out+'/'+label+'-frames.json',JSON.stringify(rows)+'\n');
    const ms=rows.slice(1).map((s,i)=>s[0]-rows[i][0]).sort((a,b)=>a-b);
    const durationMs=rows.at(-1)[0]-rows[0][0];
    const pcmFrames=await page.evaluate(()=>alexDiagnostics.pcmFrames)-pcm;
    report[label]={layout,frames:ms.length,durationMs,fps:ms.length*1000/durationMs,
      ...minimumFramesPerSecond(rows),percentilesMs:[.5,.95,.99].map(q=>ms[Math.floor(q*ms.length)]),
      start:rows[0].slice(1),end:rows.at(-1).slice(1),pcmFrames};
    assert.ok(ms.length>0 && pcmFrames>0,'Missing game presents or audio');
  }
  async function checkPicture(label){
    const image=await page.screenshot({path:out+'/'+label+'.jpg',type:'jpeg',quality:75});
    // Check composited pixels, including the upper and lower scene beyond
    // the old cinematic mattes. Ignore the toolbar and touch controls.
    report[label+'Picture']=await page.evaluate(async png=>{
      const bytes=Uint8Array.from(atob(png),c=>c.charCodeAt(0));
      const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
      const ctx=new OffscreenCanvas(100,100).getContext('2d');
      ctx.drawImage(bitmap,0,0,100,100);
      return [14,45,79].map(y=>{
        const pixels=ctx.getImageData(35,y,30,7).data;
        let lit=0;
        for(let i=0;i<pixels.length;i+=4)if(Math.max(...pixels.subarray(i,i+3))>24)lit++;
        return lit/210;
      });
    },image.toString('base64'));
    assert.ok(report[label+'Picture'].every(x=>x>.3),'Dark or missing picture at '+label);
  }
  await wait(600);
  await tap('use');
  if(intro){
    await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.editing);
    for(const k of 'alex')await key(k);
    await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.name==='alex');
    await tap('use');
    await trace('env_intro',9);
    await wait(1900);
    report.story=await display();
    assert.ok(report.story.height>report.story.width && report.story.fullscreen);
    await checkPicture('intro');
    await measure('intro',()=>wait(4100));
    await tap('skip');
    await trace('envir_maison_lac',9);
    await tap('skip');
    // The button hides on acceptance. The story still has to finish the
    // actors' waypoints, and the tutorial can request a key before motion.
    await page.locator('#skip').waitFor({state:'hidden',timeout:15000});
    await worker.evaluate(async()=>{
      const {h}=alex, first=h.graphics.frames, until=performance.now()+15000;
      while(h.cutscenes.speed!==1 || h.graphics.frames-first<12){
        if(performance.now()>until)throw Error('Lake presentation did not resume after skip');
        await new Promise(resolve=>setTimeout(resolve,50));
      }
    });
  }else{
    await trace('bkgd',20);
    await wait(650);
    await key('ArrowDown');await tap('use');
    await trace('envir_maison_lac',9);
    report.lakeRanges={requests,bytes};
    await wait(2200);
    for(const [x,y,t] of [[0,-1,480],[-1,0,330],[1,0,330]])await tap('stick',t,x,y);
    await measure('walk',async()=>{
      for(const [x,y,t] of [[0,-1,2100],[-1,0,1000],[0,-1,2100],[1,0,1350],[0,-1,1650],[-1,0,800],[0,-1,1800]])
        await tap('stick',t,x,y);
    });
    assert.ok(Math.hypot(...report.walk.end.map((n,i)=>n-report.walk.start[i]))>1);
    // Keep interception outside the measured walk.
    report.dispatch=await worker.evaluate(async()=>{
      const g=alex.h.graphics,gl=g.gl,draw=gl.drawArrays;
      const start=g.draws,frame=g.frames;
      let calls=0;
      gl.drawArrays=function(...args){calls++;return draw.apply(this,args);};
      await new Promise(resolve=>setTimeout(resolve,2000));
      gl.drawArrays=draw;
      return {frames:g.frames-frame,native:g.draws-start,webgl:calls};
    });
    await tap('escape');await trace('envir_maison_lac',16);
    await wait(450);await tap('use');await trace('envir_maison_lac',9);
  }
  await wait(900);
  await checkPicture('lake');
  report.errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  assert.deepEqual(report.errors,[]);
  report.passed=true;
  console.log(JSON.stringify(report,null,2));
}finally{
  await fs.writeFile(out+'/result.json',JSON.stringify(report,null,2)+'\n');
  await page?.close();
  await browser.close();
}
