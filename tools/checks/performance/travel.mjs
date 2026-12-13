// Measure actual farm book trips in a fresh loopback profile.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';

const android=process.argv.includes('--android');
const endpoint = process.env.ALEX_CDP || 'http://127.0.0.1:9222';
const url = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
assert.ok(url.origin === 'http://127.0.0.1:'+url.port && url.pathname === '/playmobil_alex/');
url.search = '?debug';
url.hash='farm-trip-'+Date.now();
const out = process.env.ALEX_CHECK_OUT || 'work/travel/check';
await fs.mkdir(out,{recursive:true});
const report={legs:[],errors:[]};
const browser=android ? await chromium.connectOverCDP(endpoint) : await chromium.launch({
  executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--mute-audio','--ignore-gpu-blocklist','--enable-gpu','--use-angle=gl','--ozone-platform=x11'],
});
let page;
try {
  report.chrome=browser.version();
  if(android){
    const adb=(...args)=>execFileSync('adb',args,{encoding:'utf8'}).trim();
    report.android=adb('shell','getprop','ro.build.version.release');
    report.abi=adb('shell','getprop','ro.product.cpu.abi');
    page=await browser.contexts()[0].newPage();
  }else page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:411,height:834},deviceScaleFactor:2.625});
  page.on('pageerror',err=>report.errors.push(err.message));
  await page.goto(url.href);
  await page.evaluate(()=>{
    document.addEventListener('pointerdown',e=>{
      if(e.target.closest('#use'))self.confirmed=performance.timeOrigin+performance.now();
    },true);
  });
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
  let requests=0,bytes=0;
  page.on('response',r=>{
    if(r.status()===206 && r.url().includes('/assets/')){
      requests++;
      bytes+=Number(r.headers()['content-length']);
    }
  });
  await page.locator('input[value=en]').check({force:true});
  // Use only an empty origin or a previous copy of this exact save.
  {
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
  // Compare pointerdown in the page with the first active presentation in
  // the worker. timeOrigin puts both monotonic clocks on the same timeline.
  await worker.evaluate(detail=>{
    const {h,m}=alex,v=h.vfs;
    const original=h.onPresent, read=v.rangeReader, before=h.frameBoundary;
    const now=()=>performance.timeOrigin+performance.now();
    let dest='',start=0,stats,events=[];
    const state=()=>[m.u8[0x71c340],m.cstr(0x71c341),m.cstr(0x71c445)];
    self.observe=scene=>{
      start=now();dest=scene;events=[];
      stats={ranges:0,bytes:0,blockingMs:0,peakCache:v.cacheBytes};
    };
    if(detail)h.frameBoundary=()=>{
      before();
      if(!dest)return;
      const [code,scene,next]=state();
      if(events.at(-1)?.slice(1).join()!==[code,scene,next].join())events.push([Math.round(now()-start),code,scene,next]);
    };
    v.rangeReader=function(...args){
      const t=now(),data=read.apply(this,args);
      if(dest){
        stats.ranges++;stats.bytes+=data.length;stats.blockingMs+=now()-t;
        stats.peakCache=Math.max(stats.peakCache,v.cacheBytes);
      }
      return data;
    };
    if(detail){
      const raw=v.readRange;
      v.readRange=function(path,pos,len){
        if(dest){
          const f=v.stat(path);
          if(f && !f.data && f.offset>=0 && pos<f.size && len)
            (stats.reads??=[]).push([Math.round(now()-start),...state(),f.name,pos,Math.min(f.size-pos,len)]);
        }
        return raw.apply(this,arguments);
      };
    }
    h.onPresent=info=>{
      original(info);
      if(!dest || h.lastFrame?.scene!==dest || h.lastFrame.state!==9)return;
      stats.first=now();stats.scene=dest;
      stats.cacheBytes=v.cacheBytes;
      stats.blockingMs=Math.round(stats.blockingMs);
      if(detail)stats.events=events;
      dest='';
    };
    self.trip=()=>stats;
  },!!process.env.TRACE_READS);
  // The animation on arrival can continue beyond the timed interval.
  // Don't attempt another book trip until Alex can move again.
  const sample=()=>worker.evaluate(()=>{
    const {m,h}=alex, word=p=>m.u32[p>>>2], page=word(0x5e1854);
    const state=m.u8[0x71c340], book=state===0x29, prompt=book && !!m.u8[0x5e17f0];
    const fixed=word(word(0x7f8560+17*4)),rule=word(fixed+0x99d4+8)-fixed;
    return {
      scene:h.lastFrame.scene,state,rule,
      free:state===9 && (rule===0x1780 || rule===0x1678) && !!word(0x5b65d4),
      ready:book && !word(0x5e17a8) && m.i32[0x5e17a0>>>2]===-1 && !word(0x5e1830),
      canClose:book && !!m.u8[word(0x71c2a8)+24],
      enabled:book && !!m.u8[word(0x71c2ac)+24],
      destination:book && page ? m.cstr(page+0x94) : null,
      choice:prompt ? m.cstr(word(0x5e1794)+0x2c) : null,
      cinematic:h.cinematic
    };
  });
  async function until(label,fn,skip=false){
    const end=Date.now()+90000;
    for(;;){
      const s=await sample();
      if(fn(s))return s;
      assert.ok(Date.now()<end,label+' timed out '+JSON.stringify(s));
      if(skip && s.cinematic && await page.locator('#skip').isVisible())await tap('skip');
      await wait(60);
    }
  }
  const pages=['envir_maison_lac','labyrinth','env_poulailler','env_etable','env_ecurie'];
  const [lake,maze,coop,barn,stable]=pages;
  await wait(550);await tap('use');await trace('bkgd',20);await wait(640);
  await key('ArrowDown');await worker.evaluate(s=>observe(s),lake);
  await tap('use');await until('save loaded',s=>s.free && s.scene===lake);
  async function result(scene){
    const confirmed=await page.evaluate(()=>self.confirmed);
    const {first,...info}=await worker.evaluate(()=>trip());
    assert.ok(first>confirmed && info.scene===scene,JSON.stringify({first,confirmed,scene,actual:info.scene}));
    assert.ok(info.cacheBytes<=48*1024*1024 && info.peakCache<=48*1024*1024);
    if(info.reads){
      await fs.writeFile(out+'/'+report.legs.length+'-'+scene+'.json',JSON.stringify(info));
      delete info.reads;
    }
    info.ms=Math.round(first-confirmed);
    console.log(scene,info.ms+' ms',info.ranges+' blocking reads',info.blockingMs+' ms in I/O',info.events||'');
    return info;
  }
  report.save=await result(lake);
  await wait(850);await tap('book');
  await until('guided book',s=>s.ready && s.canClose,true);
  await tap('book');await until('close book',s=>s.free && s.scene===lake);
  const order=process.argv.includes('--short')?[maze,lake,maze,lake]:[maze,coop,barn,stable,barn,coop,maze,lake];
  for(const scene of order){
    await wait(700);await tap('book');
    const start=await until('open book',s=>s.ready && s.enabled);
    const dir=pages.indexOf(scene)-pages.indexOf(start.destination);
    assert.equal(Math.abs(dir),1);
    await tap('stick',105,dir);
    await until('page',s=>s.ready && s.destination===scene);
    await tap('select');
    const prompt=await until('prompt',s=>s.choice);
    await tap('stick',105,-1);
    await until('yes',s=>s.choice && s.choice!==prompt.choice);
    await worker.evaluate(s=>observe(s),scene);
    await tap('use');
    await until('arrival',s=>s.scene===scene && s.free,true);
    await page.locator('#status').waitFor({state:'hidden',timeout:5000});
    report.legs.push(await result(scene));
  }
  report.network={requests,bytes};
  report.meanMs=report.legs.reduce((n,leg)=>n+leg.ms,0)/report.legs.length;
  report.errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  assert.deepEqual(report.errors,[]);
  report.passed=true;
}finally{
  await fs.writeFile(out+'/result.json',JSON.stringify(report,null,2)+'\n');
  if(page && !page.isClosed())await page.close();
  await browser.close();
}
