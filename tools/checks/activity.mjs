import fs from 'node:fs/promises';
import {chromium} from 'playwright';
const lang=process.argv[2]||'en',out=process.env.ALEX_CHECK_OUT||'evidence/browser/'+lang;
const base=process.env.ALEX_URL||'http://127.0.0.1:4197/playmobil_alex/';
const options={executablePath:process.env.CHROME||'/usr/bin/google-chrome',args:['--autoplay-policy=no-user-gesture-required','--ignore-gpu-blocklist','--enable-gpu','--use-angle=gl','--ozone-platform=x11']};
await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch(options);
try{
  const c=await browser.newContext({viewport:{width:800,height:600}});
  const wasmFiles=[];
  c.on('response',r=>{if(r.url().endsWith('.wasm'))wasmFiles.push(r.url());});
  const page=await c.newPage(),error=[],log=[];
  page.on('pageerror',e=>error.push(String(e)));
  page.on('console',m=>{if(m.type()!=='warning'){log.push(m.text());if(m.type()==='error')console.error(m.text());}});
  const tap=async(k,ms=200)=>{await page.keyboard.down(k);await page.waitForTimeout(ms);await page.keyboard.up(k);await page.waitForTimeout(140);};
  async function ready(fn,timeout=90000){
    const limit=Date.now()+timeout;
    do{
      const data=await page.evaluate(()=>({scene:window.alexDiagnostics.scene,frames:window.alexDiagnostics.frames,errors:window.alexDiagnostics.errors,pcmFrames:window.alexDiagnostics.pcmFrames,tr:window.alexDiagnostics.traces.slice(-1)[0]}));
      if(data.errors.length)throw Error(data.errors[0]);
      if(fn(data))return data;
      await page.waitForTimeout(200);
    }while(Date.now()<limit);
    throw Error('Timed out waiting for native progress');
  }
  await page.goto(base+(process.env.ALEX_ASYNCIFY==='1'?'?debug&asyncify':'?debug'));
  await page.locator('input[value="'+lang+'"]').check({force:true});await page.locator('#play').click();
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.25);
  await page.keyboard.press('e');
  try{
    await ready(d=>d.scene==='bkgd'&&d.frames>15);
    await ready(d=>d.tr?.state===9 && d.tr?.native?.[4846080]>30);await page.waitForTimeout(400);await page.screenshot({path:out+'/menu.png'});
    console.log('menu',lang);
    if(process.env.ALEX_MENU_ONLY==='1')process.exitCode=0;
    else{
      await tap('Enter',320);await ready(d=>d.tr?.state===20);await page.waitForTimeout(1200);await page.screenshot({path:out+'/new.png'});
      await ready(d=>d.tr?.editing===true);
      for(const k of 'alex')await tap(k,220);await ready(d=>d.tr?.name==='alex');await tap('Enter',310);
      await ready(d=>d.scene?.toLowerCase()==='env_intro');
      await page.waitForTimeout(1500);await page.screenshot({path:out+'/intro.png'});
      if(process.env.ALEX_SKIP==='1'){await page.locator('#skip').waitFor({state:'visible',timeout:60000});await page.keyboard.press('e');}
      await ready(d=>d.scene?.toLowerCase()==='envir_maison_lac',180000);
      await ready(d=>d.tr?.scene?.toLowerCase()==='envir_maison_lac' && d.tr?.state===9);
      if(process.env.ALEX_TRANSITION==='1'){
        const transition=await page.workers().at(-1).evaluate(()=>{
          const {m,h}=self.alex;
          const u=p=>m.u32[p>>>2],base=u(u(0x7f8560+17*4)+16);
          const behavior=offset=>(u(base+offset+8)-base).toString(16);
          return {scene:h.lastFrame.scene,motor:h.lastFrame.state,actorPosition:h.lastFrame.position,
            worldController:behavior(0x17da0),worldActor:behavior(0x32b04),
            escapeGate:u(0x5b9394),saveGate:u(0x5b65d4),heldKeys:[...h.keys].flatMap((key,i)=>key?[i]:[]),
            saveFiles:[...h.vfs.files.values()].filter(f=>f.data&&f.name.toLowerCase().includes('savegame')).map(f=>[f.name.split('\\').at(-1),f.size]),
            runningModules:m.meta.runtime_sets[h.locale],selected:h.locale};
        });
        await fs.writeFile(out+'/transition.json',JSON.stringify(transition,null,2)+'\n');
      }
      await page.screenshot({path:out+'/lake.png'});console.log('lake',lang);
      if(process.env.ALEX_ASYNCIFY==='1'&&!wasmFiles.some(u=>u.endsWith('/alex.asyncify.wasm')))throw Error('Continuation Wasm image was not loaded');
      if(process.env.ALEX_VOICE==='1'){
        const sleep=ms=>page.waitForTimeout(ms);
        const evidence=[];
        const event=async(action)=>evidence.push(await page.evaluate(action=>({action,time:performance.now(),frame:window.alexDiagnostics.traces.at(-1),pcm:window.alexDiagnostics.pcmFrames}),action));
        await event('arrive');
        // Alex first approaches his father for a conversation. The localized
        // Oscar selection reminder is streamed after the authored tutorial
        // prompt. Other lines are resident and are read during level loading.
        const reminder=()=>page.evaluate(()=>window.alexDiagnostics.reads.some(r=>r.scene.toLowerCase()==='envir_maison_lac' && /alxxxx0[56]\.mpu$/i.test(r.path)));
        const limit=Date.now()+320000;
        while(!await reminder() && Date.now()<limit){
          await tap('ArrowUp',1050);
          await sleep(3500);
        }
        if(!await reminder())throw Error('Missing native Oscar tutorial reminder');
        await event('forward');
        await sleep(7200);
        await page.evaluate(()=>window.alexRecording.start());
        await event('before Oscar selection');
        await tap('Space',280);
        await sleep(4400);
        await event('after Oscar selection');
        await page.screenshot({path:out+'/dog-on-board.png'});
        await sleep(17300);
        const bytes=await page.evaluate(()=>window.alexRecording.stop());
        await fs.writeFile(out+'/dog-on-board.webm',Buffer.from(bytes));
        await fs.writeFile(out+'/actions.json',JSON.stringify(evidence,null,2)+'\n');
      }
    }
  }finally{
    await page.screenshot({path:out+'/last.png'});
    const d=await page.evaluate(()=>window.alexDiagnostics);await fs.writeFile(out+'/run.json',JSON.stringify({browser:await browser.version(),wasmFiles,errors:error,log,diagnostics:d},null,2));
    console.log('Last scene',d.scene,'frames',d.frames,'files',d.requests.length,'PCM frames',d.pcmFrames);
  }
}finally{await browser.close();}
