import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';

const url = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug', '');
const browser = await chromium.launch({
  executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--enable-gpu','--use-angle=gl','--ignore-gpu-blocklist'],
});
const result = {browser:await browser.version(), url:url.href};
try {
  const page = await browser.newPage({viewport:{width:393,height:852},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    const stop = AudioBufferSourceNode.prototype.stop;
    let context, meter;
    const submitted = [], stopped = new WeakSet(), active = new Set();
    AudioBufferSourceNode.prototype.start = function(time = 0, ...args) {
      if (!context) {
        context = this.context;
        meter = context.createAnalyser();
        meter.fftSize = 1024;
      }
      this.connect(meter);
      submitted.push({state:context.state, lead:Math.max(0,time-context.currentTime)});
      active.add(this);
      this.addEventListener('ended', () => active.delete(this), {once:true});
      return start.call(this,time,...args);
    };
    AudioBufferSourceNode.prototype.stop = function(...args) {
      stopped.add(this);
      return stop.apply(this,args);
    };
    window.suspendOutput = () => context.suspend();
    window.outputState = () => {
      const samples = new Float32Array(meter?.fftSize || 0);
      meter?.getFloatTimeDomainData(samples);
      return {
        state:context?.state, buffers:submitted.length,
        whileSuspended:submitted.filter(s=>s.state!=='running').length,
        queued:[...active].filter(s=>!stopped.has(s)).length,
        lastLead:submitted.at(-1)?.lead,
        peak:samples.reduce((n,x)=>Math.max(n,Math.abs(x)),0),
      };
    };
  });
  await page.goto(url.href);
  await page.locator('input[value="nl"]').check({force:true});
  await page.locator('#play').tap();
  await page.locator('#skip').tap();
  await page.waitForFunction(()=>alexDiagnostics.scene==='bkgd' && outputState().peak>.01, undefined,{timeout:90000});
  result.before = await page.evaluate(()=>outputState());
  // Suspend the real audio device while the retail mixer continues. Mobile
  // browsers can interrupt audio on lock, app switches or during a call.
  await page.evaluate(()=>suspendOutput());
  await page.waitForTimeout(3000);
  result.interruption = await page.evaluate(()=>outputState());
  // The display settings toolbar provides a normal trusted tap without
  // changing scenes or asking the native game to restart the menu sound.
  await page.locator('#settings').tap();
  try {
    await page.waitForFunction(n=>outputState().buffers>n && outputState().state==='running' && outputState().peak>.01,
      result.interruption.buffers,{timeout:3000});
  } catch(error) {
    if(error.name!=='TimeoutError')throw error;
  }
  result.returned = await page.evaluate(()=>outputState());
  result.errors = await page.evaluate(()=>alexDiagnostics.errors);
  console.log(JSON.stringify(result));
  assert.equal(result.interruption.whileSuspended,0,'Submitted game audio to a suspended clock');
  assert.equal(result.interruption.queued,0,'Old audio remained queued during the interruption');
  assert.equal(result.returned.state,'running','A tap did not restore the audio output');
  assert.ok(result.returned.buffers>result.interruption.buffers && result.returned.peak>.01,'Menu audio did not resume');
  assert.ok(result.returned.lastLead<.4,'Resumed menu audio started behind the current scene');
  assert.deepEqual(result.errors,[]);
  result.passed = true;
} finally {
  if(process.env.ALEX_CHECK_OUT)await fs.writeFile(process.env.ALEX_CHECK_OUT,JSON.stringify(result,null,2)+'\n');
  await browser.close();
}
