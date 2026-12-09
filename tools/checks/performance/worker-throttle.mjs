// Test-only worker CPU throttle. The caller owns the Playwright browser instance.
import fs from 'node:fs';
import path from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
const directory=import.meta.dirname;
export async function locateOwnedWorker(browser,{expectedWorkerUrl}={}) {
 const cdp=await browser.newBrowserCDPSession();
 try {
  const {processInfo}=await cdp.send('SystemInfo.getProcessInfo');
  const {targetInfos}=await cdp.send('Target.getTargets');
  const workers=targetInfos.filter(t=>t.type==='worker');
  if(workers.length!==1)throw new Error(`Refusing ambiguous browser worker targets:${workers.length}`);
  if(expectedWorkerUrl&&!workers[0].url.includes(expectedWorkerUrl))throw new Error(`Unexpected worker:${workers[0].url}`);
  const candidates=[];
  for(const p of processInfo.filter(p=>p.type==='renderer')) {
   for(const name of fs.readdirSync(`/proc/${p.id}/task`)) {
    const tid=Number(name),base=`/proc/${p.id}/task/${tid}`;
    if(fs.readFileSync(`${base}/comm`,'utf8').trim()==='DedicatedWorker')candidates.push({pid:p.id,tid,status:fs.readFileSync(`${base}/status`,'utf8')});
   }
  }
  if(candidates.length!==1)throw new Error(`Refusing ambiguous owned OS worker threads:${candidates.length}`);
  const selected=candidates[0];
  if(!/^TracerPid:\s+0$/m.test(selected.status))throw new Error('Worker already has a native tracer');
  return {browser:processInfo.find(p=>p.type==='browser'),target:workers[0],selected,version:await cdp.send('Browser.getVersion')};
 } finally {await cdp.detach();}
}
export function buildThreadThrottle() {
 const source=path.join(directory,'thread-throttle.c'),out=path.join(directory,'out');fs.mkdirSync(out,{recursive:true});
 const binary=path.join(out,'thread-throttle');
 if(!fs.existsSync(binary)||fs.statSync(binary).mtimeMs<fs.statSync(source).mtimeMs)execFileSync('gcc',['-O2','-Wall','-Wextra','-o',binary,source]);
 return binary;
}
export async function startWorkerThrottle(browser,{rate,runUs=500,expectedWorkerUrl}={}) {
 if(!(rate>1&&rate<=64))throw new Error('An explicitly calibrated controller rate is required');
 const ownership=await locateOwnedWorker(browser,{expectedWorkerUrl});const {pid,tid}=ownership.selected;
 const child=spawn(buildThreadThrottle(),[String(pid),String(tid),String(rate),String(runUs)],{stdio:['ignore','pipe','pipe']});
 const logs=[];let exited=false,exitCode=null;
 const ended=new Promise(resolve=>child.once('exit',(code,signal)=>{exited=true;exitCode=code;logs.push({exit:code,signal});resolve();}));
 child.stderr.on('data',b=>logs.push({stderr:b.toString()}));
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{child.kill('SIGTERM');reject(new Error('Worker throttle startup timeout'));},3000);
  child.stdout.once('data',b=>{logs.push({stdout:b.toString()});clearTimeout(timer);try{if(!JSON.parse(b.toString().split('\n')[0]).ready)throw new Error('Controller not ready');resolve();}catch(e){reject(e);}});
  child.once('error',e=>{clearTimeout(timer);reject(e);});
  child.once('exit',code=>{clearTimeout(timer);reject(new Error(`Worker throttle exited before ready:${code}`));});
 });
 child.stdout.on('data',b=>logs.push({stdout:b.toString()}));
 return {ownership,rate,runUs,logs,
  get alive(){return !exited;},
  async stop(){
   if(!exited){child.kill('SIGTERM');const timer=setTimeout(()=>{if(!exited)child.kill('SIGKILL');},2000);await ended;clearTimeout(timer);}
   let detached=true;try{detached=/^TracerPid:\s+0$/m.test(fs.readFileSync(`/proc/${pid}/task/${tid}/status`,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
   const result={ownership,rate,runUs,logs,exitCode,detached};
   if(exitCode!==0||!detached)throw Object.assign(new Error('Worker throttle did not close cleanly'),{result});
   return result;
  }
 };
}
