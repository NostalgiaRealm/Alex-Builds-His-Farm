import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';

const url = process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/';
const out = process.env.ALEX_CHECK_OUT || 'evidence/browser/language-audio';
const locales = (process.env.ALEX_LOCALES || 'nl,en,fr').split(',');
const soundFolders = {nl:'dutch', en:'english', fr:'french', de:'german', es:'spanish', 'pt-BR':'brazil'};
await fs.mkdir(out, {recursive:true});
const browser = await chromium.launch({
  executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--enable-gpu','--use-angle=gl','--ozone-platform=x11','--ignore-gpu-blocklist'],
});
const report = {url, browser:await browser.version(), runs:[], errors:[]};
try {
  const page = await browser.newPage({viewport:{width:800,height:500}});
  page.on('pageerror', err => report.errors.push(String(err)));
  await page.addInitScript(() => {
    // Tap only sources the production player actually connects to the speakers.
    // The recorder and meter follow real playback, including silence if starts
    // are scheduled far ahead on a newly created AudioContext.
    const speakers = new WeakSet();
    let run;
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function(target, ...args) {
      const connected = connect.call(this,target,...args);
      if (run && this instanceof AudioBufferSourceNode && target === this.context.destination) {
        const ctx = this.context;
        if (!run.meter) {
          run.ctx = ctx;
          run.meter = ctx.createAnalyser();
          run.meter.fftSize = 1024;
          run.samples = new Float32Array(run.meter.fftSize);
          run.stream = ctx.createMediaStreamDestination();
          run.recorder = new MediaRecorder(run.stream.stream);
          const chunks = [];
          run.recorder.ondataavailable = e => chunks.push(e.data);
          run.recording = new Promise(resolve => {
            run.recorder.onstop = async () => resolve(Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer())));
          });
          run.recorder.start();
          run.timer = setInterval(() => {
            run.meter.getFloatTimeDomainData(run.samples);
            let power = 0;
            for (const sample of run.samples) power += sample * sample;
            if (Math.sqrt(power/run.samples.length) > .003) run.audibleSamples++;
            run.meterSamples++;
          }, 50);
        }
        connect.call(this,run.meter);
        connect.call(this,run.stream);
        speakers.add(this);
      }
      return connected;
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(when = 0, ...args) {
      if (run && speakers.has(this)) {
        const owner = run;
        owner.activeSources++;
        this.addEventListener('ended', () => owner.activeSources--, {once:true});
        const delay = Math.max(0, when-this.context.currentTime);
        if (!run.buffers) run.firstDelaySeconds = delay;
        run.maxDelaySeconds = Math.max(run.maxDelaySeconds,delay);
        run.buffers++;
      }
      return start.call(this,when,...args);
    };
    window.beginMenuAudio = () => {
      run = {buffers:0, activeSources:0, firstDelaySeconds:null, maxDelaySeconds:0, audibleSamples:0, meterSamples:0};
    };
    window.menuAudioStatus = () => ({
      buffers:run.buffers, firstDelaySeconds:run.firstDelaySeconds, maxDelaySeconds:run.maxDelaySeconds,
      audibleSamples:run.audibleSamples, meterSamples:run.meterSamples,
      activeSources:run.activeSources, contextState:run.ctx?.state
    });
    window.endMenuAudio = async () => {
      clearInterval(run.timer);
      run.recorder.stop();
      const bytes = await run.recording;
      run.meter.disconnect();
      run.stream.stream.getTracks().forEach(track => track.stop());
      return bytes;
    };
  });
  await page.goto(new URL('?debug',url).href);
  const pressGameKey = async key => {
    await page.keyboard.down(key);
    await page.waitForTimeout(200);
    await page.keyboard.up(key);
    await page.waitForTimeout(140);
  };
  for (const [index,locale] of locales.entries()) {
    await page.locator('#chooser').waitFor();
    await page.evaluate(() => beginMenuAudio());
    await page.locator('input[value="'+locale+'"]').check({force:true});
    await page.locator('#play').click();
    await page.locator('#skip').click();
    await page.waitForFunction(() => alexDiagnostics.scene==='bkgd' && alexDiagnostics.frames>30 && menuAudioStatus().buffers>0,
      null,{timeout:90000});
    // Let the menu theme play, then trigger two localized, spoken menu choices.
    // Stay on the menu. A long first session exposes a stale playback clock.
    await page.waitForTimeout(index === 0 ? 12000 : 4500);
    for (const key of index===0 ? [] : ['ArrowDown','ArrowUp']) {
      await pressGameKey(key);
      await page.waitForTimeout(1700);
    }
    await page.waitForTimeout(2000);
    const run = await page.evaluate(() => ({
      ...menuAudioStatus(), scene:alexDiagnostics.scene, workerPCMFrames:alexDiagnostics.pcmFrames,
      menuAssets:[...new Set(alexDiagnostics.reads.map(r=>r.path.toLowerCase().replaceAll('\\','/'))
        .filter(path=>path.endsWith('/bnk_22.bnm') || path.endsWith('/almmtt05.apm')))],
      errors:alexDiagnostics.errors,
    }));
    const bytes = await page.evaluate(() => endMenuAudio());
    run.locale = locale;
    run.recording = 'menu-'+index+'-'+locale+'.webm';
    await fs.writeFile(out+'/'+run.recording, Buffer.from(bytes));
    report.runs.push(run);
    console.log(locale, 'first PCM scheduled',run.firstDelaySeconds.toFixed(3),'s ahead,',
      run.audibleSamples+'/'+run.meterSamples,'audible output samples');
    if (index===0 && locale==='nl' && locales.length>1) {
      await pressGameKey('Enter');
      await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.editing);
      for (const key of 'farm') await pressGameKey(key);
      await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.name==='farm');
      await pressGameKey('Enter');
      await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.scene.toLowerCase()==='env_intro');
      await page.locator('#skip').click();
      await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.scene.toLowerCase()==='envir_maison_lac');
    }
    run.switchedFrom = await page.evaluate(()=>alexDiagnostics.scene);
    await page.locator('#switch').click();
    await page.locator('#chooser').waitFor();
    const before = await page.evaluate(() => menuAudioStatus().buffers);
    await page.waitForTimeout(300);
    const chooserAudio = await page.evaluate(() => menuAudioStatus());
    assert.equal(chooserAudio.buffers,before,'Audio continued to be submitted on the chooser');
    assert.ok(chooserAudio.activeSources===0 || chooserAudio.contextState==='closed','Old language still had a live speaker source');
    assert.equal(page.workers().length,0,'Old language still has a worker');
  }
  for (const run of report.runs) {
    assert.equal(run.scene,'bkgd');
    assert.deepEqual(run.errors,[]);
    assert.ok(run.workerPCMFrames>0 && run.buffers>0);
    assert.ok(run.firstDelaySeconds < .25,run.locale+' started '+run.firstDelaySeconds.toFixed(3)+' seconds ahead of its own audio clock');
    assert.ok(run.audibleSamples > 20,run.locale+' produced no sustained sound at the destination');
    assert.ok(run.menuAssets.some(path=>path.endsWith('/bnk_22.bnm')),run.locale+' menu music bank did not load');
    assert.ok(run.menuAssets.some(path=>path.endsWith('/'+soundFolders[run.locale]+'/almmtt05.apm')),
      run.locale+' localized menu greeting did not load');
  }
  assert.deepEqual(report.errors,[]);
  report.passed = true;
} finally {
  await fs.writeFile(out+'/result.json',JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
