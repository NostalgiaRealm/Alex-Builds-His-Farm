// Exercise the exact publication URL. Observe the messages and audio on its
// normal production path, including a complete release between two locales.
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
const base=process.argv[2]||'http://127.0.0.1:4197/playmobil_alex';
const out=process.argv[3]||'evidence/browser/launch';
await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',args:['--enable-gpu','--use-angle=gl','--ozone-platform=x11','--ignore-gpu-blocklist','--autoplay-policy=no-user-gesture-required']});
const report={requested:base,browser:await browser.version(),errors:[],responses:[],runs:[]};
try {
  const context=await browser.newContext({viewport:{width:960,height:600}}),page=await context.newPage();
  page.on('pageerror',err=>report.errors.push(err.message));
  context.on('response',res=>{const url=new URL(res.url()); const path=url.pathname;
    if(res.status()>=400)report.errors.push(String(res.status())+' '+path);
    if((!path.includes('/packs/')||report.responses.filter(r=>r.path.includes('/packs/')).length<8)&&!report.responses.some(r=>r.path===path&&r.status===res.status()))report.responses.push({path,status:res.status()});});
  await page.addInitScript(()=>{
    const o=window.observed={workers:[],scene:'',frames:0};
    const WorkerType=window.Worker;
    window.Worker=class extends WorkerType {
      constructor(...args){super(...args);const item={url:String(args[0]),closed:false,scenes:[],intervals:0};o.workers.push(item);o.frames=0;o.scene='';
        this.addEventListener('message',({data})=>{if(data.kind==='scene'){o.scene=data.scene;item.scenes.push(data.scene);}if(data.kind==='present'){o.frames=data.frames;item.intervals+=data.intervals.length;}if(data.kind==='closed')item.closed=true;});}
    };
    const create=AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource=function(...args){
      const source=create.apply(this,args);
      if(!o.tap||o.tap.context!==this)o.tap=this.createMediaStreamDestination();
      source.connect(o.tap);return source;
    };
    o.record=()=>{const recorder=new MediaRecorder(o.tap.stream),chunks=[];recorder.ondataavailable=e=>chunks.push(e.data);recorder.start();
      o.stop=()=>new Promise(resolve=>{recorder.onstop=async()=>resolve(Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer())));recorder.stop();});};
  });
  const tap=async(k,ms=200)=>{await page.keyboard.down(k);await page.waitForTimeout(ms);await page.keyboard.up(k);await page.waitForTimeout(140);};
  await page.goto(base);await page.reload();
  report.url=page.url();report.chooser=await page.locator('#options label').allTextContents();
  if(report.chooser.length!==6||await page.evaluate(()=>window.observed.workers.length)||report.responses.some(r=>/\/(game|assets)\/|logo\.mp4/.test(r.path)))throw Error('Chooser did not precede the engine and audio');
  await page.screenshot({path:out+'/chooser.png'});
  for(const [lang,play] of [['fr',true],['nl',false]]){
    await page.locator('input[value="'+lang+'"]').check({force:true});await page.locator('#play').click();
    await page.waitForFunction(()=>document.querySelector('video').currentTime>.2);
    await page.keyboard.press('e');
    await page.waitForFunction(()=>window.observed.scene==='bkgd'&&window.observed.frames>40,null,{timeout:160000});
    await page.waitForTimeout(900);await page.screenshot({path:out+'/menu-'+lang+'.png'});
    if(play){
      await tap('Enter');await page.waitForTimeout(1350);
      for(const char of 'alex')await tap(char);
      await tap('Enter');await page.waitForFunction(()=>window.observed.scene.toLowerCase()==='env_intro',null,{timeout:90000});
      await page.locator('#skip').waitFor({state:'visible',timeout:45000});await page.keyboard.press('e');
      await page.waitForFunction(()=>window.observed.scene.toLowerCase()==='envir_maison_lac',null,{timeout:90000});
      // Let the family's original dialogue and the approach run. A wrong
      // arrow during the Oscar input lesson plays the short blue-key hint.
      const deadline=Date.now()+146000;
      while(Date.now()<deadline){await tap('ArrowUp',740);await page.waitForTimeout(4550);}
      await page.waitForTimeout(6200);await page.evaluate(()=>window.observed.record());
      await tap('Space',230);await page.waitForTimeout(4400);await page.screenshot({path:out+'/oscar-'+lang+'.png'});
      await page.waitForTimeout(17000);
      const bytes=await page.evaluate(()=>window.observed.stop());await fs.writeFile(out+'/oscar-'+lang+'.webm',Buffer.from(bytes));
    }
    await page.locator('#switch').click();await page.locator('#chooser').waitFor({state:'visible',timeout:20000});
    report.runs.push(await page.evaluate(()=>window.observed.workers.at(-1)));
    if(!report.runs.at(-1).closed||page.url()!==report.url)throw Error('Language switch did not close the old worker at the same address');
  }
  if(report.errors.length)throw Error(report.errors.join('\n'));
} finally {await fs.writeFile(out+'/result.json',JSON.stringify(report,null,2)+'\n');await browser.close();}
