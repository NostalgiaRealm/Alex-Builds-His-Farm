import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {startWorkerThrottle} from './worker-throttle.mjs';
const root=path.resolve(import.meta.dirname,'../../..');
fs.mkdirSync(path.join(root,'evidence/performance/worker-throttle'),{recursive:true});
const {chromium}=createRequire(path.join(root,'package.json'))('playwright');
// Standalone Wasm LCG loop; same integer recurrence and result as the JS loop.
const uleb=n=>{const b=[];do{const x=n&127;n>>>=7;b.push(x|(n?128:0));}while(n);return b;};
const sleb=n=>{const b=[];for(;;){let x=n&127;n>>=7;const end=(n===0&&!(x&64))||(n===-1&&(x&64));b.push(x|(end?0:128));if(end)return b;}};
const sec=(id,b)=>[id,...uleb(b.length),...b];
const body=[1,2,127,65,1,33,1,2,64,3,64,32,2,32,0,79,13,1,32,1,65,...sleb(1664525),108,65,...sleb(1013904223),106,33,1,32,2,65,1,106,33,2,12,0,11,11,32,1,11];
const binary=Uint8Array.from([0,97,115,109,1,0,0,0,...sec(1,[1,96,1,127,1,127]),...sec(3,[1,0]),...sec(7,[1,3,114,117,110,0,0]),...sec(10,[1,...uleb(body.length),...body])]);
if(!WebAssembly.validate(binary))throw new Error('Invalid fixture Wasm');
const fixture=Buffer.from(binary).toString('base64');
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true});
let throttle;
async function stopThrottle(){if(!throttle)return null;const p=throttle;throttle=null;return p.stop();}
try {
 const page=await browser.newPage();await page.goto('about:blank');const pending=page.waitForEvent('worker');
 await page.evaluate(wasm=>{globalThis.worker=new Worker(URL.createObjectURL(new Blob([`
 const bytes=Uint8Array.from(atob('${wasm}'),c=>c.charCodeAt(0));const instance=new WebAssembly.Instance(new WebAssembly.Module(bytes));
 function busy(n){let x=1;for(let i=0;i<n;i++)x=(Math.imul(x,1664525)+1013904223)|0;return x;}
 globalThis.run=async(kind,n=50000000)=>{const s=performance.now(),epoch=Date.now();let x;if(kind==='timer')await new Promise(r=>setTimeout(r,n));else if(kind==='wasm')x=instance.exports.run(n);else x=busy(n);return {kind,ms:performance.now()-s,epochDelta:Date.now()-epoch,x};};
 `])),{name:'alex-cpu-calibration'});},fixture);
 const worker=await pending;await worker.evaluate(()=>typeof run);
 const browserCdp=await browser.newBrowserCDPSession(),cdp=await page.context().newCDPSession(page);
 const version=await browserCdp.send('Browser.getVersion');
 const {processInfo}=await browserCdp.send('SystemInfo.getProcessInfo');const candidates=[];
 for(const p of processInfo.filter(p=>p.type==='renderer')){
  for(const tid of fs.readdirSync(`/proc/${p.id}/task`)){
   const comm=fs.readFileSync(`/proc/${p.id}/task/${tid}/comm`,'utf8').trim();
   if(comm==='DedicatedWorker')candidates.push({pid:p.id,tid:Number(tid),comm});
  }
 }
 if(candidates.length!==1)throw new Error(`Expected one owned worker: ${JSON.stringify(candidates)}`);
 const selected=candidates[0],samples=[],calibration=[];
 const median=a=>a.toSorted((a,b)=>a-b)[Math.floor(a.length/2)];
 let controllerRate=Number(process.env.THROTTLE_RATE||8);
 const mainRun=()=>page.evaluate(()=>{const s=performance.now();let x=1;for(let i=0;i<50000000;i++)x=(Math.imul(x,1664525)+1013904223)|0;return {ms:performance.now()-s,x};});
 for(const mode of ['baseline','page8','page8-worker8','baseline-final']){
  console.error('Calibration',mode);
  await cdp.send('Emulation.setCPUThrottlingRate',{rate:mode.startsWith('page8')?8:1});
  if(mode==='page8-worker8'){
   const reference=median(samples.find(x=>x.mode==='page8').worker.filter(x=>x.kind==='wasm').map(x=>x.ms));
   for(let attempt=0;attempt<4;attempt++){
    throttle=await startWorkerThrottle(browser,{rate:controllerRate,runUs:Number(process.env.RUN_US||500),expectedWorkerUrl:'blob:'});
    if(process.env.AUTO_CALIBRATE!=='1')break;
    const warm=[];for(let i=0;i<4;i++)warm.push(await worker.evaluate(()=>run('wasm',50000000)));
    const observed=median(warm.slice(1).map(x=>x.ms))/reference;
    const row={attempt,controllerRate,referenceMs:reference,warm,observed};calibration.push(row);
    if(Math.abs(observed/8-1)<.01)break;
    row.controller=await stopThrottle();controllerRate*=8/observed;
    if(attempt===3)throw new Error('Worker throttle calibration did not converge');
   }
  }
  const result={mode,worker:[],main:[]};
  for(const kind of ['js','wasm','wasm-short','timer','timer16'])for(let i=0;i<5;i++){
   const sample=await worker.evaluate(({kind,n})=>run(kind,n),{kind:kind.startsWith('wasm')?'wasm':kind.startsWith('timer')?'timer':kind,n:kind==='timer'?100:kind==='timer16'?16:kind==='wasm-short'?5000000:50000000});
   result.worker.push({...sample,kind});
  }
  for(let i=0;i<4;i++)result.main.push(await mainRun());
  result.controller=await stopThrottle();samples.push(result);
 }
 const reference=samples.find(x=>x.mode==='page8'),slowed=samples.find(x=>x.mode==='page8-worker8');
 const ratios={};for(const kind of ['js','wasm','wasm-short','timer','timer16'])ratios[kind]=median(slowed.worker.filter(x=>x.kind===kind).map(x=>x.ms))/median(reference.worker.filter(x=>x.kind===kind).map(x=>x.ms));
 const result={version,selected,runMicroseconds:Number(process.env.RUN_US||500),controllerRate,calibration,ratios,samples};
 result.verified=['js','wasm','wasm-short'].every(k=>ratios[k]>=7.6&&ratios[k]<=8.4)&&['timer','timer16'].every(k=>ratios[k]>=.97&&ratios[k]<=1.08);
 const out=path.join(root,'evidence/performance/worker-throttle',process.env.AUTO_CALIBRATE==='1'?`calibration-adaptive-${process.env.RUN_US||500}.json`:`calibration-${process.env.RUN_US||500}-rate${process.env.THROTTLE_RATE||8}.json`);fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
 if(!result.verified)process.exitCode=2;
} finally {await stopThrottle();await browser.close();}
