// The game on a web host that refuses requests. A server on 127.0.0.1 serves
// the build with real bytes and answers 429 or 503 past --limit requests in
// --window seconds, or cuts range answers short. Never use a public host.
//   node tools/checks/rate-limit.mjs [--root dist] [--limit 40] [--window 5]
//     [--status 429] [--retry-after 2] [--short 5] [--once retry|leave]
//     [--fails] [--browser chromium] [--out DIR]
// --short N: every Nth pack answer keeps its Content-Range and ends halfway,
//   as when Chromium joins a cached piece with a piece the host refuses.
// --once: after the notebook the host refuses everything. retry presses the
//   button after the last attempt. leave refuses once a saved player exists
//   and goes back to the language choice.
// --fails: expect the game to stop, for a build from before this protection.
// The page's own files before Play are not limited: nothing can wait yet.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {createServer} from 'node:http';
import path from 'node:path';
import {parseArgs} from 'node:util';
import * as playwright from 'playwright';

const {values:opt}=parseArgs({options:{
  root:{type:'string',default:'dist'}, limit:{type:'string',default:'0'}, window:{type:'string',default:'5'},
  status:{type:'string',default:'429'}, 'retry-after':{type:'string'}, short:{type:'string',default:'0'},
  once:{type:'string'}, fails:{type:'boolean'}, browser:{type:'string',default:'chromium'}, out:{type:'string'},
}});
const root=fs.realpathSync(opt.root), limit=+opt.limit, short=+opt.short, status=+opt.status;
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm',
  '.png':'image/png','.webp':'image/webp','.mp4':'video/mp4'};
const count={requests:0,refused:0,packs:0,short:0}, recent=[];
let limited=false, refuseAll=false;
const server=createServer((req,res)=>{
  const name=decodeURIComponent(new URL(req.url,'http://x').pathname);
  const file=path.join(root,name==='/' ? 'index.html' : path.normalize(name));
  if(!file.startsWith(root+path.sep) || !fs.existsSync(file)){res.writeHead(404).end();return;}
  const time=Date.now();
  while(recent[0]<=time-1000*opt.window)recent.shift();
  if(limited)count.requests++;
  if(limited && (refuseAll || (limit && recent.length>=limit))){
    count.refused++;
    res.writeHead(status,{'Content-Type':'text/html','Cache-Control':'no-store',
      ...(opt['retry-after'] ? {'Retry-After':opt['retry-after']} : {})}).end('<h1>Too many requests</h1>');
    return;
  }
  if(limited)recent.push(time);
  const size=fs.statSync(file).size, range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
  const start=range ? +range[1] : 0, end=range?.[2] ? Math.min(+range[2],size-1) : size-1;
  const headers={'Content-Type':types[path.extname(file)]||'application/octet-stream','Accept-Ranges':'bytes',
    'Cache-Control':opt.once==='leave' ? 'no-store' : 'max-age=600',ETag:'"'+size+'"'};
  if(range)headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  if(range && name.includes('/packs/') && short && ++count.packs%short===0){
    count.short++;
    // Without a Content-Length the body ends without a network error.
    res.writeHead(206,headers);
    fs.createReadStream(file,{start,end:start+((end-start+1)>>1)-1}).pipe(res);
    return;
  }
  res.writeHead(range ? 206 : 200,{...headers,'Content-Length':end-start+1});
  fs.createReadStream(file,{start,end}).pipe(res);
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));

const browser=await playwright[opt.browser].launch(opt.browser==='chromium' ?
  {args:['--enable-gpu','--use-angle=gl','--ignore-gpu-blocklist','--autoplay-policy=no-user-gesture-required']} : {});
const report={browser:opt.browser+' '+browser.version(),options:opt,marks:{},count};
const began=Date.now();
const page=await browser.newPage({viewport:{width:800,height:500}});
const crashes=[], dialogs=[];
// Without WebGL 2 in a worker the game runs in a frame of the page. A blocked
// page cannot show its own message and uses the dialogs of the browser.
let inPage=false;
const game=()=>page.workers()[0] ?? page.frames()[1];
page.on('dialog',dialog=>{
  const ask=dialog.type()==='confirm';
  dialogs.push(dialog.message().replace(/\d+ s/,'N s')+(ask ? ' [button]' : ''));
  if(ask){mark('question');refuseAll=false;}
  dialog.accept();
});
page.on('pageerror',error=>{
  // WebKit also reports a refused module here. The page loads it again.
  if(count.refused && error.message==='Importing a module script failed.')return;
  crashes.push(error.message);
});
await page.addInitScript(()=>{
  window.notices=[];
  addEventListener('DOMContentLoaded',()=>new MutationObserver(()=>{
    const box=document.querySelector('#download');
    if(!box || box.hidden)return;
    const text=box.textContent.replace(/\d+(\.\d+)? s/,'N s')+(box.querySelector('button').hidden ? '' : ' [button]');
    if(!notices.includes(text))notices.push(text);
  }).observe(document,{subtree:true,childList:true,characterData:true,attributes:true}));
});
const mark=name=>{report.marks[name]={seconds:(Date.now()-began)/1000,...count};};
const failure=()=>page.evaluate(()=>window.alexDiagnostics?.errors[0]);
async function reach(what,test,arg,timeout=150000){
  // Stop at the first error instead of waiting out the time limit.
  const handle=await page.waitForFunction(([source,arg])=>alexDiagnostics.errors.length ? 'error' : (0,eval)('('+source+')')(arg) && 'ok',
    [test.toString(),arg],{timeout,polling:100});
  const result=await handle.jsonValue();
  if(result!=='ok')throw new Error(what+': '+await failure());
  mark(what);
}
const inScene=name=>alexDiagnostics.traces.at(-1)?.scene.toLowerCase()===name && alexDiagnostics.frames>30;
const press=async key=>{await page.keyboard.down(key);await page.waitForTimeout(200);await page.keyboard.up(key);await page.waitForTimeout(140);};
const saves=()=>page.evaluate(()=>new Promise((resolve,reject)=>{
  const open=indexedDB.open('playmobil_alex/saves/en',1);
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
    const read=open.result.transaction('files').objectStore('files').getAll();
    read.onsuccess=()=>{open.result.close();resolve(read.result.filter(f=>f.data && f.name.includes('\\SaveGame\\')).map(f=>[f.name,[...f.data].join()]));};
  };
}));
const launch=async()=>{
  await page.locator('#play').click();
  await page.locator('#skip').click();
  await reach('menu',inScene,'bkgd');
};
// Start again after leaving. The game sees the saved player, byte for byte.
async function compareSaves(){
  const stored=await saves();
  assert.ok(stored.some(([name])=>/alex#1/i.test(name)),'The player was not saved');
  await launch();
  const seen=await game().evaluate(names=>names.map(name=>[name,[...alex.h.vfs.read(name)].join()]),stored.map(([name])=>name));
  assert.deepEqual(seen,stored);
  report.saves=stored.map(([name])=>name);
}
try {
  await page.goto('http://127.0.0.1:'+server.address().port+'/?debug');
  await page.locator('input[value="en"]').check({force:true});
  limited=true;
  await launch();
  inPage=!page.workers().length;
  report.inPage=inPage;
  await press('Enter');
  await reach('notebook',()=>alexDiagnostics.traces.at(-1)?.editing);
  for(const key of 'alex')await press(key);
  await reach('name',()=>alexDiagnostics.traces.at(-1)?.name==='alex');
  if(opt.once==='retry')refuseAll=true;
  await press('Enter');
  if(opt.once==='retry' && !inPage){
    await page.locator('#download button').waitFor({timeout:90000});
    mark('question');
    refuseAll=false;
    await page.keyboard.press('Enter'); // The button has the focus.
  }
  await reach('intro',inScene,'env_intro');
  await page.locator('#skip').click();
  await reach('lake',inScene,'envir_maison_lac');
  // Every page in the game's cache must hold the bytes of the build.
  const index=JSON.parse(fs.readFileSync(path.join(root,'assets/editions/en.json')));
  const pages=await game().evaluate(async()=>{
    const list=[];
    for(const [at,data] of self.alex.h.vfs.cache){
      const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',data.slice()));
      list.push([at,data.length,Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('')]);
    }
    return list;
  });
  for(const [at,length,hash] of pages){
    const fd=fs.openSync(path.join(root,'assets',index.chunks[Math.floor(at/index.chunkBytes)]));
    const bytes=Buffer.alloc(length);
    fs.readSync(fd,bytes,0,length,at%index.chunkBytes);fs.closeSync(fd);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),hash,'Wrong bytes at '+at);
  }
  report.pages=pages.length;
  assert.ok(pages.length>20);
  await page.locator('#switch').click();
  await page.locator('#chooser').waitFor({timeout:20000});
  await compareSaves();
  if(opt.once==='leave'){
    refuseAll=true;
    await press('Enter');
    await page.locator('#download').waitFor({timeout:20000});
    const from=Date.now();
    await page.locator('#switch').click();
    await page.locator('#chooser').waitFor({timeout:5000});
    report.leftAfter=Date.now()-from;
    refuseAll=false;
    await compareSaves();
  }
  report.notices=[...await page.evaluate(()=>notices),...dialogs];
  assert.deepEqual(crashes,[]);
  if(limit || opt.once)assert.ok(count.refused>0,'The host refused nothing');
  if(short)assert.ok(count.short>0,'No answer was cut short');
  if(limit || opt.once || short)assert.ok(report.notices.length>0,'The player saw no message');
  if(opt.once!=='retry')assert.ok(!report.notices.some(text=>text.includes('[button]')),'The player had to help');
  report.result='pass';
} catch(error) {
  report.result='fail';report.error=error.message;
  report.shown=await page.locator('#status').textContent().catch(()=>null);
  report.notices=await page.evaluate(()=>notices).catch(()=>null);
  if(opt.out){fs.mkdirSync(opt.out,{recursive:true});await page.screenshot({path:path.join(opt.out,'failure.png')}).catch(()=>{});}
} finally {
  await browser.close();
  server.closeAllConnections();server.close();
}
if(opt.fails)report.result=report.result==='fail' && report.shown ? 'reproduced' : 'not reproduced';
if(opt.out){fs.mkdirSync(opt.out,{recursive:true});fs.writeFileSync(path.join(opt.out,'result.json'),JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify(report,null,1));
process.exitCode=['pass','reproduced'].includes(report.result) ? 0 : 1;
