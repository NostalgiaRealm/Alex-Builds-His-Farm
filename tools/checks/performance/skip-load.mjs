// Record the exact pages used by the retail loader. Run against a local build
// with --write-ranges to refresh the optional hints after changing pack layout.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile,mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';
import {loadRanges} from '../../../source/host/load-ranges.js';

const url=new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
url.search='?debug';
const output=process.env.ALEX_CHECK_OUT || 'work/skip-load';
await mkdir(output,{recursive:true});
const generate=process.argv.includes('--write-ranges');
const report={};
let fingerprint;
const browser=await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--mute-audio','--ignore-gpu-blocklist','--enable-gpu','--use-angle=gl','--ozone-platform=x11']});

async function run(locale){
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:800,height:360},deviceScaleFactor:2});
  const timings=[], errors=[];
  let requests=0,bytes=0;
  page.on('pageerror',err=>errors.push(err.message));
  page.on('response',r=>{
    if(r.status()===206 && r.url().includes('/assets/packs/')){
      requests++;
      bytes+=Number(r.headers()['content-length']);
    }
  });
  // Instrument only the disposable worker in this test. Count pages touched
  // by native file reads, including hits, independently of LRU or HTTP order.
  await page.context().route('**/src/web/worker.js',async route=>{
    const response=await route.fetch();
    const src=await response.text();
    const body=src.replace("let lastFile='';",`
      self.access={menu:new Set(),lake:new Set()};
      let record=access.menu;
      const read=vfs.readRange;
      vfs.readRange=function(path,position,length){
        if(record){
          const file=this.stat(path);
          if(file && file.offset>=0 && !file.data && length && position<file.size){
            const start=file.offset+position, end=start+Math.min(length,file.size-position);
            for(let i=Math.floor(start/131072);i<Math.ceil(end/131072);i++)record.add(i);
          }
        }
        return read.call(this,path,position,length);
      };
      self.recordLake=()=>{record=access.lake;};
      let lastFile='';`)
      .replace("lastScene=f.scene;", "lastScene=f.scene;if(['bkgd','envir_maison_lac'].includes(lastScene))record=null;")
      .replace("case 'skip':", "case 'skip':if(d.token.startsWith('env_intro-'))self.recordLake();");
    await route.fulfill({response,body});
  });
  await page.addInitScript(()=>{
    const WorkerType=Worker;
    self.finishes=[];
    self.Worker=class extends WorkerType{
      constructor(...args){
        super(...args);
        this.addEventListener('message',e=>{
          if(e.data.kind==='skipFinished')finishes.push(performance.now()-self.press);
        });
      }
    };
    addEventListener('pointerdown',e=>{if(e.target.closest('#skip'))self.press=performance.now();},true);
  });
  const control=id=>page.locator('#'+id).tap();
  async function skip(label){
    const start=requests;
    await control('skip');
    await page.waitForFunction(n=>finishes.length>n,timings.length,{timeout:60000});
    timings.push({label,ms:await page.evaluate(()=>finishes.at(-1)),requests:requests-start});
  }
  await page.goto(url.href);
  await page.locator('input[value="'+locale+'"]').check({force:true});
  await control('play');
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.25);
  await skip('logo');
  await page.waitForFunction(()=>alexDiagnostics.traces.some(f=>f.scene==='bkgd' && f.state===9 && f.native?.[4846080]>30));
  await control('use');
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.editing);
  for(const key of 'alex')await page.keyboard.press(key,{delay:120});
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.name==='alex');
  await control('use');
  for(const scene of ['env_intro','envir_maison_lac']){
    await page.waitForFunction(s=>alexDiagnostics.scene===s,scene,{timeout:60000});
    await page.locator('#skip').waitFor();
    await page.waitForTimeout(350);
    await skip(scene);
  }
  const state=await page.workers()[0].evaluate(()=>{
    const {h}=alex;
    return {pages:Object.fromEntries(Object.entries(access).map(([k,v])=>[k,[...v].sort((a,b)=>a-b)])),
      chunks:h.vfs.index.chunks,warm:!!h.vfs.loadRanges,cacheBytes:h.vfs.cacheBytes,speed:h.cutscenes.speed};
  });
  const hash=createHash('sha256').update(state.chunks.join('\n')).digest('hex');
  fingerprint??=hash;
  assert.equal(hash,fingerprint);
  assert.equal(state.speed,1);
  assert.ok(state.cacheBytes<=48*1024*1024);
  if(!generate)assert.ok(state.warm);
  const runs={};
  for(const [scene,pages] of Object.entries(state.pages)){
    assert.ok(pages.length>0 && pages.length<384);
    const list=runs[scene]=[];
    for(const i of pages){
      if(list.length && list.at(-2)+list.at(-1)===i)list[list.length-1]++;
      else list.push(i,1);
    }
    if(!generate)assert.deepEqual(list,loadRanges[locale][scene],locale+' '+scene+' pages');
  }
  errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  assert.deepEqual(errors,[]);
  report[locale]={timings,requests,bytes,cacheBytes:state.cacheBytes,errors};
  console.log(locale,JSON.stringify(report[locale]));
  await page.close();
  return runs;
}

try{
  const lines=['// Reads through the first active motor tick, in [first 128 KiB page, count] pairs.',
    '// Generated by tools/checks/performance/skip-load.mjs. Only valid for this pack layout.'];
  const results={};
  for(const locale of ['de','en','es','fr','nl','pt-BR'])results[locale]=await run(locale);
  if(generate){
    lines.push("export const layoutHash='"+fingerprint+"';","export const loadRanges={");
    for(const [locale,runs] of Object.entries(results)){
      lines.push('  '+JSON.stringify(locale)+':{','    menu:'+JSON.stringify(runs.menu)+',',
        '    lake:'+JSON.stringify(runs.lake)+',','  },');
    }
    lines.push('};','');
    await writeFile(new URL('../../../source/host/load-ranges.js',import.meta.url),lines.join('\n'));
  }
}finally{
  await writeFile(output+'/results.json',JSON.stringify({browser:browser.version(),report},null,2)+'\n');
  await browser.close();
}
