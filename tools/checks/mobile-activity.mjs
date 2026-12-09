import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {expectTouchContext} from './touch-context.mjs';

const map = process.argv[2] || 'Labyrinth';
assert.ok(['Course','Labyrinth'].includes(map));
const url = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug', '');
const out = process.env.ALEX_CHECK_OUT || 'evidence/browser/mobile-' + map.toLowerCase();
await fs.mkdir(out, {recursive:true});
const browser = await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--autoplay-policy=no-user-gesture-required','--ignore-gpu-blocklist','--enable-gpu','--use-angle=gl','--ozone-platform=x11']});
try {
  const page = await browser.newPage({viewport:{width:800,height:360},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  const report = {browser:await browser.version(), fixture:'New English profile starting on ' + map, errors:[]};
  page.on('pageerror', e => report.errors.push(String(e)));
  await page.goto(url.href);

  // Redirect the first map in an isolated profile, as in cinematic-activity.
  // The retail game loads the level, actors and their original scripts.
  const data = Buffer.from(await page.evaluate(async () => {
    const {createVFS} = await import('./src/host/vfs.js');
    const vfs = await createVFS('en', {storage:null});
    return Array.from(vfs.read('gamedata/gamedsc.bin'));
  }));
  const from = Buffer.from('\x0aEnv_intro\0','latin1');
  const offset = data.indexOf(from);
  assert.ok(offset >= 0);
  const destination = Buffer.from([map.length+1, ...Buffer.from(map), 0]);
  const bytes = Buffer.concat([data.subarray(0,offset), destination, data.subarray(offset+from.length)]);
  await page.evaluate(async data => {
    const {createVFS} = await import('./src/host/vfs.js');
    const storage = await createVFS('en');
    if (!storage.write('gamedata/gamedsc.bin', Uint8Array.from(data))) throw Error('Could not install first-map checkpoint');
    await storage.close();
  }, Array.from(bytes));

  await page.locator('input[value="en"]').check({force:true});
  await page.locator('#play').tap();
  await page.locator('#skip').tap();
  await page.waitForFunction(() => alexDiagnostics.traces.some(f =>
    f.scene === 'bkgd' && f.state === 9 && f.native?.[4846080] > 30), undefined, {timeout:90000});
  await page.locator('#use').tap();
  await page.locator('#keyboard').tap();
  await page.locator('#typing').fill('alex');
  await page.locator('#use').tap();
  await page.waitForFunction(scene => alexDiagnostics.traces.at(-1)?.scene === scene &&
    alexDiagnostics.traces.at(-1).state === 9, map.toLowerCase(), {timeout:45000});

  const worker = page.workers()[0];
  const sample = () => worker.evaluate(() => {
    const {m,h} = alex, word = p => m.u32[p>>>2], table = word(0x7f8560 + 17*4);
    const fixed = word(table), level = word(table+16);
    return {scene:h.lastFrame.scene, alexRule:word(fixed+0x99d4+8)-fixed, pauseEnabled:word(0x5b65d4),
      position:h.lastFrame.position, ponyRule:h.lastFrame.scene === 'course' ? word(level+0x6ecc+8)-level : undefined};
  });
  const heldAtStart = map === 'Course';
  const expected = heldAtStart ? [] : ['stick','shift','escape','book'];
  report.controls = await expectTouchContext(page, map, expected);
  report.start = await sample();
  assert.equal(report.start.alexRule, 0x1780);
  assert.equal(report.start.pauseEnabled, heldAtStart ? 0 : 1);
  if (heldAtStart) {
    // At this unstarted race Alex is deactivated but retains his old walking
    // rule. Neither the pony nor the world actor is accepting race inputs.
    assert.equal(report.start.ponyRule, 0xf30);
    await page.waitForTimeout(1000);
    await expectTouchContext(page, 'waiting horse', []);
  } else {
    const stick = await page.locator('#stick').boundingBox();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[
      {x:stick.x+stick.width/2,y:stick.y+stick.height*0.09,id:1},
    ]});
    await page.waitForTimeout(1000);
    await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    report.after = await sample();
    report.distance = Math.hypot(...report.after.position.map((v,i)=>v-report.start.position[i]));
    assert.ok(report.distance > 0.1, 'Touch steering failed inside the maze');
  }
  report.errors.push(...await page.evaluate(() => alexDiagnostics.errors));
  await page.screenshot({path:out+'/'+map+'.png'});
  await fs.writeFile(out+'/checks.json', JSON.stringify(report,null,2)+'\n');
  assert.deepEqual(report.errors, []);
  console.log(map, report.controls, report.distance ?? 'waiting at the start line');
} finally { await browser.close(); }
