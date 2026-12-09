import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {controllerAxes} from '../../source/web/controller.js';

const url = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug', '');
const out = process.env.ALEX_CHECK_OUT || 'evidence/browser/controller-name';
await fs.mkdir(out, {recursive:true});

// D-pad overrides each pressed axis independently. Steering with a stick
// while holding a vertical direction must not lose the horizontal component.
const raw = [.7, -.2, .125, -.4];
const pad = Array(17).fill(false);
pad[13] = true;
assert.deepEqual(controllerAxes(raw, pad, 'standard'), [.7, 1, .125, -.4]);
pad[14] = true;
assert.deepEqual(controllerAxes(raw, pad, 'standard'), [-1, 1, .125, -.4]);
pad[15] = true;
assert.deepEqual(controllerAxes(raw, pad, 'standard'), [0, 1, .125, -.4]);
assert.deepEqual(controllerAxes(raw, pad, ''), raw);

const browser = await chromium.launch({
  executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--mute-audio', '--autoplay-policy=no-user-gesture-required',
    '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', '--ozone-platform=x11'],
});
try {
  const page = await browser.newPage({viewport:{width:800,height:360}});
  const report = {browser:await browser.version(), input:'Simulated standard controller', errors:[]};
  page.on('pageerror', e => report.errors.push(String(e)));
  await page.addInitScript(() => {
    const device = {index:0, connected:true, mapping:'standard', axes:[0,0,0,0],
      buttons:Array.from({length:17}, () => ({pressed:false,value:0}))};
    Object.defineProperty(navigator,'getGamepads',{value:() => [device.connected ? device : null]});
    window.controller = device;
  });
  const button = (index,down) => page.evaluate(([i,pressed]) => {
    Object.assign(controller.buttons[i], {pressed,value:Number(pressed)});
  },[index,down]);
  const press = async (index,ms=120) => {
    await button(index,true);
    await page.waitForTimeout(ms);
    await button(index,false);
    await page.waitForTimeout(125);
  };
  await page.goto(url.href);
  await page.locator('input[value="en"]').check({force:true});
  await press(14);
  assert.equal(await page.locator('#options input:checked').inputValue(),'nl');
  await press(15);
  assert.equal(await page.locator('#options input:checked').inputValue(),'en');
  await press(0);
  report.chooser = await page.locator('#options input:checked').inputValue();
  await page.locator('#skip').waitFor({state:'visible'});
  await press(2);
  await page.waitForFunction(()=>alexDiagnostics.traces.some(f=>
    f.scene==='bkgd' && f.state===9 && f.native?.[4846080]>30),null,{timeout:90000});
  const worker=page.workers()[0];
  await press(8);
  assert.ok(await page.locator('#settings.pad-focus').count());
  await press(0);
  await page.locator('#panel').waitFor();
  await press(13);
  assert.ok(await page.locator('#scale.pad-focus').count());
  await press(15);
  assert.equal(await page.locator('#scale').inputValue(),'125');
  await press(1);
  await page.locator('#panel').waitFor({state:'hidden'});
  report.settingsCancelled = true;
  const name=()=>worker.evaluate(()=>alex.m.cstr(0x5e1c48));
  await press(3);
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.editing===true,null,{timeout:10000});
  await button(13,true);
  await page.waitForTimeout(150);
  report.dpadDown=await worker.evaluate(()=>alex.h.gamepad.axes.slice(0,2));
  assert.deepEqual(report.dpadDown,[0,1]);
  await button(13,false);
  await page.waitForTimeout(400);
  assert.equal(await worker.evaluate(()=>alex.h.lastFrame.editing),false);
  await press(1);
  await page.waitForTimeout(650);
  await press(3);
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.editing===true,null,{timeout:10000});
  const grid=page.locator('#pad-keyboard .pad-keys');
  await press(0);
  await grid.waitFor({state:'visible', timeout:3000});
  assert.equal(await name(),'');
  await press(0,550);
  assert.equal(await name(),'A','A held controller button repeated a letter');
  await press(15);
  await press(0);
  assert.equal(await name(),'AB');
  await press(2);
  assert.equal(await name(),'A');
  await press(4);
  await press(0);
  assert.equal(await name(),'Ab');
  await press(7);
  const accented=await grid.locator('span').allTextContents();
  assert.ok(accented.includes('é'));
  await press(0);
  report.accented=await name();
  assert.equal(report.accented,'Ab'+accented[0]);
  await press(2);
  for(const [width,height] of [[360,800],[800,360]]) {
    await page.setViewportSize({width,height});
    const box=await page.locator('#pad-keyboard').boundingBox();
    assert.ok(box && box.x>=0 && box.y>=0 && box.x+box.width<=width && box.y+box.height<=height);
  }
  await press(1);
  assert.equal(await grid.isVisible(),false);
  assert.equal(await name(),'Ab');
  await press(0);
  await page.evaluate(()=>controller.connected=false);
  await grid.waitFor({state:'hidden',timeout:3000});
  await page.evaluate(()=>controller.connected=true);
  await page.waitForTimeout(150);
  await press(0);
  await grid.waitFor({state:'visible',timeout:3000});
  // The loading artwork uses DirectDraw without a new BeginScene. Observe
  // physical pixels before the intro can repaint them or a resize clears them.
  await worker.evaluate(()=>{
    const {m,h}=alex, g=h.graphics;
    const present=g.present;
    self.pages=[];
    g.present=function(...args) {
      const result=present.apply(this,args);
      if (m.u8[0x71c340]===5 && pages.length<5) {
        const {gl,width,height}=g;
        const row=new Uint8Array(width*4);
        gl.readPixels(0,height>>1,width,1,gl.RGBA,gl.UNSIGNED_BYTE,row);
        const box=g.frameBox();
        const band=(start,end)=>{
          let bright=0, sum=0;
          for(let x=start;x<end;x++){
            const l=Math.max(row[x*4],row[x*4+1],row[x*4+2]);
            if(l>16)bright++;
            sum+=l;
          }
          return {pixels:end-start,bright,mean:Math.round(sum/(end-start))};
        };
        pages.push([band(0,box.x),band(box.x,box.x+box.width),band(box.x+box.width,width)]);
      }
      return result;
    };
  });
  await press(5,400);
  await page.waitForFunction(()=>alexDiagnostics.scene==='env_intro',null,{timeout:30000});
  report.loadingPage=await worker.evaluate(()=>pages);
  assert.ok(report.loadingPage.length && report.loadingPage.every(([left,center,right])=>
    [left,center,right].every(band=>band.bright>band.pixels*.75)),
    'The intro loading page did not fill both sides of the viewport');
  report.accepted=await name();
  assert.equal(report.accepted,'Ab#1');
  assert.equal(await grid.isVisible(),false);
  report.errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  assert.deepEqual(report.errors,[]);
  await fs.writeFile(out+'/checks.json',JSON.stringify(report,null,2)+'\n');
  console.log(report);
} finally { await browser.close(); }
