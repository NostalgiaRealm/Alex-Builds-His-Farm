// Exercise the real logo, game worker and two scene skips on a touch viewport.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const url=new URL('?debug',process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
const browser=await chromium.launch({
  executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--mute-audio','--ignore-gpu-blocklist','--enable-gpu','--use-angle=gl','--ozone-platform=x11'],
});
try{
  const page=await browser.newPage({viewport:{width:800,height:360},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    window.sessions=[];
    window.Worker=class extends Worker{
      constructor(...args){
        super(...args);
        window.sessions.push(this.record={ready:false,warm:[],open:[],terminated:false,started:0,finished:0});
        this.addEventListener('message',({data})=>{
          if(data.kind==='ready')this.record.ready=true;
          if(data.kind==='skipStarted')this.record.started++;
          if(data.kind==='skipFinished')this.record.finished++;
        });
      }
      postMessage(data,...args){
        if(data.kind==='warm'||data.kind==='open')this.record[data.kind].push(data.locale);
        super.postMessage(data,...args);
      }
      terminate(){this.record.terminated=true;super.terminate();}
    };
  });
  const play=async lang=>{
    await page.locator('input[value="'+lang+'"]').check({force:true});
    await page.locator('#play').tap();
    await page.locator('#skip').waitFor();
  };
  await page.goto(url.href);
  assert.deepEqual(await page.evaluate(()=>sessions),[]);
  // Cancel a prepared edition without ever starting the guest or mixer.
  await play('nl');
  await page.waitForFunction(()=>sessions[0]?.ready);
  assert.deepEqual(await page.evaluate(()=>[sessions[0].warm,sessions[0].open,alexDiagnostics.pcmFrames]),[['nl'],[],0]);
  await page.locator('#switch').tap();
  await page.locator('#chooser').waitFor();
  assert.ok(await page.evaluate(()=>sessions[0].terminated));

  // Hold metadata to make the loading state observable even on fast machines.
  let resume;
  const gate=new Promise(resolve=>{resume=resolve;});
  await page.context().route('**/game/alex.meta.json',async route=>{
    await gate;
    await route.continue();
  });
  const metadata=page.waitForRequest('**/game/alex.meta.json');
  await play('de');
  await metadata;
  assert.ok(await page.locator('#logo').isVisible());
  assert.equal(await page.locator('#status').isVisible(),false);
  await page.locator('#skip').tap();
  const status=page.locator('#status');
  await status.waitFor({state:'visible',timeout:3000});
  assert.equal(await status.textContent(),'Laden…');
  assert.deepEqual(await status.evaluate(el=>[el.getAttribute('role'),getComputedStyle(el).pointerEvents,
    getComputedStyle(el,'::before').animationName,document.activeElement?.tagName]),['status','none','loading-turn','CANVAS']);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await status.evaluate(el=>getComputedStyle(el,'::before').animationName),'none');
  resume();
  await page.waitForFunction(()=>alexDiagnostics.traces.some(f=>f.scene==='bkgd' && f.state===9 &&
    f.native?.[4846080]>30),null,{timeout:90000});
  assert.deepEqual(await page.evaluate(()=>[sessions.length,sessions[1].warm,sessions[1].open,sessions[1].finished]),[2,['de'],['de'],1]);
  assert.ok(await status.isHidden());

  await page.locator('#use').tap();
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.editing);
  for(const key of 'alex')await page.keyboard.press(key,{delay:130});
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.name==='alex');
  await page.locator('#use').tap();
  for(const [index,scene] of ['env_intro','envir_maison_lac'].entries()){
    await page.waitForFunction(scene=>alexDiagnostics.scene===scene,scene,{timeout:90000});
    await page.locator('#skip').tap();
    await page.waitForFunction(n=>sessions[1].finished===n+2,index,{timeout:45000});
    assert.equal(await page.evaluate(()=>sessions[1].started),index+1);
    assert.ok(await status.isHidden());
  }
  await page.waitForTimeout(300);
  assert.ok(await status.isHidden(),'Late loading timer flashed over the next scene');
  errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  // A transient failure during the logo can recover at the real launch.
  await page.locator('#switch').tap();
  await page.locator('#chooser').waitFor();
  await page.route('**/src/web/worker.js',route=>route.abort(),{times:1});
  await play('en');
  await page.waitForFunction(()=>sessions[2]?.terminated);
  assert.ok(await status.isHidden());
  await page.locator('#skip').tap();
  await page.waitForFunction(()=>sessions[3]?.finished===1,null,{timeout:90000});
  assert.deepEqual(await page.evaluate(()=>[sessions[2].open,sessions[3].open]),[[],['en']]);
  errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  assert.deepEqual(errors,[]);
  console.log('Warm cancellation, reuse, retry, localized loading, reduced motion and first-frame cleanup passed.');
}finally{await browser.close();}
