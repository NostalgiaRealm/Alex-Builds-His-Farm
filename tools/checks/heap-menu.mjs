// Alternate between one saved game and the title screen without restarting the
// worker. Compare like-for-like snapshots after the first visit to each state.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {enterActivity} from './late-gameplay.mjs';

const rounds=Number(process.argv[2] ?? 14);
assert.ok(Number.isInteger(rounds) && rounds>=3);
const browser=await chromium.launch({
  executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--mute-audio','--autoplay-policy=no-user-gesture-required','--ignore-gpu-blocklist',
    '--enable-gpu','--use-angle=gl','--ozone-platform=x11'],
});
try {
  const page=await browser.newPage({viewport:{width:640,height:360}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const {worker,inScene}=await enterActivity(page,'Labyrinth',false);
  const wait=ms=>page.waitForTimeout(ms);
  const press=async key=>{
    await page.keyboard.press(key,{delay:150});
    await wait(430);
  };
  const state=value=>page.waitForFunction(n=>alexDiagnostics.traces.at(-1)?.state===n,value,{timeout:15000});
  const baseline=new Map();
  async function check(round,expected){
    const row=await worker.evaluate(()=>{
      const {m,h}=alex,counts={};
      for(const {iface} of m.objects.values())counts[iface]=(counts[iface]||0)+1;
      return {scene:h.lastFrame.scene,live:h.heap.bytesInUse,low:m.lowBump,
        memory:m.u8.byteLength,objects:m.objects.size,viewports:counts.IDirect3DViewport3,
        surfaces:counts.IDirectDrawSurface4,textures:counts.IDirect3DTexture2};
    });
    console.log(round,JSON.stringify(row));
    assert.equal(row.scene,expected);
    assert.equal(row.memory,256*1024*1024);
    if(!baseline.has(expected))baseline.set(expected,row);
    const first=baseline.get(expected);
    for(const key of ['low','objects','viewports','surfaces','textures']){
      assert.equal(row[key],first[key],expected+' changed '+key+' in round '+round);
    }
    // A best-fit large block may absorb its small trailing fragment.
    assert.ok(row.live-first.live<=2048,expected+' retained '+(row.live-first.live)+' bytes');
  }
  await wait(1800);
  for(let i=1;i<=rounds;i++){
    await press('Escape');
    await state(16);
    await wait(700);
    await press('ArrowDown');
    await press('ArrowDown');
    await press('Enter');
    await inScene('bkgd');
    await wait(1000);
    await check(i,'bkgd');
    await press('Enter');
    await state(20);
    await press('ArrowDown');
    await press('Enter');
    await inScene('labyrinth');
    await wait(2300);
    await check(i,'labyrinth');
  }
  errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
