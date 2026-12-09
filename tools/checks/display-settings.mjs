import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const url = process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/';
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({viewport:{width:720,height:450}});
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.goto(new URL('?debug', url.endsWith('/') ? url : url+'/').href);
  await page.locator('#play').click();
  await page.locator('#fullscreen').click();
  await page.waitForFunction(() => Boolean(document.fullscreenElement));
  await page.locator('#switch').click();
  await page.locator('#chooser').waitFor();
  // A real click fails when the hidden player is still covering the chooser.
  await page.locator('input[value="fr"] + span').click({timeout:5000});
  await page.locator('#play').click();
  if (await page.evaluate(() => Boolean(document.fullscreenElement))) {
    await page.locator('#fullscreen').click();
    await page.waitForFunction(() => !document.fullscreenElement);
  }

  let releaseMetadata;
  const gate = new Promise(resolve => { releaseMetadata = resolve; });
  await page.context().route('**/game/alex.meta.json', async route => {
    await gate;
    await route.continue();
  }, {times:1});
  const metadataRequested = page.context().waitForEvent('request', {
    predicate: request => new URL(request.url()).pathname.endsWith('/game/alex.meta.json'),
    timeout: 15000,
  });
  await page.locator('#skip').click();
  await metadataRequested;
  await page.setViewportSize({width:840,height:500});
  // Wait for the ResizeObserver notification to reach the worker while native
  // startup is still blocked on the metadata response.
  await page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  releaseMetadata();
  await page.waitForFunction(() => alexDiagnostics.scene==='bkgd' && alexDiagnostics.graphics);
  let frame = await page.evaluate(() => alexDiagnostics.graphics);
  assert.deepEqual([frame.width,frame.height], [840,500]);

  await page.locator('#settings').click();
  await page.setViewportSize({width:930,height:540});
  await page.waitForFunction(() => alexDiagnostics.graphics.width===930);
  assert.match(await page.locator('#effective').textContent(), /930 × 540/);
  const samples = frame.supportedSamples.at(-1);
  await page.locator('#msaa').selectOption(String(samples));
  await page.locator('#apply').click();
  await page.waitForFunction(n => alexDiagnostics.graphics.samples===n,samples);

  await page.locator('#switch').click();
  await page.locator('#chooser').waitFor();
  await page.locator('#play').click();
  await page.locator('#settings').click();
  assert.equal(await page.locator('#effective').textContent(),'');
  assert.equal(await page.locator('#msaa').isDisabled(),true);
  await page.reload();
  await page.locator('#play').click();
  await page.locator('#settings').click();
  assert.equal(await page.locator('#msaa').inputValue(),String(samples));
  await page.locator('#scale').selectOption('75');
  await page.locator('#apply').click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('playmobil_alex.display')).scale===75);
  await page.locator('#skip').click();
  await page.waitForFunction(() => alexDiagnostics.scene==='bkgd' && alexDiagnostics.graphics);
  frame = await page.evaluate(() => alexDiagnostics.graphics);
  assert.deepEqual([frame.width,frame.height,frame.samples], [698,405,samples]);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({fullscreenChooser:true,startupResize:[840,500],panelResize:[930,540],
    restoredFramebuffer:[frame.width,frame.height],restoredMsaa:frame.samples,errors}));
} finally {
  await browser.close();
}
