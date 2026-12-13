// Exercise the decision points without downloading the game.
import assert from 'node:assert/strict';
import {installTravel} from '../../source/host/travel.js';
import {travelLayout,travelRanges} from '../../source/host/travel-ranges.js';
import {layoutHash,loadRanges} from '../../source/host/load-ranges.js';

assert.equal(travelLayout,layoutHash);
assert.deepEqual(Object.keys(travelRanges).sort(),Object.keys(loadRanges).sort());
for(const [locale,plans] of Object.entries(travelRanges)){
  assert.equal(Object.keys(plans).length,12);
  for(const [scene,ranges] of Object.entries(plans)){
    assert.equal(ranges.length%2,0);
    let last=-1,total=0;
    for(let i=0;i<ranges.length;i+=2){
      const start=ranges[i],count=ranges[i+1];
      assert.ok(Number.isInteger(start) && start>last && Number.isInteger(count) && count>0);
      last=start+count;total+=count;
    }
    assert.ok(total>0 && total<=384,locale+' '+scene+' exceeds cache');
  }
}
const lake='envir_maison_lac', maze='labyrinth';
const prompts=[],downloads=[];
const m={u8:{},u32:{},cstr:p=>strings[p] || ''};
const page=0x2000,choice=0x3000;
const strings={[page+0x94]:'Labyrinth',[choice+0x2c]:'default',0x5e1978:'Default'};
m.u32[0x5e1794>>>2]=choice;
m.u32[0x5e1854>>>2]=page;
const vfs={locale:'nl',preload(ranges){
  this.preloading=new AbortController();
  const done=Promise.resolve();
  downloads.push({ranges,signal:this.preloading.signal,done});
  return done;
}};
const h={vfs,lastFrame:{state:9,scene:lake}};
const book=()=>h.travel.frame({state:0x29,scene:lake});
const notify=loading=>prompts.push(loading);
installTravel(m,h,notify);
assert.equal(h.travel,undefined,'Unverified packs must stay on demand');
vfs.loadRanges=loadRanges.nl;
installTravel(m,h,notify);
book();
m.u8[0x5e17f0]=1;
book();
assert.equal(downloads.length,0,'Browsing or the default No must not fetch');
strings[choice+0x2c]='alternate';
book();book();
assert.equal(downloads.length,1);
assert.equal(downloads[0].ranges,travelRanges.nl.labyrinth);
strings[choice+0x2c]='default';
book();
assert.ok(downloads[0].signal.aborted);
strings[choice+0x2c]='alternate';
strings[page+0x94]=lake;
book();
assert.equal(downloads.length,1,'Same location closes the book without a load');
strings[page+0x94]=maze;
book();
m.u8[0x71c340]=5;
strings[0x71c341]=maze;
assert.equal(h.travel.load(),downloads[1].done);
assert.equal(h.travel.load(),undefined,'A second display lock must not start another load');
assert.equal(downloads.length,2);
h.travel.present();
assert.deepEqual(prompts,[true],'Prior map or loading page cleared the indicator');
m.u8[0x71c340]=9;
h.travel.present();
assert.deepEqual(prompts,[true]);
h.lastFrame={state:9,scene:maze};
h.travel.present();h.travel.present();
assert.deepEqual(prompts,[true,false]);
strings[0x71c341]='unknown';
assert.equal(h.travel.load(),undefined);
strings[0x71c341]='jardin';
await h.travel.load();
assert.equal(downloads[2].ranges,travelRanges.nl.jardin);
assert.equal(downloads.length,3);
console.log('Verified all 72 page lists, prompt cancellation, committed travel, direct entry and first-frame feedback.');
