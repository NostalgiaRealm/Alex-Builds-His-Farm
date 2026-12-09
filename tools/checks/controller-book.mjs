import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';

const url = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug', '');
const locale = process.env.ALEX_LOCALE || 'en';
const out = process.env.ALEX_CHECK_OUT || 'evidence/browser/controller-book';
await fs.mkdir(out, {recursive:true});
const browser = await chromium.launch({
  executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--mute-audio','--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist',
    '--enable-gpu', '--use-angle=gl', '--ozone-platform=x11'],
});
try {
  const page = await browser.newPage({viewport:{width:960,height:540}});
  const report = {locale, browser:await browser.version(), input:'Simulated standard Gamepad API controller', errors:[]};
  page.on('pageerror', error => report.errors.push(String(error)));
  await page.addInitScript(() => {
    const device = {index:0, connected:true, mapping:'standard', axes:[0,0,0,0],
      buttons:Array.from({length:17}, () => ({pressed:false,value:0}))};
    Object.defineProperty(navigator,'getGamepads',{value:() => [device]});
    window.movePad = (input,value) => {
      if(input==='horizontal')device.axes[0]=value;
      else if(input==='vertical')device.axes[1]=value;
      else Object.assign(device.buttons[input],{pressed:Boolean(value),value});
    };
  });
  await page.goto(url.href);
  const save = JSON.parse(await fs.readFile(new URL('../../evidence/performance/lake-save.en.json',import.meta.url)));
  await page.evaluate(async ({rows,locale}) => {
    const {createVFS} = await import('./src/host/vfs.js');
    const vfs = await createVFS(locale);
    for(const [path,bytes] of rows){
      const parts=path.split('\\');
      for(let i=2;i<parts.length;i++){
        const folder=parts.slice(0,i).join('\\');
        if(!vfs.stat(folder) && !vfs.mkdir(folder))throw Error('Cannot restore '+folder);
      }
      if(!vfs.write(path,new Uint8Array(bytes)))throw Error('Cannot restore '+path);
    }
    await vfs.close();
  },{rows:save,locale});
  await page.locator(`input[value="${locale}"]`).check({force:true});
  await page.locator('#play').click();
  await page.locator('#skip').click();
  await page.waitForFunction(()=>alexDiagnostics.traces.some(f=>
    f.scene==='bkgd' && f.state===9 && f.native?.[4846080]>30),null,{timeout:90000});
  const worker=page.workers()[0];
  const sample=()=>worker.evaluate(()=>{
    const {m,h}=alex, word=p=>m.u32[p>>>2], page=word(0x5e1854);
    const state=m.u8[0x71c340], book=state===0x29, prompt=book && Boolean(m.u8[0x5e17f0]);
    // The farm is visible during both book animations. Wait for Alex's
    // movement rule before sending another press in the restored scene.
    const fixed=word(word(0x7f8560+17*4));
    const rule=word(fixed+0x99d4+8)-fixed;
    return {
      scene:h.lastFrame.scene, state, rule,
      free:state===9 && (rule===0x1780 || rule===0x1678) && Boolean(word(0x5b65d4)),
      ready:book && !word(0x5e17a8) && m.i32[0x5e17a0>>>2]===-1 && !word(0x5e1830),
      canClose:book && Boolean(m.u8[word(0x71c2a8)+24]),
      enabled:book && Boolean(m.u8[word(0x71c2ac)+24]),
      destination:book && page ? m.cstr(page+0x94) : null,
      choice:prompt ? m.cstr(word(0x5e1794)+0x2c) : null,
      space:h.keys[57], position:h.lastFrame.position,
    };
  });
  async function until(label, predicate, timeout=30000){
    const end=Date.now()+timeout;
    do{
      const reading=await sample();
      if(predicate(reading)){
        report[label]=reading;
        console.log(label,reading.scene,reading.destination,reading.choice);
        return;
      }
      assert.ok(Date.now()<end, label+' timed out '+JSON.stringify(reading));
      await page.waitForTimeout(80);
    }while(true);
  }
  async function press(input,value=1,duration=150){
    await page.evaluate(([input,value])=>window.movePad(input,value),[input,value]);
    await page.waitForTimeout(duration);
    await page.evaluate(input=>window.movePad(input,0),input);
    await page.waitForTimeout(220);
  }
  // Use the keyboard to load the save. All book interactions and movement
  // below go through the browser's standard controller API.
  const book=0, select=2, confirm=3, rightBumper=5;
  for(const key of ['Enter','ArrowDown','Enter']){
    await page.keyboard.press(key,{delay:130});
    await page.waitForTimeout(600);
  }
  await until('lake',s=>s.scene==='envir_maison_lac' && s.free,45000);
  await page.waitForTimeout(900);
  await press(book);
  await until('firstBook',s=>s.ready && s.canClose,90000);
  assert.equal(report.firstBook.enabled,false);
  await press(select);
  assert.equal((await sample()).choice,null,'Early travel was unlocked by a controller press');
  await press(book);
  await until('closed',s=>s.free && s.scene==='envir_maison_lac',60000);
  await page.waitForTimeout(1000);
  await press(book);
  await until('secondBook',s=>s.ready && s.enabled,90000);
  await press('horizontal');
  await until('pageTurn',s=>s.ready && s.destination==='labyrinth');
  await press(select,1,650);
  await until('select',s=>Boolean(s.choice));
  assert.equal(report.select.space,0);
  await press(rightBumper);
  await until('cancel',s=>s.ready && !s.choice && s.destination==='labyrinth');
  await press(select);
  await until('selectAgain',s=>s.choice===report.select.choice);
  await press('horizontal',-1);
  await until('yes',s=>s.choice && s.choice!==report.select.choice);
  await press(confirm);
  await until('arrived',s=>s.scene==='labyrinth' && s.free,45000);
  await page.waitForTimeout(1000);
  const start=(await sample()).position;
  await press('vertical',-1,1000);
  const end=(await sample()).position;
  report.walkDistance=Math.hypot(...end.map((v,i)=>v-start[i]));
  assert.ok(report.walkDistance>0.1,'Controller movement did not resume after travel');
  report.errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  assert.deepEqual(report.errors,[]);
  await fs.writeFile(out+'/checks.json',JSON.stringify(report,null,2)+'\n');
} finally { await browser.close(); }
