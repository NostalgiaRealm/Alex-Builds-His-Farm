import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';

const url = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug', '');
const out = process.env.ALEX_CHECK_OUT || 'evidence/browser/mobile-touch';
await fs.mkdir(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist',
    '--enable-gpu', '--use-angle=gl', '--ozone-platform=x11'],
});
try {
  const page = await browser.newPage({
    hasTouch: true, isMobile: true, deviceScaleFactor: 2, viewport: { width: 800, height: 360 },
  });
  const session = await page.context().newCDPSession(page);
  const report = { browser: await browser.version(), errors: [] };
  page.on('pageerror', err => report.errors.push(String(err)));

  async function point(selector, id = 1, offset = 0) {
    const box = await page.locator(selector).boundingBox();
    assert.ok(box, 'Missing touch target ' + selector);
    return { x: box.x + box.width / 2 + offset, y: box.y + box.height / 2, id };
  }
  const touch = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  await page.goto(url.href);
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
      if (m.objects.get(m.u32[(esp + 4) >>> 2])?.kind === 'keyboard') {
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

  const use = await point('#use');
  await waitForPolls(1);
  await touch('touchStart', use);
  await page.waitForTimeout(24);
  await touch('touchEnd');
  await waitForPolls(2);
  report.useSampled = await worker.evaluate(() => keyboardPolls.some(sample => sample.enter));
  await worker.evaluate(() => { alex.h.frameInterval = previousInterval; });
  try {
    await page.waitForFunction(() => alexDiagnostics.traces.at(-1)?.editing, undefined, { timeout: 9000 });
    report.notebookOpened = true;
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    report.notebookOpened = false;
  }

  // Chrome can coalesce pointermove until its next animation frame. Wait for
  // that dispatch before reading the worker's translated keyboard state.
  const settlePointers = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const keys = () => worker.evaluate(() => ({
    up: alex.h.keys[200], right: alex.h.keys[205], shift: alex.h.keys[42],
  }));
  const up = await point('.up'), right = await point('.right'), secondUp = await point('.up', 2, 4);
  await touch('touchStart', up);
  await touch('touchStart', up, secondUp);
  await touch('touchMove', right, secondUp);
  await settlePointers();
  report.twoFingerSteering = await keys();
  await touch('touchMove', right, { x: 220, y: 120, id: 2 });
  await settlePointers();
  report.slidOffPad = await keys();
  await touch('touchCancel');
  report.cancelled = await keys();
  await page.keyboard.down('ShiftLeft');
  await touch('touchStart', shift);
  await touch('touchEnd');
  report.physicalShiftStillHeld = (await keys()).shift;
  await page.keyboard.up('ShiftLeft');
  report.allReleased = await keys();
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
  report.errors.push(...await page.evaluate(() => alexDiagnostics.errors));
  await fs.writeFile(out + '/checks.json', JSON.stringify(report, null, 2) + '\n');

  assert.ok(report.secondFingerSkip, 'Skip ignored a second finger');
  assert.equal(report.taps.nativePresses, report.taps.sent, 'The game missed short touch presses');
  assert.equal(report.taps.lastState, 0);
  assert.ok(report.useSampled && report.notebookOpened, 'Quick Use failed to open the original notebook');
  assert.deepEqual(report.twoFingerSteering, { up: 128, right: 128, shift: 0 });
  assert.deepEqual(report.slidOffPad, { up: 0, right: 128, shift: 0 });
  assert.deepEqual(report.cancelled, { up: 0, right: 0, shift: 0 });
  assert.equal(report.physicalShiftStillHeld, 128);
  assert.deepEqual(report.allReleased, { up: 0, right: 0, shift: 0 });
  assert.deepEqual(report.stageDrag, { pressed: 1, inDialog: 0, afterDialog: 0, freshPress: 1, released: 0 });
  assert.deepEqual(report.errors, []);
  console.log('Native touch taps, second-finger Skip, two-finger steering and release passed.');
} finally {
  await browser.close();
}
