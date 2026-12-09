import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {enterActivity} from './late-gameplay.mjs';
import {expectTouchContext} from './touch-context.mjs';

// A fresh profile with the barn built. Enter the cow game from the normal
// spawn using only gamepad or touchscreen, feed a cow and exit to the farm.
const mode = process.argv[2] || 'controller';
assert.ok(['controller','touch'].includes(mode));
const touch = mode === 'touch';
const out = process.env.ALEX_CHECK_OUT || 'work/late-other/' + mode;
await fs.mkdir(out, {recursive:true});

// Global.v[25] is the prerequisite checked during the barn's first update.
// Leave spawn, gate, movement, activity state and all outcomes to the game.
function setBarnCheckpoint() {
  const {m,h} = alex, word = p => m.u32[p>>>2], boundary = h.frameBoundary;
  h.frameBoundary = function(...args) {
    if (m.u8[0x71c340]===9 && m.cstr(0x71c341).toLowerCase()==='env_etable') {
      const fixed = word(word(0x7f8560+17*4));
      const global = word(word(fixed+0x9b80+12)+8);
      if (global>0x100000 && global<m.u8.length-256) {
        m.u8[global+89] = 1;
        h.frameBoundary = boundary;
      }
    }
    return boundary.apply(this,args);
  };
}

function readFarm() {
  const {m,h} = alex, word = p => m.u32[p>>>2];
  const table = word(0x7f8560+17*4), base = word(table+16), fixed = word(table);
  const position = word(word(0x71c328)+0x24)>>>2;
  const values = mind => word(word(mind+12)+8);
  const world = values(base+0x95f0), target = word(world+88);
  const bins = Array.from({length:5}, (_,i) => word(world+44+i*4));
  return {
    frame:h.frameNumber, state:m.u8[0x71c340], gate:m.u8[values(base+0x25a84)+12],
    world:word(base+0x14b3c+8)-base, cow:word(base+0x19a04+8)-base,
    indicators:word(base+0x1ca4c+8)-base, walking:word(fixed+0x99d4+8)-fixed===0x1780,
    difficulty:m.view.getUint32(values(base+0x154cc)+418,true),
    food:word(values(fixed+4)+1540), target, bin:bins.indexOf(target)+1,
    x:m.f32[position+1], y:m.f32[position+2],
    heading:Math.atan2(-m.f32[position+4],m.f32[position+5])
  };
}

const browser = await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--mute-audio','--autoplay-policy=no-user-gesture-required','--ignore-gpu-blocklist',
    '--enable-gpu','--use-angle=gl','--ozone-platform=x11']});
try {
  const page = await browser.newPage({viewport:{width:640,height:360},deviceScaleFactor:touch?2:1,isMobile:touch,hasTouch:touch});
  const report = {browser:browser.version(),mode,errors:[]};
  page.on('pageerror', e => report.errors.push(String(e)));
  const {worker,action,move} = await enterActivity(page,'Env_etable',touch,setBarnCheckpoint);
  const sample = () => worker.evaluate(readFarm);
  const wait = ms => page.waitForTimeout(ms);
  const snap = label => page.screenshot({path:out+'/'+label+'.png'});
  const until = async (label, condition, timeout=10000) => {
    const end = Date.now()+timeout;
    for (;;) {
      const s = await sample();
      if (condition(s)) {
        console.log(mode,label,s.frame,s.x.toFixed(2),s.y.toFixed(2),s.world.toString(16),s.cow.toString(16));
        report[label] = s;
        return s;
      }
      assert.ok(Date.now()<end, label+' timed out '+JSON.stringify(s));
      await wait(50);
    }
  };
  // Steer using the current relative bearing rather than a timed input trace.
  async function approach(x,y,arrived) {
    const end = Date.now()+70000;
    let direction;
    for (;;) {
      const s = await sample();
      if (arrived(s)) break;
      assert.ok(Date.now()<end, 'Could not approach '+[x,y]+' '+JSON.stringify(s));
      const delta = Math.atan2(y-s.y,x-s.x)-s.heading;
      const turn = Math.atan2(Math.sin(delta),Math.cos(delta));
      const next = Math.abs(turn)<(direction===0 ? .17 : .055) ? 0 : -Math.sign(turn);
      if (next!==direction) {
        await move(0,0);
        if (direction===0) { await wait(430); direction=undefined; continue; }
        await move(next,next===0 ? -1 : 0,next===0);
        direction=next;
      }
      await wait(28);
    }
    await move(0,0);
    await wait(500);
  }
  const selector = s => s.state===17 && s.cow===0x15a30;
  const playing = s => s.cow===0x15a54 && s.walking && s.indicators===0x1b4c0;
  const roam = s => s.walking && s.cow===0x15a18 && s.gate===1 && s.world===0x9d9c;
  await until('spawn',roam);
  await wait(800);
  await approach(76,-20,s=>s.x>74.5);
  await until('crossed', s=>s.x>74);
  await approach(84.5,-36.8,s=>s.y< -35.2);
  await approach(96,-40.25,selector);
  await until('selector',selector);
  if (touch) await expectTouchContext(page,'cow selector',['stick','use','escape']);
  await snap('selector');
  for (const direction of [1,-1]) {
    await move(direction,0);
    await wait(155);
    await move(0,0);
    await wait(350);
    await snap(direction===1?'difficulty-2':'difficulty-1');
  }
  await action('use',3);
  const intro = await until('intro',s=>s.state===9 && s.cow===0x15a3c);
  assert.equal(intro.difficulty,1);
  await until('playing',playing,125000);
  for (const width of [480,640,800]) {
    await page.setViewportSize({width,height:360});
    await wait(400);
    await snap('hud-'+width);
  }
  await approach(131.5,-56,s=>s.bin!==0);
  const crate = await until('crate',s=>playing(s) && s.bin!==0);
  if (touch) await expectTouchContext(page,'crate',['stick','select','shift','escape']);
  await snap('crate');
  await action('select',2);
  const pickup = await until('pickup',s=>s.food!==0 && !s.walking);
  assert.equal(pickup.food,crate.bin);
  await until('carrying',s=>playing(s) && s.world===0x9dcc,30000);
  await approach(146,-39.4,s=>s.target!==0 && !s.bin);
  await until('target',s=>playing(s) && s.target!==0 && !s.bin);
  if (touch) await expectTouchContext(page,'cow',['stick','select','shift','escape']);
  await snap('target');
  await action('select',2);
  await until('feeding',s=>!s.walking && !s.target && s.food===pickup.food);
  await snap('feeding');
  // Cow preferences vary. Both the acceptance and refusal use the same action.
  await until('reaction',s=>s.world===0x9e20 || s.world===0x9e2c,35000);
  await until('resumed',s=>playing(s) && !s.food && s.world===0x9dc0,45000);
  await snap('resumed');
  await action('escape',1);
  await until('replay',selector,20000);
  await wait(750);
  await action('escape',1);
  await until('leaving',s=>s.state===9 && s.cow===0x15a48);
  await until('farm',roam,25000);
  await snap('farm');
  report.errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  await fs.writeFile(out+'/checks.json',JSON.stringify(report,null,2)+'\n');
  assert.deepEqual(report.errors,[]);
} finally { await browser.close(); }
