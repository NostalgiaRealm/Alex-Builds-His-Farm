import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

// A fresh English game goes through the retail start menu, name entry,
// introduction and first interactive lake scene. Resize the same session
// so transient layout state cannot be hidden by a fresh native startup.
const url = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug', '');
const out = process.env.ALEX_CHECK_OUT || 'evidence/browser/scene-framing';
// --record-baseline also works against releases that predate responsive menus.
const baselineOnly = process.argv.includes('--record-baseline');
const referenceDirectory = process.env.ALEX_FRAMING_BASELINE;
const sizes = [
  {id:'standard', width:800, height:600},
  {id:'wide', width:960, height:540},
  {id:'ultrawide', width:1008, height:432},
  {id:'portrait', width:432, height:720},
  {id:'restored', width:800, height:600},
];
const browser = await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--autoplay-policy=no-user-gesture-required','--ignore-gpu-blocklist','--enable-gpu','--use-angle=gl','--ozone-platform=x11']});
const report = {browser:await browser.version(), url:url.href, locale:'en', samples:[], errors:[]};
await fs.mkdir(out, {recursive:true});
try {
  const page = await browser.newPage({viewport:{width:800,height:600}, deviceScaleFactor:1});
  const analysis = await browser.newPage();
  const baseline = referenceDirectory && JSON.parse(await fs.readFile(path.join(referenceDirectory,'scene-framing.json'),'utf8'));
  const references = {};
  const wide = sizes.find(size=>size.id==='wide');
  async function checkGeometry(item,png) {
    const {scene,size,width,height,image,points} = item;
    // The safe controls stay on the original 640 x 480 grid. In the intro,
    // map through the visible 640 x 360 picture within that grid instead.
    const pictureH=scene==='intro' && !baselineOnly ? 360 : 480;
    const scale=Math.min(width/640,height/pictureH);
    const w=Math.round(640*scale), h=Math.round(480*scale);
    const x=Math.floor((width-w)/2), y=Math.floor((height-h)/2);
    for (const point of points) {
      const expectedX=(point.client.x-x)*640/w, expectedY=(point.client.y-y)*480/h;
      assert.ok(Math.abs(point.guest.x-expectedX)<=1 && Math.abs(point.guest.y-expectedY)<=1,
        scene+' '+size+' pointer is out of register with the authored coordinates');
    }
    if (scene==='notebook' && !baselineOnly && image.outerLit!==null) {
      assert.ok(image.outerLit>0.95 && image.outerGreen>0.95 && image.outerColors>32,
        'Notebook '+size+' lacks the textured green surround');
    }
    if (scene==='menu' || scene==='notebook') {
      let reference = references[scene];
      if (!reference) {
        const standard = path.join(referenceDirectory || out, scene+'-standard.png');
        // The arrival at a non-4:3 scene can precede its reference capture.
        if (!referenceDirectory && size==='arrival-wide') return;
        reference = references[scene] = (await fs.readFile(standard)).toString('base64');
      }
      const differences = await analysis.evaluate(async ({reference,shot,box,scene})=>{
        // Compare fixed signage and the page in native coordinates. Each patch
        // covers a different part of the retail layout, so a stretch or shifted
        // center cannot pass by preserving a single anchor point.
        async function pixels(png,crop) {
          const image = await createImageBitmap(await (await fetch('data:image/png;base64,'+png)).blob());
          const surface = new OffscreenCanvas(320,240), ctx=surface.getContext('2d');
          ctx.drawImage(image,crop.x,crop.y,crop.width,crop.height,0,0,320,240);
          return ctx.getImageData(0,0,320,240).data;
        }
        const original = await pixels(reference,{x:0,y:0,width:800,height:600});
        const current = await pixels(shot,box);
        const patches = scene==='menu' ? [['play',40,45,91,67],['credits',169,43,229,62],['options',226,76,293,99]]
          : [['title',77,18,181,45],['slots',52,80,208,184],['return',220,213,268,232]];
        return Object.fromEntries(patches.map(([name,x0,y0,x1,y1])=>{
          let absolute=0;
          for(let y=y0;y<y1;y++) for(let x=x0;x<x1;x++) {
            const offset=(y*320+x)*4;
            for(let c=0;c<3;c++) absolute+=Math.abs(original[offset+c]-current[offset+c]);
          }
          return [name,Number((absolute/(3*(x1-x0)*(y1-y0))).toFixed(2))];
        }));
      },{reference,shot:png,box:image.reference4x3,scene});
      item.anchorMeanAbsoluteError=differences;
      for(const [anchor,error] of Object.entries(differences))
        assert.ok(error < 18,scene+' '+size+' '+anchor+' shifted or changed proportions (color error '+error+' / 255)');
    }
    if (scene==='lake') {
      const originalAspect=640/480, actualAspect=width/height;
      const expected=Math.max(originalAspect/actualAspect,actualAspect/originalAspect);
      assert.ok(Math.abs(expected-item.state.view.worldProjectionScale)<0.001,'Lake projection did not update after '+size+' resize');
      assert.ok(image.centerLit>0.5 && (image.outerLit===null || image.outerLit>0.5),'Lake failed to fill '+size);
      return;
    }
    if (scene==='intro' && !baselineOnly) {
      // The original story shows a 640 x 360 picture centered inside its
      // 640 x 480 frame. Measure the picture, independently of diagnostics.
      const fit=Math.min(width/640,height/360);
      const left=(width-640*fit)/2, top=width<height ? 0 : (height-360*fit)/2;
      const expected={left,top,right:width-left-1,bottom:height-top-1};
      item.expectedStoryBounds=expected;
      if(width<height){
        const expansion=(640/480)/(width/height);
        assert.ok(Math.abs(item.state.view.worldProjectionScale-expansion)<0.001,
          'Portrait story camera did not open vertically');
        assert.ok(image.outerLit>0.8 && image.outerBlack<0.015,
          'Portrait intro still has empty margins or internal black bars');
      }
      for(const edge of Object.keys(expected))
        assert.ok(Math.abs(image.litBounds[edge]-expected[edge])<=8,'Introduction '+size+' incorrect '+edge+' edge');
    }
    if (scene==='intro' && referenceDirectory && !baselineOnly) {
      // Both builds run the same moving shot. Normalize just the picture;
      // retaining its outer rectangle alone would also accept a cropped shot.
      const original=(await fs.readFile(path.join(referenceDirectory,item.file))).toString('base64');
      item.storyPictureError=await analysis.evaluate(async ({reference,current,width,height})=>{
        async function pixels(png,nativeHeight) {
          const image=await createImageBitmap(await (await fetch('data:image/png;base64,'+png)).blob());
          const ratio=Math.min(width/640,height/nativeHeight);
          const w=640*ratio,h=360*ratio;
          const ctx=new OffscreenCanvas(160,90).getContext('2d');
          ctx.drawImage(image,(width-w)/2,(height-h)/2,w,h,0,0,160,90);
          return ctx.getImageData(0,0,160,90).data;
        }
        const original=await pixels(reference,480), displayed=await pixels(current,360);
        let total=0;
        for(let i=0;i<original.length;i+=4) {
          for(let channel=0;channel<3;channel++) total+=Math.abs(original[i+channel]-displayed[i+channel]);
        }
        return Number((total/(160*90*3)).toFixed(2));
      },{reference:original,current:png,width,height});
      assert.ok(item.storyPictureError<28,'Normalized '+size+' story shot differs from the original picture');
    }
    if (scene==='menu' && !baselineOnly && image.outerLit!==null) {
      assert.ok(image.outerLit>0.25,'The '+size+' menu still has empty bands');
      assert.ok(image.outerBlack<0.015,'The '+size+' menu shows missing sky or empty geometry ('+(100*image.outerBlack).toFixed(2)+'% pure black in the outer area)');
    }
  }
  page.on('pageerror', error => report.errors.push(String(error)));
  await page.goto(url.href);
  await page.locator('input[value="en"]').check({force:true});
  await page.locator('#play').click();
  await page.locator('#skip').click();
  await page.waitForFunction(()=>alexDiagnostics.traces.some(f=>f.scene==='bkgd' && f.state===9 && f.native?.[4846080]>30), undefined, {timeout:90000});
  const worker = page.workers()[0];
  const waitFrames = (count, dimensions) => worker.evaluate(async ({count,dimensions}) => {
    const graphics = alex.h.graphics;
    const deadline = performance.now() + Math.max(12000,count*300);
    let first;
    while (performance.now() < deadline) {
      if (!dimensions || (graphics.width===dimensions.width && graphics.height===dimensions.height)) {
        first ??= graphics.frames;
        if (graphics.frames - first >= count) return;
      }
      await new Promise(resolve=>setTimeout(resolve,15));
    }
    throw Error('Game did not present fresh frames at '+JSON.stringify(dimensions));
  }, {count,dimensions});
  async function press(key) {
    await page.keyboard.down(key);
    try { await waitFrames(4); } finally { await page.keyboard.up(key); }
    await waitFrames(3);
  }
  async function sample(scene, size) {
    const {id,width,height} = size;
    await page.setViewportSize({width,height});
    await waitFrames(4, {width,height});
    const points = [];
    for (const [x,y] of [[0.35,0.40],[0.65,0.60]]) {
      const client = {x:Math.round(width*x), y:Math.round(height*y)};
      await page.mouse.move(client.x,client.y);
      await waitFrames(1);
      const guest = await worker.evaluate(()=>({x:alex.h.mouse.x,y:alex.h.mouse.y}));
      assert.ok(Number.isFinite(guest.x) && Number.isFinite(guest.y), 'Retail pointer coordinates missing');
      points.push({client,guest});
    }
    const state = await worker.evaluate(()=>{
      const {m,h}=alex, g=h.graphics;
      return {scene:m.cstr(0x71c341).toLowerCase(),motor:m.u8[0x71c340],name:m.cstr(0x5e1c48),
        frame:h.frameNumber,world:g.world,view:g.dimensions()};
    });
    const expectedScene = {menu:'bkgd',notebook:'bkgd',intro:'env_intro',lake:'envir_maison_lac'}[scene];
    assert.equal(state.scene,expectedScene);
    assert.equal(state.motor,scene==='notebook' ? 20 : 9);
    const file = scene+'-'+id+'.png';
    // These are the game's pixels as composed by the browser. Hide HTML
    // controls for this screenshot only so toolbar icons do not look like
    // game artwork when measuring the outer bands.
    const screenshot = await page.screenshot({path:path.join(out,file),style:'#toolbar,#touch,#skip,#status { visibility:hidden !important; }'});
    const png=screenshot.toString('base64');
    const image = await analysis.evaluate(async ({png,width,height})=>{
      const blob = await (await fetch('data:image/png;base64,'+png)).blob();
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width!==width || bitmap.height!==height) throw Error('Unexpected screenshot size');
      const canvas = new OffscreenCanvas(width,height);
      const ctx = canvas.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(bitmap,0,0);
      const data = ctx.getImageData(0,0,width,height).data;
      const ratio = Math.min(width/640,height/480);
      const w = Math.round(640*ratio), h = Math.round(480*ratio);
      const box = {x:Math.floor((width-w)/2), y:Math.floor((height-h)/2),width:w,height:h};

      // Independent pixel measurement, with a threshold above the page's
      // dark fallback background. Sample every fourth pixel in both axes.
      const outerColors=new Set();
      let outer=0, outerColored=0, outerBlack=0, outerGreen=0, inner=0, innerColored=0;
      let left=width, right=-1, top=height, bottom=-1;
      for (let y=2;y<height;y+=4) for (let x=2;x<width;x+=4) {
        const inside = x>=box.x && x<box.x+w && y>=box.y && y<box.y+h;
        const k=(y*width+x)*4, red=data[k], green=data[k+1], blue=data[k+2];
        const level=Math.max(red,green,blue);
        const lit=level>32;
        if (inside) { ++inner; if (lit) ++innerColored; }
        else {
          ++outer;
          if (lit) ++outerColored;
          if (level===0) ++outerBlack;
          if (green>red && green>blue) ++outerGreen;
          outerColors.add((red<<16) | (green<<8) | blue);
        }
        if (lit) { left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y); }
      }
      return {reference4x3:box,litBounds:{left,top,right,bottom},centerLit:innerColored/inner,
        outerLit:outer ? outerColored/outer : null,outerBlack:outer ? outerBlack/outer : null,
        outerGreen:outer ? outerGreen/outer : null,outerColors:outerColors.size};
    },{png,width,height});
    console.log(scene,id,'outer',image.outerLit?.toFixed(3) ?? 'n/a','center',image.centerLit.toFixed(3),state.view.worldProjectionScale);
    const item = {scene,size:id,width,height,file,state,image,points};
    if (baseline) {
      const original=baseline.samples.find(sample=>sample.scene===scene && sample.size===id);
      assert.ok(original,scene+' '+id+' missing from comparison run');
      item.previous={litBounds:original.image.litBounds,outerLit:original.image.outerLit,
        outerBlack:original.image.outerBlack,worldProjectionScale:original.state.view.worldProjectionScale};
    }
    report.samples.push(item);
    await checkGeometry(item,png);
  }
  async function sampleSizes(scene) {
    // Capture the first frame series on the existing wide framebuffer before
    // changing sizes. A newly allocated target would hide stale scene margins.
    if (scene!=='menu') await sample(scene,{...wide,id:'arrival-wide'});
    for (const size of sizes) await sample(scene,size);
    await page.setViewportSize({width:wide.width,height:wide.height});
    await waitFrames(4,wide);
  }
  await sampleSizes('menu');
  await press('Enter');
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.editing===true, undefined, {timeout:20000});
  for (const key of 'alex') await press(key);
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.name==='alex', undefined, {timeout:12000});
  await sampleSizes('notebook');
  await press('Enter');
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.scene==='env_intro' && alexDiagnostics.traces.at(-1)?.state===9, undefined, {timeout:60000});
  await page.locator('#skip').waitFor({state:'visible'});
  await waitFrames(75); // Let the retail fade finish before measuring picture extents.
  await sampleSizes('intro');
  await page.locator('#skip').click();
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.scene==='envir_maison_lac' && alexDiagnostics.traces.at(-1)?.state===9, undefined, {timeout:60000});
  await page.locator('#skip').waitFor({state:'visible'});
  await page.locator('#skip').click();
  await page.locator('#skip').waitFor({state:'hidden',timeout:15000});
  await sampleSizes('lake');
  await press('Space');
  await page.waitForFunction(()=>alexDiagnostics.reads.some(r=>r.path.toLowerCase().includes('alxxxx07')), undefined, {timeout:20000});
  report.lakeVoice = await page.evaluate(()=>alexDiagnostics.reads.find(r=>r.path.toLowerCase().includes('alxxxx07')).path);
  report.errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
  assert.deepEqual(report.errors,[]);
  report.passed = true;
} finally {
  await fs.writeFile(path.join(out,'scene-framing.json'),JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
