import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

const url=new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug','');
const out=process.env.ALEX_CHECK_OUT || 'evidence/browser/mobile-layout';
const layouts=[
  {width:320,height:568},
  {width:280,height:653},
  {width:568,height:320},
  {width:640,height:280},
  {width:844,height:390,insets:{left:47,right:47,bottom:21}},
  {width:390,height:844,insets:{top:47,bottom:34}},
];
const browser=await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--autoplay-policy=no-user-gesture-required','--ignore-gpu-blocklist','--enable-gpu','--use-angle=gl','--ozone-platform=x11']});
const report={browser:await browser.version(),chooser:[],gameplay:[],errors:[],failures:[]};
await fs.mkdir(out,{recursive:true});
try {
  const context=await browser.newContext({hasTouch:true,isMobile:true,deviceScaleFactor:2,viewport:layouts[0]});
  const page=await context.newPage(), cdp=await context.newCDPSession(page);
  page.on('pageerror',error=>report.errors.push(error.message));
  async function rotate({width,height,insets={}}) {
    await page.setViewportSize({width,height});
    await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:0,bottom:0,left:0,right:0,...insets}});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }
  async function checkTargets(selector,{width,height,insets={}}) {
    const targets=await page.locator(selector).evaluateAll(elements=>elements.map(el=>{
      const r=el.getBoundingClientRect();
      const cx=r.x+r.width/2, cy=r.y+r.height/2;
      const hit=document.elementFromPoint(cx,cy);
      const range=document.createRange();range.selectNodeContents(el);
      const text=range.getBoundingClientRect();
      return {id:el.id || el.textContent.trim(),x:r.x,y:r.y,right:r.right,bottom:r.bottom,
        width:r.width,height:r.height,hit:hit===el || el.contains(hit),
        textFits:text.left>=r.x-1 && text.right<=r.right+1};
    }));
    for(const t of targets){
      if(t.x<(insets.left||0)-1 || t.y<(insets.top||0)-1 || t.right>width-(insets.right||0)+1 ||
         t.bottom>height-(insets.bottom||0)+1 || t.width<44 || t.height<44 || !t.hit || !t.textFits)
        report.failures.push({width,height,target:t});
    }
    return targets;
  }
  await page.goto(url.href);
  for(const layout of layouts){
    await rotate(layout);
    const languages=await page.locator('#options input').evaluateAll(inputs=>inputs.map(i=>i.value));
    for(const locale of languages){
      await page.locator('#options input[value="'+locale+'"] + span').tap();
      await page.evaluate(()=>window.scrollTo(0,0));
      const targets=await checkTargets('.language span,#play',layout);
      report.chooser.push({locale,width:layout.width,height:layout.height,playBottom:targets.at(-1).bottom});
    }
  }
  await page.locator('#options input[value="pt-BR"] + span').tap();
  await page.locator('#play').tap();
  await page.locator('#skip').tap();
  await page.waitForFunction(()=>window.alexDiagnostics?.traces.some(t=>t.scene==='bkgd' && t.state===9),null,{timeout:90000});
  for(const layout of layouts){
    await rotate(layout);
    const targets=await checkTargets('#toolbar button:not([hidden]),#touch button,#stick',layout);
    assert.ok(targets.some(t=>t.id==='select'));
    const stick=await page.locator('#stick').evaluate(el=>{
      const base=el.getBoundingClientRect(), knob=el.querySelector('.stick-knob').getBoundingClientRect();
      const cx=base.x+base.width/2, cy=base.y+base.height/2;
      const targets=[[0,0],[-.44,0],[.44,0],[0,-.44],[0,.44]];
      return {
        diameter:base.width, height:base.height, knobDiameter:knob.width,
        centerOffset:Math.hypot(knob.x+knob.width/2-cx,knob.y+knob.height/2-cy),
        radius:getComputedStyle(el).borderRadius,
        allDirectionsHit:targets.every(([x,y])=>el.contains(document.elementFromPoint(cx+x*base.width,cy+y*base.height))),
        actionClearance:document.querySelector('.actions').getBoundingClientRect().left-base.right,
      };
    });
    assert.ok(stick.diameter>=120 && stick.diameter<=190 && Math.abs(stick.height-stick.diameter)<1);
    assert.equal(stick.radius,'50%');
    assert.ok(stick.centerOffset<1 && stick.knobDiameter>=44 && stick.allDirectionsHit && stick.actionClearance>=4);
    report.gameplay.push({width:layout.width,height:layout.height,targets,stick});
  }

  // At this height the dialog must scroll to reveal its footer. Use a finger
  // swipe so the tap on Apply does not rely on Playwright scrolling it first.
  await rotate({width:640,height:224});
  await page.locator('#settings').tap();
  const panel=page.locator('#panel'), box=await panel.boundingBox();
  const x=box.x+8, y=box.y+box.height-12;
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  for(let i=1;i<=12;i++){
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-i*12}]});
    await page.waitForTimeout(20);
  }
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await page.waitForFunction(()=>document.querySelector('#apply').getBoundingClientRect().bottom<=document.querySelector('#panel').getBoundingClientRect().bottom);
  report.dialogScroll=await panel.evaluate(el=>el.scrollTop);
  await page.locator('#apply').tap();
  assert.ok(!await panel.isVisible());

  const fullscreen=page.locator('#fullscreen');
  assert.ok(await fullscreen.isVisible());
  await fullscreen.tap();await page.waitForFunction(()=>Boolean(document.fullscreenElement));
  await fullscreen.tap();await page.waitForFunction(()=>!document.fullscreenElement);
  await context.close();

  // Serve the same page with a real browser permission policy prohibiting
  // fullscreen, as when a game is embedded without the fullscreen permission.
  const blocked=await browser.newPage({hasTouch:true,isMobile:true,viewport:layouts[0]});
  blocked.on('pageerror',error=>report.errors.push(error.message));
  await blocked.route(url.href,async route=>{
    const response=await route.fetch();
    await route.fulfill({response,headers:{...response.headers(),'permissions-policy':'fullscreen=()'}});
  });
  await blocked.goto(url.href);await blocked.locator('#play').tap();
  report.fullscreenPolicy=await blocked.evaluate(()=>({enabled:document.fullscreenEnabled,visible:document.querySelector('#fullscreen').getClientRects().length>0}));
  if(report.fullscreenPolicy.enabled || report.fullscreenPolicy.visible) report.failures.push(report.fullscreenPolicy);
  assert.deepEqual(report.failures,[],'A mobile touch target was clipped, obscured, unsupported or too small');
  assert.deepEqual(report.errors,[]);
  report.passed=true;
  console.log('Verified six languages and six phone layouts, the circular stick, the display dialog and fullscreen availability.');
} finally {
  await fs.writeFile(path.join(out,'result.json'),JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
