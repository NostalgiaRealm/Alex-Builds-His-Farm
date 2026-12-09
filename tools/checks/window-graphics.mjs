import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';

const url=new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug','');
const browser=await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--enable-gpu','--use-angle=gl','--ignore-gpu-blocklist']});
const report={browser:await browser.version(), runs:[], errors:[]};
try {
  const page=await browser.newPage({viewport:{width:393,height:852},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  page.on('pageerror',err=>report.errors.push(String(err)));
  // Exercise the real page renderer in a browser without transferable canvases.
  await page.addInitScript(()=>Object.defineProperty(HTMLCanvasElement.prototype,'transferControlToOffscreen',{value:undefined}));
  await page.goto(url.href);
  for (const locale of ['nl','en','nl']) {
    await page.locator('input[value="'+locale+'"]').check({force:true});
    await page.locator('#play').tap();
    await page.locator('#skip').tap();
    await page.waitForFunction(()=>alexDiagnostics.traces.some(f=>f.scene==='bkgd' && f.state===9 && f.native?.[4846080]>30)
      && alexDiagnostics.pcmFrames>0,null,{timeout:90000});
    const frame=page.frames().find(f=>f.url().endsWith('/engine-frame.html'));
    assert.ok(frame,'Game did not create its page rendering context');
    const data=await frame.evaluate(async()=>{
      const vfs=alex.h.vfs;
      const actual=vfs.readPage(0);
      const response=await fetch(new URL(vfs.index.chunks[0],vfs.baseURL),{headers:{Range:'bytes=0-'+(actual.length-1)}});
      const original=new Uint8Array(await response.arrayBuffer());
      const marker='gamedata/window-test.sav';
      const saved=vfs.read(marker);
      if(vfs.locale==='nl' && !saved)vfs.write(marker,Uint8Array.of(12,85,191));
      return {locale:vfs.locale,bytes:actual.length,matched:actual.length===original.length && actual.every((b,i)=>b===original[i]),
        saved:saved && Array.from(saved),size:[alex.h.graphics.width,alex.h.graphics.height],presents:alex.h.graphics.frames};
    });
    report.runs.push(data);
    assert.ok(data.matched && data.bytes===128*1024 && data.presents>0);
    if(report.runs.length===3)assert.deepEqual(data.saved,[12,85,191]);
    else assert.equal(data.saved,null);
    await page.locator('#use').tap();
    await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.editing);
    await page.setViewportSize({width:852,height:393});
    await page.waitForFunction(()=>alexDiagnostics.graphics.width===1704 && alexDiagnostics.graphics.height===786);
    assert.deepEqual(await page.evaluate(()=>alexDiagnostics.errors),[]);
    await page.locator('#switch').tap();
    await page.locator('#chooser').waitFor();
    assert.equal(page.frames().length,1);
    await page.setViewportSize({width:393,height:852});
  }
  assert.deepEqual(report.errors,[]);
  report.passed=true;
  console.log(JSON.stringify(report));
} finally {
  if(process.env.ALEX_CHECK_OUT)await fs.writeFile(process.env.ALEX_CHECK_OUT,JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
