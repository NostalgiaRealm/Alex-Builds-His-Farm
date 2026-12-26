import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {enterActivity} from './late-gameplay.mjs';
import {expectTouchContext} from './touch-context.mjs';

// Each run has an independent browser profile. With --finish the driver
// follows the course until one of the racers wins two laps.
const mode = process.argv[2] || 'controller';
assert.ok(['controller','touch'].includes(mode));
const touch = mode === 'touch', finish = process.argv.includes('--finish');
const skipDialogue = process.argv.includes('--skip-dialogue');
const out = process.env.ALEX_CHECK_OUT || 'work/late-race/' + mode + (finish ? '-finish' : '-controls');
await fs.mkdir(out, {recursive:true});

// Read the rider, not the disabled walking avatar in h.lastFrame.position.
// All offsets are from the Course scene's actor and designer variable tables.
function readRace() {
  const {m,h} = alex, word = p => m.u32[p>>>2];
  const base = word(word(0x7f8560+17*4)+16);
  const object = word(word(0x7f8560+6*4)+32)+0x12a7c8;
  const transform = word(object+0x24)>>>2;
  const variable = (mind,offset) => m.view.getInt32(word(word(base+mind+12)+8)+offset,true);
  const state = m.u8[0x71c340];
  return {
    state, frame:h.frameNumber,
    bookReady:state===0x29 && !word(0x5e17a8) && m.i32[0x5e17a0>>>2]===-1 &&
      !word(0x5e1830) && Boolean(m.u8[word(0x71c2a8)+24]),
    worldRule:word(base+0x8b64+8)-base, ponyRule:word(base+0x6ecc+8)-base,
    difficulty:variable(0x72ac,31), throttle:variable(0xb44,90), speed:variable(0xb44,86),
    waypoint:variable(0xb44,127), riderWins:variable(0xb978,9), opponentWins:variable(0xb978,5),
    x:m.f32[transform+1], y:m.f32[transform+2],
    heading:Math.atan2(-m.f32[transform+4],m.f32[transform+5]),
  };
}

function readCourse() {
  const {m} = alex, word = p => m.u32[p>>>2], base = word(word(0x7f8560+17*4)+16);
  // MChien's live path is the same waypoint array the pony checks for
  // travelling the wrong way. No recorded positions or inputs are replayed.
  const path = word(word(base+0x8ee8+12)+8);
  if (word(path+4) !== 49) throw Error('Unexpected Course waypoint count');
  return Array.from({length:49}, (_,i) => {
    const point = word(path+8+i*12)>>>2;
    return [m.f32[point+1],m.f32[point+2]];
  });
}

const browser = await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--mute-audio','--autoplay-policy=no-user-gesture-required','--ignore-gpu-blocklist',
    '--enable-gpu','--use-angle=gl','--ozone-platform=x11']});
try {
  const page = await browser.newPage({viewport:{width:640,height:360},deviceScaleFactor:touch?2:1,isMobile:touch,hasTouch:touch});
  const report = {browser:browser.version(),mode,finish,errors:[]};
  page.on('pageerror', e => report.errors.push(String(e)));
  const {worker,button,action,move,inScene} = await enterActivity(page,'Course',touch);
  const sample = () => worker.evaluate(readRace);
  if(skipDialogue)report.skips=[];
  const speech=page.locator('#player:not(.cinematic) #skip');
  async function until(label,condition,timeout=60000) {
    const end = Date.now()+timeout;
    for (;;) {
      const s = await sample();
      if (condition(s)) {
        console.log(mode,label,s.frame,s.waypoint,s.throttle,s.riderWins,s.opponentWins);
        report[label] = s;
        return s;
      }
      assert.ok(Date.now()<end, label+' timed out '+JSON.stringify(s));
      if(skipDialogue && await speech.isVisible()){
        await action('skip',11);
        report.skips.push({label,frame:s.frame});
      }
      await page.waitForTimeout(55);
    }
  }
  const selector = s => s.state===17 && s.worldRule===0x748c;
  const racing = s => s.worldRule===0x7438 && s.ponyRule===0xf54;
  await until('selector',selector);
  if (touch) await expectTouchContext(page,'race selector',['stick','use','escape']);
  await page.waitForTimeout(600);
  report.selectorScale = await worker.evaluate(()=>alex.h.graphics.worldScale);
  assert.ok(report.selectorScale>1,'Race selector reverted to 4:3 projection');
  if (!finish) {
    if (touch) {
      await move(1,0);
      await page.waitForTimeout(140);
      await move(0,0);
    } else await button(15);
    await page.waitForTimeout(400);
  }
  await page.screenshot({path:out+'/selector.png'});
  await action('use',3);
  const intro = await until('countdown',s=>s.state===9 && s.worldRule===0x7444);
  assert.equal(intro.difficulty,finish ? 1 : 2);
  if (touch) await expectTouchContext(page,'countdown',['escape']);
  const start = await until('start',racing,90000);
  if(skipDialogue){
    assert.equal(report.skips.filter(r=>r.label==='selector').length,1);
    assert.equal(report.skips.filter(r=>r.label==='start').length,7);
  }
  if (touch) await expectTouchContext(page,'racing',['stick','escape']);
  await page.locator('#player[data-activity="race"]').waitFor();
  const toolbar = await page.locator('#toolbar').boundingBox();
  // The left side of the award panel is at about x=540 in the 640x480 HUD.
  const panelLeft = 320+(540-320)*360/480;
  assert.ok(toolbar && toolbar.x+toolbar.width<panelLeft,'Toolbar covers the race awards');
  report.toolbar = toolbar;
  if (finish) {
    const track = await worker.evaluate(readCourse);
    let target = 1, previous = 0, lastTurn = Date.now(), reverseUntil = 0;
    const deadline = Date.now()+360000;
    report.laps = [];
    for (;;) {
      const now = Date.now(), s = await sample();
      assert.ok(now<deadline,'Race timed out '+JSON.stringify(s));
      if (s.riderWins+s.opponentWins>report.laps.length) {
        report.laps.push(s);
        console.log(mode,'lap',s.riderWins,s.opponentWins,target);
      }
      if (!racing(s)) {
        report.finishLine = s;
        assert.equal(Math.max(s.riderWins,s.opponentWins),2,'Race stopped before a result');
        assert.ok(target>=track.length,'Did not steer around a full lap');
        break;
      }
      // Aim ahead a little more at speed. If the pony gets stuck against
      // the fence, back up before trying to steer towards the next turn.
      let [x,y] = track[target%track.length];
      if (Math.hypot(x-s.x,y-s.y)<Math.max(3,0.5*s.speed)) {
        target++;
        [x,y] = track[target%track.length];
        lastTurn = now;
      }
      const error = Math.atan2(y-s.y,x-s.x)-s.heading;
      const delta = Math.atan2(Math.sin(error),Math.cos(error));
      if (now-lastTurn>4500 && s.speed<3 && now-reverseUntil>1500) reverseUntil = now+1000;
      const direction = now<reverseUntil ? 2 : Math.abs(delta)>.065 ? -Math.sign(delta) : 0;
      if (direction!==previous) {
        if (direction===2) await move(0,1);
        else await move(direction,0);
        previous = direction;
      }
      await page.waitForTimeout(35);
    }
    await move(0,0);
    await page.screenshot({path:out+'/finish.png'});
    // On a first win the game records the award in the book. Its guided
    // animation can close by itself, or leave the reading controls enabled.
    const result = await until('result',s=>selector(s) || s.bookReady,120000);
    if (result.bookReady) {
      if (touch) await page.locator('#book').waitFor();
      await page.screenshot({path:out+'/award.png'});
      await action('book',0);
    }
  } else {
    const forward = await until('forward',s=>racing(s) && s.throttle>=5,10000);
    assert.ok(Math.hypot(forward.x-start.x,forward.y-start.y)>2,'Pony did not move');
    await move(-1,0);
    const left = await until('left',s=>racing(s) && s.heading>forward.heading+.35,3000);
    await move(1,0);
    const right = await until('right',s=>racing(s) && s.heading<left.heading-.35,3000);
    await move(0,1);
    const brake = await until('brake',s=>racing(s) && s.throttle<=1,5000);
    assert.ok(brake.speed<right.speed,'Down did not slow the pony');
    await move(0,0);
    await until('recovered',s=>racing(s) && s.throttle>=4 && s.waypoint>0,8000);
    await page.screenshot({path:out+'/racing.png'});
    await action('escape',1);
    await until('aborted',s=>s.ponyRule===0xf60,10000);
  }
  await until('replay',selector,90000);
  if (touch) await expectTouchContext(page,'replay',['stick','use','escape']);
  await page.waitForTimeout(800);
  // Hold B into the return sequence. The same press must not pause play.
  if (touch) await action('escape',1);
  else await button(1,1200);
  await until('leave',s=>s.state===9 && s.ponyRule===0xf24,5000);
  await inScene('env_ecurie');
  report.returnedToStables = true;
  report.errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  await fs.writeFile(out+'/checks.json',JSON.stringify(report,null,2)+'\n');
  assert.deepEqual(report.errors,[]);
  console.log(mode,'returned to the stables');
} finally { await browser.close(); }
