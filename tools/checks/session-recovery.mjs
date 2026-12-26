import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const url = new URL('?debug', process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
const browser = await chromium.launch({
  executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--enable-gpu','--use-angle=gl','--ignore-gpu-blocklist'],
});
async function launch(page) {
  await page.locator('#play').click();
  await page.locator('#skip').click();
}
async function waitForMenu(page) {
  await page.waitForFunction(()=>window.alexDiagnostics.scene==='bkgd' && alexDiagnostics.frames>30,
    null,{timeout:90000});
}
try {
  const page = await browser.newPage();
  await page.goto(url.href);
  await page.locator('input[value="en"]').check({force:true});
  // Keep the module unavailable through both warm-up and normal launch.
  // The page waits, can be left, and starts by itself once a request succeeds.
  await page.route('**/src/web/worker.js', route=>route.abort());
  await launch(page);
  await page.locator('#download').waitFor();
  await page.locator('#switch').click();
  await page.locator('#chooser').waitFor({state:'visible',timeout:3000});
  assert.ok(await page.locator('#download').isHidden());
  await launch(page);
  await page.locator('#download').waitFor();
  await page.unroute('**/src/web/worker.js');
  await waitForMenu(page);
  assert.ok(await page.locator('#download').isHidden());
  assert.deepEqual(await page.evaluate(()=>alexDiagnostics.errors),[]);
  console.log('Recovered from a failed engine download and reached the menu');
  const worker=page.workers()[0];
  const marker='gamedata/retry-check.sav';
  // Reject writes in this fresh browser's own storage until the simulated
  // storage failure clears. Exercise the normal close, retry and reload path.
  await worker.evaluate(async path=>{
    const vfs=alex.h.vfs;
    const put=vfs.storage.putMany.bind(vfs.storage);
    self.allowWrites=()=>{vfs.storage.putMany=put;};
    vfs.storage.putMany=()=>Promise.reject(new Error('Storage unavailable during test'));
    if(!vfs.write(path,Uint8Array.of(12,34)))throw Error('Missing save directory');
    await vfs.pending;
  },marker);
  await page.locator('#switch').click();
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Storage unavailable during test'));
  assert.ok(await page.locator('#status').isVisible());
  assert.ok(await page.locator('#player').isVisible());
  assert.ok(await page.locator('#switch').isEnabled());
  await page.waitForTimeout(1200);
  assert.ok(await page.locator('#status').isVisible(), 'A new game frame hid the save error');
  await worker.evaluate(()=>self.allowWrites());
  await page.locator('#switch').click();
  await page.locator('#chooser').waitFor({state:'visible'});
  await launch(page);
  await waitForMenu(page);
  assert.deepEqual(await page.workers()[0].evaluate(path=>[...alex.h.vfs.read(path)],marker),[12,34]);
  console.log('Retried a failed save and reloaded the original bytes');
} finally { await browser.close(); }
