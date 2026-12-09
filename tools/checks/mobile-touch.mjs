import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { expectTouchContext } from './touch-context.mjs';

const url = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug', '');
const out = process.env.ALEX_CHECK_OUT || 'evidence/browser/mobile-touch';
await fs.mkdir(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist',
    '--enable-gpu', '--use-angle=gl', '--ozone-platform=x11'],
});
try {
  const page = await browser.newPage({
    hasTouch: true, isMobile: true, deviceScaleFactor: 2, viewport: { width: 800, height: 360 },
  });
  const session = await page.context().newCDPSession(page);
  const report = { browser: await browser.version(), contexts: {}, errors: [] };
  async function context(name, expected) {
    report.contexts[name] = await expectTouchContext(page, name, expected);
  }
  page.on('pageerror', err => report.errors.push(String(err)));

  async function point(selector, id = 1) {
    const box = await page.locator(selector).boundingBox();
    assert.ok(box, 'Missing touch target ' + selector);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, id };
  }
  const touch = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  await page.addInitScript(() => {
    const device = {axes:[0,0,0,0], buttons:Array.from({length:16}, () => ({pressed:false})), mapping:'standard'};
    let connected = false;
    Object.defineProperty(navigator,'getGamepads',{value:() => [connected ? device : null]});
    window.connectStickTestPad = enabled => {
      connected = enabled;
      device.axes = [-0.6,0.2,0.35,0];
      device.buttons[14].pressed = enabled;
    };
  });
  await page.goto(url.href);
  const save = JSON.parse(await fs.readFile(new URL('../../evidence/performance/lake-save.en.json',import.meta.url)));
  await page.evaluate(async rows => {
    const {createVFS} = await import(new URL('src/host/vfs.js',document.baseURI));
    const vfs = await createVFS('en',{baseURL:new URL('assets/',document.baseURI).href});
    for (const [file,bytes] of rows) {
      const parts = file.split('\\');
      for (let i=2;i<parts.length;i++) {
        const dir=parts.slice(0,i).join('\\');
        if (!vfs.stat(dir) && !vfs.mkdir(dir)) throw Error('Cannot restore '+dir);
      }
      if (!vfs.write(file,new Uint8Array(bytes))) throw Error('Cannot restore '+file);
    }
    await vfs.close();
  },save);
  await page.locator('input[value="en"]').check({ force: true });
  await page.locator('#play').tap();
  await page.locator('#skip').waitFor();
  const firstFinger = { x: 220, y: 120, id: 1 };
  await touch('touchStart', firstFinger);
  await touch('touchStart', firstFinger, await point('#skip', 2));
  report.secondFingerSkip = await page.locator('video').isHidden();
  await touch('touchEnd');
  if (!report.secondFingerSkip) await page.locator('#skip').tap();

  await page.waitForFunction(() => alexDiagnostics.traces.some(f =>
    f.scene === 'bkgd' && f.state === 9 && f.native?.[4846080] > 30), undefined, { timeout: 90000 });
  const worker = page.workers()[0];
  await worker.evaluate(() => {
    const { m, h } = alex;
    self.previousInterval = h.frameInterval;
    // Run the same retail loop with a long interval to ensure a complete,
    // realistic finger tap can fit between two native keyboard snapshots.
    h.frameInterval = 100;
    self.keyboardPolls = [];
    const id = m.thunkNames.indexOf('IDirectInputDeviceA::GetDeviceState');
    const original = m.thunks[id];
    m.thunks[id] = function (esp, ...args) {
      const result = original(esp, ...args);
      const kind = m.objects.get(m.u32[(esp+4)>>>2])?.kind;
      if (kind==='joystick') {
        const p=m.u32[(esp+12)>>>2];
        self.guestAxes=[m.view.getInt32(p,true),m.view.getInt32(p+4,true)];
      }
      if (kind === 'keyboard') {
        const p = m.u32[(esp + 12) >>> 2];
        keyboardPolls.push({ time: performance.now(), shift: m.u8[p + 42], enter: m.u8[p + 28] });
      }
      return result;
    };
  });

  async function waitForPolls(count) {
    await worker.evaluate(async count => {
      const first = keyboardPolls.length, until = performance.now() + 4000;
      while (keyboardPolls.length - first < count) {
        if (performance.now() > until) throw Error('Native keyboard polling stalled');
        await new Promise(resolve => setTimeout(resolve, 3));
      }
    }, count);
  }

  await context('title', ['stick','use']);
  const use = await point('#use');
  await waitForPolls(1);
  await touch('touchStart', use);
  await page.waitForTimeout(24);
  await touch('touchEnd');
  await waitForPolls(2);
  report.useSampled = await worker.evaluate(() => keyboardPolls.some(sample => sample.enter));
  await worker.evaluate(() => { alex.h.frameInterval = previousInterval; });
  await page.waitForFunction(() => alexDiagnostics.traces.at(-1)?.state===20, undefined, {timeout:9000});
  report.notebookOpened = true;
  await context('browseSavedSlots', ['stick','use','escape']);

  // Match RedCat's stationary base and radial knob. Geometry is measured
  // from the visible controls so this also exercises browser pointer capture.
  const geometry = () => page.locator('#stick').evaluate(el => {
    const base=el.getBoundingClientRect(), knob=el.querySelector('.stick-knob').getBoundingClientRect();
    const cx=base.x+base.width/2, cy=base.y+base.height/2;
    return {cx,cy,radius:base.width/2,dx:knob.x+knob.width/2-cx,dy:knob.y+knob.height/2-cy};
  });
  const stickPoint = async (x,y) => {
    const {cx,cy,radius} = await geometry();
    return {x:cx+x*radius,y:cy+y*radius,id:1};
  };
  const settlePointers = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  async function sample() {
    await settlePointers();
    const native=await worker.evaluate(() => {
      const pad=alex.h.gamepad;
      return {axes:[pad?.axes?.[0]||0,pad?.axes?.[1]||0],rightAxis:pad?.axes?.[2]||0,
        padButton:!!pad?.buttons?.[14], shift:alex.h.keys[42], keys:[200,205,208,203].map(scan=>alex.h.keys[scan]),
        position:alex.h.lastFrame?.position,guestAxes:self.guestAxes, frame:alex.h.frameNumber};
    });
    const {dx,dy,radius}=await geometry();
    return {...native,knob:[dx/radius,dy/radius]};
  }
  const closeTo=(actual,expected,epsilon=0.035)=>Math.abs(actual-expected)<=epsilon;
  function verifyVector(actual,expected,label) {
    assert.ok(actual.every((n,i)=>closeTo(n,expected[i])),label+': '+JSON.stringify(actual)+' versus '+JSON.stringify(expected));
  }
  async function contact(type,x,y) {
    await touch(type,await stickPoint(x,y));
    return sample();
  }
  // Select the existing notebook slot using the stick and load it with Use.
  await page.waitForTimeout(700);
  await worker.evaluate(()=>{alex.h.frameInterval=120;});
  const down=await stickPoint(0,0.9);
  await waitForPolls(2);
  // A down flick that ends before the next poll must still change slots.
  await touch('touchStart',down);
  await touch('touchEnd');
  await waitForPolls(2);
  await worker.evaluate(()=>{alex.h.frameInterval=previousInterval;});
  await page.waitForTimeout(160);
  await page.locator('#use').tap();
  await page.waitForFunction(() => alexDiagnostics.traces.at(-1)?.scene==='envir_maison_lac' &&
    alexDiagnostics.traces.at(-1)?.state===9, undefined, {timeout:30000});
  await page.locator('#stick').waitFor();
  // The saved camera fades in before the original locomotion rule enables input.
  await worker.evaluate(async () => {
    const {m}=alex, word=p=>m.u32[p>>>2], until=performance.now()+8000;
    while(performance.now()<until) {
      const fixed=word(word(0x7f8560+17*4));
      const rule=word(fixed+0x99d4+8)-fixed;
      if(rule===0x1678 || rule===0x1780)return;
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    throw Error('Alex did not regain player locomotion after loading the saved game');
  });

  report.quickFlickLoadedSave=true;
  const lakeControls = ['stick','shift','escape','book'];
  await context('lake', lakeControls);
  const waitForMotor = state => page.waitForFunction(value =>
    alexDiagnostics.traces.at(-1)?.state === value, state, {timeout:15000});
  await page.locator('#escape').tap();
  await waitForMotor(16);
  await context('pause', ['stick','use','escape']);
  await page.locator('#escape').tap();
  await waitForMotor(9);
  await context('resume', lakeControls);

  // A short tap can occur entirely between two native keyboard snapshots.
  // Shift runs in free play and is absent on the title screen.
  await worker.evaluate(() => { alex.h.frameInterval = 100; keyboardPolls.length = 0; });
  const shift = await point('[data-scan="42"]');
  for (let n = 0; n < 8; n++) {
    await waitForPolls(2);
    await touch('touchStart', shift);
    await page.waitForTimeout(24);
    await touch('touchEnd');
  }
  await waitForPolls(2);
  report.taps = await worker.evaluate(() => ({
    sent: 8,
    nativePresses: keyboardPolls.filter((sample, i) => sample.shift && !keyboardPolls[i - 1]?.shift).length,
    lastState: keyboardPolls.at(-1).shift,
  }));

  await worker.evaluate(() => { alex.h.frameInterval = previousInterval; });

  report.center = await contact('touchStart',0,0);
  report.deadZone = await contact('touchMove',0.07,0);
  verifyVector(report.center.axes,[0,0],'Center');
  verifyVector(report.deadZone.axes,[0,0],'Dead zone');
  const gentle=Math.SQRT1_2*0.2;
  report.gentleDiagonal=await contact('touchMove',gentle,-gentle);
  assert.ok(report.gentleDiagonal.axes[0]>0.5 && report.gentleDiagonal.axes[1]<-0.5,'Small diagonal did not cross both native input thresholds');
  await page.waitForTimeout(1100);
  report.heldGentle=await sample();
  report.gentleWalkDistance=Math.hypot(...report.heldGentle.position.map((n,i)=>n-report.gentleDiagonal.position[i]));
  assert.ok(report.gentleWalkDistance>0.15,'A gentle diagonal did not move Alex: '+JSON.stringify([report.gentleDiagonal,report.heldGentle]));
  assert.ok(report.heldGentle.guestAxes[0]>49151 && report.heldGentle.guestAxes[1]<16384,'Native game did not sample both diagonal directions');
  report.halfForward = await contact('touchMove',0,-0.5);
  assert.ok(closeTo(report.halfForward.axes[0],0) && report.halfForward.axes[1]<0 && report.halfForward.axes[1]>-0.95,'Partial deflection did not reach the engine');
  report.forward = await contact('touchMove',0,-0.95);
  assert.ok(closeTo(report.forward.axes[0],0) && report.forward.axes[1]<report.halfForward.axes[1] && report.forward.axes[1]<-0.88,'A larger forward deflection did not increase the native axis');
  await page.waitForTimeout(850);
  report.heldForward = await sample();
  report.walkDistance = Math.hypot(...report.heldForward.position.map((n,i)=>n-report.forward.position[i]));
  assert.ok(report.walkDistance>0.3,'A held stick did not move Alex in native gameplay: '+JSON.stringify([report.forward,report.heldForward]));

  await touch('touchEnd');
  await page.waitForTimeout(800);
  const settled=await sample();
  await page.waitForTimeout(500);
  report.afterWalkingRelease=await sample();
  report.driftAfterStop=Math.hypot(...report.afterWalkingRelease.position.map((n,i)=>n-settled.position[i]));
  assert.ok(report.driftAfterStop<0.05,'Alex kept moving after the native stop animation');
  verifyVector(report.afterWalkingRelease.knob,[0,0],'Knob after walking');

  const diagonal = await stickPoint(0.8,-0.8);
  await contact('touchStart',0,0);
  await touch('touchMove',diagonal);
  report.diagonal = await sample();
  verifyVector(report.diagonal.axes,[Math.SQRT1_2,-Math.SQRT1_2],'Clamped diagonal');
  await page.screenshot({path:out+'/held-stick.png'});
  await touch('touchStart',diagonal,{...shift,id:2});
  report.secondFingerAction = await sample();
  verifyVector(report.secondFingerAction.axes,report.diagonal.axes,'Second finger stole steering');
  assert.equal(report.secondFingerAction.shift,128,'Second finger did not reach Shift');
  await touch('touchCancel');
  report.cancelled = await sample();
  verifyVector(report.cancelled.axes,[0,0],'Cancellation');
  verifyVector(report.cancelled.knob,[0,0],'Knob after cancellation');
  assert.equal(report.cancelled.shift,0);

  await contact('touchStart',0,0);
  report.outside = await contact('touchMove',2.2,0);
  verifyVector(report.outside.axes,[1,0],'Movement outside the ring');
  verifyVector(report.outside.knob,[0.6,0],'Knob outside the ring');
  await page.evaluate(()=>connectStickTestPad(true));
  report.connectedWhileHeld = await sample();
  verifyVector(report.connectedWhileHeld.axes,[1,0],'Physical left stick interrupted touch');
  assert.ok(report.connectedWhileHeld.padButton && closeTo(report.connectedWhileHeld.rightAxis,0.35),
    'Touch blocked the physical controller’s buttons or right stick');
  await touch('touchEnd');
  report.physicalAfterRelease = await sample();
  verifyVector(report.physicalAfterRelease.axes,[-1,0.2],'Held D-pad and physical stick after release');
  verifyVector(report.physicalAfterRelease.knob,[0,0],'Knob after release');
  await page.evaluate(()=>connectStickTestPad(false));
  await page.keyboard.down('ShiftLeft');
  await touch('touchStart',shift);
  await touch('touchEnd');
  report.physicalShiftStillHeld = (await sample()).shift;
  await page.keyboard.up('ShiftLeft');
  await contact('touchStart',0,-0.8);
  await page.setViewportSize({width:360,height:800});
  report.afterRotation = await sample();
  verifyVector(report.afterRotation.axes,[0,0],'Rotation left steering held');
  verifyVector(report.afterRotation.knob,[0,0],'Rotation left the knob displaced');
  await touch('touchEnd');
  report.freshAfterRotation = await contact('touchStart',0,0.9);
  assert.ok(closeTo(report.freshAfterRotation.axes[0],0) && report.freshAfterRotation.axes[1]>0.75,'Fresh press after rotation did not steer backwards');
  await touch('touchEnd');
  await page.setViewportSize({width:800,height:360});
  report.allReleased = await sample();
  verifyVector(report.allReleased.axes,[0,0],'Final axes');
  assert.equal(report.allReleased.shift,0);
  assert.deepEqual(report.allReleased.keys,[0,0,0,0]);

  // Keep the stage contact down while another input opens the dialog.
  // A captured pointer can still deliver moves to an underlying element.
  const stageButtons = () => worker.evaluate(() => alex.h.mouse.buttons);
  const onStage = { x: 360, y: 170, id: 1 };
  await touch('touchStart', onStage);
  report.stageDrag = { pressed: await stageButtons() };
  await page.locator('#settings').focus();
  await page.keyboard.press('Enter');
  await page.locator('#panel').waitFor();
  await touch('touchMove', { ...onStage, x: 300 });
  await settlePointers();
  report.stageDrag.inDialog = await stageButtons();
  await page.keyboard.press('Escape');
  await page.locator('#panel').waitFor({ state: 'hidden' });
  await touch('touchMove', { ...onStage, x: 270 });
  await settlePointers();
  report.stageDrag.afterDialog = await stageButtons();
  await touch('touchEnd');
  await touch('touchStart', onStage);
  report.stageDrag.freshPress = await stageButtons();
  await touch('touchEnd');
  report.stageDrag.released = await stageButtons();
  // The pond's first visit includes a guided page tour. Page links exist
  // before the original interpreter enables turning pages or exiting.
  await page.locator('#book').tap();
  await waitForMotor(41);
  await context('bookTour', []);
  await page.locator('#book').waitFor({timeout:90000});
  await context('pondBook', ['stick','book']);
  await page.screenshot({path:out+'/pond-book.png'});
  await page.locator('#book').tap();
  await waitForMotor(9);
  await page.locator('#stick').waitFor({timeout:15000});
  await context('closeBook', lakeControls);

  report.errors.push(...await page.evaluate(() => alexDiagnostics.errors));
  await fs.writeFile(out + '/checks.json', JSON.stringify(report, null, 2) + '\n');

  assert.ok(report.secondFingerSkip, 'Skip ignored a second finger');
  assert.equal(report.taps.nativePresses, report.taps.sent, 'The game missed short touch presses');
  assert.equal(report.taps.lastState, 0);
  assert.ok(report.useSampled && report.notebookOpened, 'Quick Use failed to open the original notebook');
  assert.equal(report.physicalShiftStillHeld, 128);
  assert.deepEqual(report.stageDrag, { pressed: 1, inDialog: 0, afterDialog: 0, freshPress: 1, released: 0 });
  assert.deepEqual(report.errors, []);
  console.log('Held stick moved Alex',report.walkDistance.toFixed(2),'game units. Stick steering, release and simultaneous actions passed.');
} finally {
  await browser.close();
}
