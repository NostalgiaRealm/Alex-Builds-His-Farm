import {chromium} from 'playwright';
import fs from 'node:fs/promises';
const out='evidence/browser/movie';
await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',args:['--autoplay-policy=no-user-gesture-required','--enable-gpu','--use-angle=gl','--ozone-platform=x11','--ignore-gpu-blocklist']});
try {
  const page=await browser.newPage();
  await page.goto((process.env.ALEX_URL||'http://127.0.0.1:4197/playmobil_alex/')+'?debug');
  const requests=[];page.on('request',req=>requests.push(req.url()));
  await page.locator('#play').click();
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.08);
  const result=await page.evaluate(async()=>{
    const video=document.querySelector('video');
    const recorded=video.captureStream();
    const recorder=new MediaRecorder(new MediaStream(recorded.getAudioTracks()));
    const start=video.currentTime;
    const chunks=[];
    const done=new Promise(resolve=>{recorder.onstop=resolve;});
    recorder.ondataavailable=event=>chunks.push(event.data);
    recorder.start();
    await new Promise(resolve=>video.addEventListener('ended',resolve,{once:true}));
    if(recorder.state!=='inactive')recorder.stop();
    await done;
    return {start,duration:video.duration,bytes:Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))};
  });
  await fs.writeFile(out+'/logo.webm',Buffer.from(result.bytes));delete result.bytes;
  await page.waitForFunction(()=>window.alexDiagnostics.scene==='bkgd',{},{timeout:90000});
  result.nextScene=await page.evaluate(()=>window.alexDiagnostics.scene);
  result.movieRequests=requests.filter(u=>u.includes('logo.mp4'));
  result.browser=await browser.version();
  await fs.writeFile(out+'/natural.json',JSON.stringify(result,null,2)+'\n');
} finally {await browser.close();}
