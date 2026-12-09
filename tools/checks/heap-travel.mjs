import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';

const url = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug', '');
const locale = 'en'; // The fixture uses the English save directory.
const trips = Number(process.argv[2] ?? 26);
assert.ok(Number.isInteger(trips) && trips >= 6, 'Provide at least six travel legs');
const out = process.env.ALEX_CHECK_OUT || 'work/heap-after/travel';
await fs.mkdir(out, {recursive:true});
const browser = await chromium.launch({
  executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--mute-audio','--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist',
    '--enable-gpu', '--use-angle=gl', '--ozone-platform=x11'],
});
try {
  const page = await browser.newPage({viewport:{width:640,height:360}});
  const report = {locale, browser:await browser.version(), input:'Simulated standard Gamepad API controller', trips, landings:[], errors:[]};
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
  // Observe the two native allocation sites from the original travel trace.
  // Leave their return values, object lifetimes and scene state untouched.
  await worker.evaluate(()=>{
    const {m,h}=alex, heap=h.heap;
    const records=new Set(), files=new Set();
    const tally={maxBytes:heap.bytesInUse,minGap:heap.pageBump-heap.bump};
    for(const key of ['alloc','release','pages']){
      const original=heap[key];
      heap[key]=function(...args){
        const result=original.apply(this,args);
        if(key==='alloc'){
          const caller=m.u32[m.esp>>>2];
          if(caller===0x495a4d && args[0]===148)records.add(result);
          if(caller===0x4f6848 && args[0]===32)files.add(result);
        }else if(key==='release'){
          records.delete(args[0]);
          files.delete(args[0]);
        }
        tally.maxBytes=Math.max(tally.maxBytes,heap.bytesInUse);
        tally.minGap=Math.min(tally.minGap,heap.pageBump-heap.bump);
        return result;
      };
    }
    self.travelMemory=()=>({
      ...tally, base:m.layout.HEAP_BASE, limit:heap.limit, memoryBytes:m.u8.byteLength,
      bytesInUse:heap.bytesInUse, highWater:heap.highWater, bump:heap.bump,
      pageBump:heap.pageBump, lowBump:m.lowBump, objects:m.objects.size,
      records:records.size, files:files.size,
      viewports:[...m.objects.values()].filter(o=>o.iface==='IDirect3DViewport3').length,
    });
  });
  const sample=(memory=false)=>worker.evaluate(memory=>{
    const {m,h}=alex, word=p=>m.u32[p>>>2], page=word(0x5e1854);
    const state=m.u8[0x71c340], book=state===0x29, prompt=book && Boolean(m.u8[0x5e17f0]);
    // The farm is visible during book animations. Wait for Alex's movement rule.
    const fixed=word(word(0x7f8560+17*4));
    const rule=word(fixed+0x99d4+8)-fixed;
    return {
      scene:h.lastFrame.scene, state, rule, frame:h.frameNumber,
      free:state===9 && (rule===0x1780 || rule===0x1678) && Boolean(word(0x5b65d4)),
      ready:book && !word(0x5e17a8) && m.i32[0x5e17a0>>>2]===-1 && !word(0x5e1830),
      canClose:book && Boolean(m.u8[word(0x71c2a8)+24]),
      enabled:book && Boolean(m.u8[word(0x71c2ac)+24]),
      destination:book && page ? m.cstr(page+0x94) : null,
      choice:prompt ? m.cstr(word(0x5e1794)+0x2c) : null,
      heap:memory ? self.travelMemory() : undefined,
    };
  },memory);
  async function until(label, predicate, timeout=30000){
    const end=Date.now()+timeout;
    for(;;){
      const reading=await sample();
      if(predicate(reading))return reading;
      assert.ok(Date.now()<end, label+' timed out '+JSON.stringify(reading));
      await page.waitForTimeout(80);
    }
  }
  async function press(input,value=1){
    await page.evaluate(([input,value])=>window.movePad(input,value),[input,value]);
    await page.waitForTimeout(150);
    await page.evaluate(input=>window.movePad(input,0),input);
    await page.waitForTimeout(220);
  }
  const saveReport=()=>fs.writeFile(out+'/checks.json',JSON.stringify(report,null,2)+'\n');
  async function record(leg,expected){
    await page.waitForTimeout(800);
    const {scene,free,frame,heap}=await sample(true);
    assert.ok(free && scene===expected, 'Unsettled landing at '+expected);
    report.landings.push({leg,scene,frame,heap});
    console.log(leg,scene,frame,heap.bytesInUse,heap.lowBump,heap.records,heap.files,heap.viewports);
    await saveReport();
    assert.equal(heap.memoryBytes,256*1024*1024);
    assert.equal(heap.limit,heap.memoryBytes);
    assert.equal(heap.base,40*1024*1024);
  }
  const book=0, select=2, confirm=3;
  const pages=['envir_maison_lac','labyrinth','env_poulailler','env_etable','env_ecurie'];
  const [lake,maze,coop,barn,stable]=pages;
  for(const key of ['Enter','ArrowDown','Enter']){
    await page.keyboard.press(key,{delay:130});
    await page.waitForTimeout(600);
  }
  await until('lake',s=>s.scene===lake && s.free,45000);
  await record(0,lake);
  // A new save first introduces the book with travel disabled.
  await press(book);
  await until('guided book',s=>s.ready && s.canClose,90000);
  await press(book);
  await until('close guided book',s=>s.free && s.scene===lake,60000);
  async function travel(leg,desired){
    await page.waitForTimeout(800);
    await press(book);
    const start=await until('open book '+leg,s=>s.ready && s.enabled,90000);
    const direction=pages.indexOf(desired)-pages.indexOf(start.destination);
    assert.equal(Math.abs(direction),1,'Unexpected book page '+start.destination+' for '+desired);
    await press('horizontal',direction);
    await until('turn to '+desired,s=>s.ready && s.destination===desired);
    await page.waitForTimeout(200);
    await press(select);
    const prompt=await until('travel prompt',s=>s.choice);
    await press('horizontal',-1);
    await until('yes',s=>s.choice && s.choice!==prompt.choice);
    await press(confirm);
    const end=Date.now()+60000;
    for(;;){
      const s=await sample();
      if(s.free && s.scene===desired)break;
      assert.ok(Date.now()<end,'Arrival timed out '+JSON.stringify(s));
      if(await page.locator('#skip').isVisible())await press(select);
      await page.waitForTimeout(100);
    }
    await record(leg,desired);
  }
  // Alternate identical pairs before exercising larger scenes whose first
  // visit legitimately raises the high-water mark of the object pools.
  const detour=[coop,barn,stable,barn,coop,maze,lake];
  const repeated=trips>=14 ? trips-detour.length-(trips%2) : trips;
  for(let leg=1;leg<=trips;leg++){
    const desired=detour[leg-repeated-1] ?? (leg%2 ? maze : lake);
    await travel(leg,desired);
  }
  report.errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  report.comparisons=[];
  for(const scene of [lake,maze]){
    const visits=report.landings.filter(v=>v.scene===scene && v.leg>=3 && v.leg<=repeated);
    const first=visits[0].heap, last=visits.at(-1).heap;
    const delta={};
    for(const key of ['bytesInUse','lowBump','records','files','viewports','objects','highWater']){
      delta[key]=last[key]-first[key];
    }
    report.comparisons.push({scene,visits:visits.length,delta});
  }
  await saveReport();
  assert.deepEqual(report.errors,[]);
  for(const {scene,delta} of report.comparisons){
    console.log(scene,delta);
    for(const key of ['records','files','viewports','lowBump']){
      assert.ok(delta[key]<=0,scene+' grew '+key+' by '+delta[key]);
    }
    // A best-fit large block may absorb its small trailing fragment.
    assert.ok(delta.bytesInUse<=2048,scene+' live heap grew by '+delta.bytesInUse);
  }
} finally { await browser.close(); }
