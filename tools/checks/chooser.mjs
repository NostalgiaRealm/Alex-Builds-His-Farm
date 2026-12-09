import {chromium} from 'playwright';
import fs from 'node:fs/promises';
const out='evidence/browser/chooser';await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required']});
try {
  const page=await browser.newPage({viewport:{width:1100,height:720}});
  const paths=[],errors=[];page.on('request',req=>paths.push(new URL(req.url()).pathname));page.on('pageerror',err=>errors.push(err.message));
  const result={browser:await browser.version()};
  await page.goto('http://127.0.0.1:4197/playmobil_alex');await page.reload();
  result.url=page.url();result.options=await page.locator('#options label').allTextContents();
  if(result.options.length!==6)throw Error('Missing language');
  result.beforePlay=paths.slice();
  if(paths.some(p=>/\/game\/|\/assets\/|\.mp4$/.test(p)))throw Error('Early game request');
  await page.screenshot({path:out+'/desktop.png'});
  await page.locator('input[value="nl"]').check({force:true});await page.locator('#play').click();
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.25);
  await page.keyboard.down('e');await page.waitForTimeout(600);await page.keyboard.up('e');
  if(await page.locator('video').isHidden())throw Error('Partial hold skipped');
  await page.keyboard.down('e');await page.waitForFunction(()=>document.querySelector('video').hidden,{},{timeout:5000});await page.keyboard.up('e');
  await page.waitForFunction(()=>window.performance.getEntriesByType('resource').length>0);
  await page.reload();result.suggested=await page.locator('input:checked').inputValue();
  if(result.suggested!=='nl'||!await page.locator('#chooser').isVisible())throw Error('Chooser did not return');
  await page.setViewportSize({width:360,height:800});await page.screenshot({path:out+'/mobile.png'});
  result.errors=errors;if(errors.length)throw Error(errors.join('\n'));
  await fs.writeFile(out+'/result.json',JSON.stringify(result,null,2)+'\n');console.log(result);
}finally{await browser.close();}
