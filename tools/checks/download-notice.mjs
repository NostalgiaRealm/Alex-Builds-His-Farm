// The waiting message and retry button in every language on phone and desktop
// sizes, and the controller button. Needs the local game server.
//   node tools/checks/download-notice.mjs [OUTPUT DIRECTORY]
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const url=process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/', out=process.argv[2];
const browser=await chromium.launch();
try {
  for(const [width,height] of [[360,640],[640,360],[1280,720]]){
    const page=await browser.newPage({viewport:{width,height}});
    await page.goto(url);
    const boxes=await page.evaluate(async()=>{
      const {DownloadNotice}=await import(new URL('src/web/download-notice.js',document.baseURI));
      const {languages}=await import(new URL('src/web/locale.js',document.baseURI));
      document.querySelector('#chooser').hidden=true;
      document.querySelector('#player').hidden=false;
      document.querySelector('#download').remove();
      const list=[];
      for(const [code,text] of Object.entries(languages)){
        const notice=new DownloadNotice(document.querySelector('#player'),()=>text);
        const fits=()=>{const r=notice.box.getBoundingClientRect();return r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight;};
        notice.show({state:'wait',seconds:30});
        const wait=[notice.message.textContent,fits(),notice.button.hidden];
        let retried=0;
        notice.show({state:'retry',file:'a42abea626df7cd423b8965261cf6f67eec05e7dd97d51fb906d3aafc8043f95.bin',status:503},()=>retried++);
        const ask=[notice.message.textContent,fits(),notice.button.getBoundingClientRect().height>=44,document.activeElement===notice.button];
        // One press retries once and never reaches the game, until released.
        const pad=[[1],[1],[0],[1]].map(buttons=>notice.pad(buttons.map(Boolean)));
        list.push({code,wait,ask,pad,retried,hidden:!notice.visible});
        if(code==='de')window.sample=notice;
        else notice.box.remove();
      }
      sample.show({state:'retry',file:'a42abea626df7cd423b8965261cf6f67eec05e7dd97d51fb906d3aafc8043f95.bin',status:503},()=>{});
      return list;
    });
    if(out)await page.screenshot({path:out+'/notice-'+width+'.png'});
    for(const b of boxes){
      assert.ok(b.wait[0].endsWith(' 30 s') && b.wait[1] && b.wait[2],JSON.stringify(b));
      assert.ok(b.ask[0].includes('(HTTP 503)') && b.ask.slice(1).every(Boolean),JSON.stringify(b));
      assert.deepEqual([b.pad,b.retried,b.hidden],[[true,true,false,false],1,true]);
    }
    await page.close();
  }
  console.log('The notice fits in six languages at three sizes. Button, focus and controller retry once.');
} finally { await browser.close(); }
