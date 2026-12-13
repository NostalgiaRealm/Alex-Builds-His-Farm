import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';

const mode = process.argv[2] || 'lake';
assert.ok(['lake','ending','ending-natural'].includes(mode));
const locale = mode==='lake' ? (process.env.ALEX_LOCALE || 'en') : 'en';
const out = process.env.ALEX_CHECK_OUT || 'evidence/browser/cinematics';
const base = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
if (!base.pathname.endsWith('/')) base.pathname+='/';
base.searchParams.set('debug','');
await fs.mkdir(out, {recursive:true});
const browser = await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--autoplay-policy=no-user-gesture-required','--ignore-gpu-blocklist','--enable-gpu','--use-angle=gl','--ozone-platform=x11']});
const report = {mode, locale, browser:await browser.version(), fixture:null, samples:[], errors:[]};
try {
  const page = await browser.newPage({viewport:{width:800,height:600}});
  page.on('pageerror', e => report.errors.push(String(e)));
  const tap = async (key, ms=220) => {
    await page.keyboard.down(key);
    await page.waitForTimeout(ms);
    await page.keyboard.up(key);
    await page.waitForTimeout(140);
  };
  await page.goto(base.href);
  report.priorDatabases=await page.evaluate(async ()=>(await indexedDB.databases()).map(db=>db.name));
  assert.deepEqual(report.priorDatabases,[]);
  if (mode.startsWith('ending')) {
    const data = await fs.readFile('working-media/discs/en-fr-de/gamedata/gamedsc.bin');
    const original = Buffer.from('\x0aEnv_intro\0','latin1');
    const pos = data.indexOf(original);
    assert.ok(pos >= 0);
    const changed = Buffer.concat([data.subarray(0,pos), Buffer.from('\x0bConclusion\0','latin1'), data.subarray(pos+original.length)]);
    report.fixture = 'First-map field in the ephemeral English installed gamedsc.bin changed from Env_intro to Conclusion';
    await page.evaluate(async bytes => {
      const {createVFS} = await import('./src/host/vfs.js');
      const vfs = await createVFS('en');
      if (!vfs.write('gamedata/gamedsc.bin', Uint8Array.from(bytes))) throw Error('Installing ending checkpoint failed');
      await vfs.close();
    }, Array.from(changed));
  }
  await page.locator('input[value="'+locale+'"]').check({force:true});
  await page.locator('#play').click();
  await page.locator('#skip').waitFor({state:'visible'});
  report.logoSecondsBeforeSkip=await page.locator('video').evaluate(video=>video.currentTime);
  await page.keyboard.press('e');
  await page.locator('video').waitFor({state:'hidden',timeout:1000});
  await page.waitForFunction(()=>alexDiagnostics.traces.some(f=>f.scene==='bkgd' && f.state===9 && f.native[4846080]>30),{},{timeout:120000});
  const worker = page.workers()[0];
  const sample = async () => {
    const item = await worker.evaluate(() => {
      const {m,h}=alex, word=p=>m.u32[p>>>2], table=word(0x7f8560+17*4), ai=table && word(table+16);
      const scene=m.cstr(0x71c341).toLowerCase(), motor=m.u8[0x71c340];
      const result={wallMs:Math.round(performance.now()),frame:h.frameNumber,scene,motor,speed:h.cutscenes.speed};
      if (motor===9 && scene==='envir_maison_lac') {
        result.behavior=word(ai+0x17da0+8)-ai;
        result.resumePC=word(ai+0x17da0+4)-ai;
      }
      if (scene==='conclusion') {
        result.endingPC=word(ai+0x314+4)-ai;
        result.soundBehavior=word(ai+0x1c74+8)-ai;
      }
      return result;
    });
    report.samples.push(item);
    return item;
  };
  const wait = async (predicate, budget=90000) => {
    const until=Date.now()+budget;
    do {
      const state=await sample();
      if (predicate(state)) return state;
      const errors=await page.evaluate(()=>alexDiagnostics.errors);
      if (errors.length) throw Error(errors.join('\n'));
      await page.waitForTimeout(120);
    } while (Date.now()<until);
    throw Error('Timed out waiting for original game state');
  };
  await tap('Enter',320);
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.editing);
  // The physical E key is both a notebook character and a cinematic shortcut.
  for (const key of 'alex') await tap(key);
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.name==='alex');
  report.playerName=await page.evaluate(()=>alexDiagnostics.traces.at(-1).name);
  await tap('Enter',310);
  if (mode==='lake') {
    await wait(s=>s.scene==='env_intro' && s.motor===9);
    await page.locator('#skip').waitFor({state:'visible'});
    await page.evaluate(()=>{
      window.introSkipRequests=[];
      const post=Worker.prototype.postMessage;
      Worker.prototype.postMessage=function(message,...args){
        if(message.kind==='skip')window.introSkipRequests.push(message.token);
        return post.call(this,message,...args);
      };
    });
    await page.keyboard.down('Control');
    try {
      await page.locator('#skip').click();
      report.introSkipRequests=await page.evaluate(()=>introSkipRequests.slice());
      assert.equal(report.introSkipRequests.length,1,'Clicking Skip after typing alex must send one request');
      assert.match(report.introSkipRequests[0],/^env_intro-/);
      await wait(s=>s.scene==='envir_maison_lac' && s.motor===9,20000);
      report.introSkippedWithControl=true;
    } finally { await page.keyboard.up('Control'); }
    await page.locator('#skip').waitFor({state:'visible'});
    // Measure output while the original world actor advances to its first
    // player-input instruction. Observe the actual worker boundaries so even
    // a skip that finishes between two Playwright polls is included.
    await worker.evaluate(() => {
      const {h,m}=alex, word=p=>m.u32[p>>>2], base=word(word(0x7f8560+17*4)+16);
      const waitingForOscar=()=>word(base+0x17da0+4)===base+0x13f28 &&
        word(base+0x17da0+8)===base+0x5630 && Boolean(m.u8[base+0x17da0+0x21]);
      const record=self.lakeSkip={requests:0,intermediateFrames:0,intermediateAudioBuffers:0,
        hiddenTicks:0,hiddenDraws:0};
      const request=h.cutscenes.request, present=h.onPresent, audio=h.audio, frame=h.frameBoundary;
      // DrawPrimitive reaches this entry even when the WebGL renderer is
      // muted. Count the native submissions, not just visible presents.
      const draw=h.graphics.draw;
      h.graphics.draw=function(...args) {
        if(h.cutscenes.steppingStory)record.hiddenDraws++;
        return draw.apply(this,args);
      };
      const observing=()=>record.started!==undefined && record.ended===undefined && !waitingForOscar();
      h.cutscenes.request=function(token) {
        record.requests++;
        record.started=performance.now();
        record.accepted=request.call(this,token);
        return record.accepted;
      };
      h.onPresent=function(...args) {
        if(observing())record.intermediateFrames++;
        return present.apply(this,args);
      };
      h.audio=function(...args) {
        if(observing())record.intermediateAudioBuffers++;
        return audio.apply(this,args);
      };
      h.frameBoundary=function(...args) {
        if(h.cutscenes.steppingStory)record.hiddenTicks++;
        const result=frame.apply(this,args);
        if(record.started!==undefined && record.ended===undefined && waitingForOscar()) {
          h.graphics.draw=draw;
          record.ended=performance.now();
        }
        return result;
      };
    });
    await page.locator('#skip').click();
    const ready = await wait(s=>s.scene==='envir_maison_lac' && s.resumePC===0x13f28 && s.speed===1);
    report.firstViewSkip = await worker.evaluate(()=>({...lakeSkip,
      elapsedMs:Math.round(lakeSkip.ended-lakeSkip.started),
      heldScans:[...alex.h.keys].flatMap((key,i)=>key?[i]:[])}));
    assert.equal(report.firstViewSkip.requests,1);
    assert.equal(report.firstViewSkip.accepted,true);
    assert.equal(report.firstViewSkip.intermediateFrames,0,'Skipped pictures reached the display');
    assert.equal(report.firstViewSkip.intermediateAudioBuffers,0,'Skipped audio reached the speakers');
    assert.ok(report.firstViewSkip.hiddenDraws<report.firstViewSkip.hiddenTicks,
      'Invisible world geometry was still submitted during the lake skip');
    assert.ok(report.firstViewSkip.elapsedMs < 1500,'First-view story skip took '+report.firstViewSkip.elapsedMs+' ms');
    assert.deepEqual(report.firstViewSkip.heldScans,[]);
    assert.equal(ready.behavior,0x5630);
    assert.equal(await page.locator('#skip').isVisible(), false);
    await page.screenshot({path:out+'/lake-awaiting-oscar.png'});
    await page.waitForTimeout(500);
    assert.equal((await sample()).resumePC,0x13f28);
    await page.evaluate(()=>alexRecording.start());
    await tap('Space',240);
    await wait(s=>s.resumePC>0x13f28 && s.resumePC<0x143b8 && s.behavior===0x5630);
    await page.waitForFunction(()=>alexDiagnostics.reads.some(r=>r.path.toLowerCase().includes('alxxxx07')));
    await wait(s=>s.resumePC===0x141a8 && s.behavior===0x5630);
    await page.screenshot({path:out+'/lake-after-space.png'});
    // Include both halves of Oscar's localized line for waveform comparison.
    await page.waitForTimeout(17000);
    const audio = await page.evaluate(()=>alexRecording.stop());
    await fs.writeFile(out+'/lake-after-space.webm', Buffer.from(audio));
  } else {
    await wait(s=>s.scene==='conclusion' && s.motor===9);
    await page.locator('#skip').waitFor({state:'visible'});
    if (mode==='ending') {
      await wait(s=>s.endingPC>=0x270 && s.soundBehavior===0x1a14);
      await page.screenshot({path:out+'/ending-before-skip.png'});
      await page.keyboard.press('e');
    }
    await wait(s=>s.motor===0x17,120000);
    await page.screenshot({path:out+'/'+mode+'-credits.png'});
    await page.locator('#skip').waitFor({state:'visible'});
    await page.keyboard.press('e');
    await wait(s=>s.scene==='bkgd' && s.motor===9);
  }
  report.reads=await page.evaluate(()=>alexDiagnostics.reads.filter(r=>r.path.toLowerCase().endsWith('.mpu')));
  report.errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  assert.deepEqual(report.errors,[]);
  report.passed=true;
} finally {
  await fs.writeFile(out+'/'+mode+'.json', JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
