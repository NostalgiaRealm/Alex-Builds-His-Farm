// Exercise original construction scripts in disposable profiles. Only the
// first-map name changes. Movement, carrying, collisions and scoring are live.
import {chromium} from 'playwright';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

import {enterActivity} from './late-gameplay.mjs';
import {expectTouchContext} from './touch-context.mjs';

const routes={
  env_etable:{approach:[2,-29],carry:[[-2,-43],[10.5,-45]]},
  env_ecurie:{carry:[[-22,-8],[-33,-7]]},
  env_poulailler:{carry:[[14,-13],[-2,-14]]},
};
const finish=process.argv.includes('--finish');
if(finish)assert.equal(process.argv[2],'env_poulailler','Full route is for the chicken coop');
const maps=process.argv[2]?[process.argv[2]]:Object.keys(routes);
const devices=process.argv[3]?[process.argv[3]]:['controller','touch'];
const browser=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',
  args:['--mute-audio','--autoplay-policy=no-user-gesture-required','--ignore-gpu-blocklist',
    '--enable-gpu','--use-angle=gl','--ozone-platform=x11']});

function constructionState(){
  const {m}=self.alex;
  const word=p=>m.u32[p>>>2], fl=p=>m.f32[p>>>2];
  const player=word(word(0x71c328)+0x24);
  const pos=mat=>[1,2,3].map(i=>m.u8[mat]&128?fl(mat+4*i):m.view.getInt16(mat+2*i,true)/512);
  const building=word(0x6e3f38),pieces=[];
  if(building)for(let p=word(building+4);p && pieces.length<30;p=word(p)){
    pieces.push({p,at:pos(word(word(p+4)+32)),to:pos(p+16),floor:m.u8[p+109],slot:word(p+104),valid:m.u8[p+108]});
  }
  return {x:fl(player+4),y:fl(player+8),angle:Math.atan2(-fl(player+32),-fl(player+28)),
    motor:m.u8[0x71c340],building,held:word(0x6e3f3c),pick:word(0x6e3f48),drop:word(0x6e3f4c),dist:fl(0x6e3f50),
    floor:m.u8[0x6e3f58],pieces};
}

async function check(map,device){
  assert(routes[map]&&['controller','touch'].includes(device));
  const touchMode=device==='touch', route=routes[map];
  const page=await browser.newPage({viewport:{width:640,height:360},hasTouch:touchMode,isMobile:touchMode});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  const out='work/late-construction/'+map+'-'+device+(finish?'-finish':'');
  await fs.mkdir(out,{recursive:true});
  const shot=name=>page.screenshot({path:out+'/'+name+'.png'});
  const wait=ms=>page.waitForTimeout(ms);
  const visible=id=>page.locator('#'+id).waitFor({state:'visible',timeout:20000});
  let move, action;
  const press=async id=>{
    if(touchMode||id==='skip')await visible(id);
    await action(id,{select:2,skip:2,use:3,escape:1}[id]);
    await wait(350);
  };
  const obs=()=>page.workers()[0].evaluate(constructionState);
  const until=async (test,msg,ms=12000)=>{
    const start=Date.now();
    let state;
    do{
      state=await obs();
      if(test(state))return state;
      await wait(80);
    }while(Date.now()-start<ms);
    throw Error(msg+' '+JSON.stringify(state));
  };
  async function go(tx,ty,done=()=>false,radius=1){
    const limit=Date.now()+27000;
    let previous='',stuckAt=Date.now(),last=await obs();
    const turn=async(x,y)=>{
      const dir=x+','+y;
      if(dir===previous)return;
      await move(x,y);
      previous=dir;
    };
    try {
      while(Date.now()<limit){
        const o=await obs(), dx=tx-o.x,dy=ty-o.y;
        if(done(o)||Math.hypot(dx,dy)<radius)break;
        const delta=Math.atan2(dy,dx)-o.angle;
        const diff=Math.atan2(Math.sin(delta),Math.cos(delta));
        if(Math.abs(diff)>.17) {
          await turn(-Math.sign(diff),0);
          stuckAt=Date.now();last=o;
        } else {
          await turn(0,-1);
          if(Math.hypot(last.x-o.x,last.y-o.y)>.3){stuckAt=Date.now();last=o;}
          if(Date.now()-stuckAt>1100)break;
        }
        await wait(45);
      }
    } finally {await turn(0,0);}
    await wait(220);
  }
  try {
    ({action,move}=await enterActivity(page,'E'+map.slice(1),touchMode));
    const selectable=async()=>{
      if(touchMode)await visible('select');
      await wait(1000);
    };
    await press('skip');
    await selectable();
    await press('escape');
    await until(o=>o.motor===16,'pause',4000);
    await wait(600);await shot('pause');
    assert.ok(await page.workers()[0].evaluate(()=>alex.h.graphics.worldScale>1),'pause projection');
    await press('use');await until(o=>o.motor===9,'resume',4000);
    await selectable();await press('select');
    await until(o=>o.motor===17,'difficulty');
    if(touchMode)await expectTouchContext(page,'difficulty',['stick','use','escape']);
    await wait(550);await shot('difficulty');
    assert.ok(await page.workers()[0].evaluate(()=>alex.h.graphics.worldScale>1),'difficulty projection');

    await press('escape');await until(o=>o.motor===9,'Back from difficulty',4000);
    await selectable();await press('select');
    await until(o=>o.motor===17,'reopen difficulty');
    await wait(800);await press('use');await press('skip');
    await selectable();
    await until(o=>o.building && o.pieces.length,'construction');
    if(touchMode)await expectTouchContext(page,'builder',['stick','escape','shift','select']);
    assert.equal(await page.locator('#player').getAttribute('data-activity'),'construction');
    for(const width of [480,640,800]){
      await page.setViewportSize({width,height:360});await wait(360);
      await shot('build-'+width);
      const boxes=await page.evaluate(()=>['toolbar','escape','shift','select','stick'].map(id=>{
        const {x,y,right,bottom}=document.getElementById(id).getBoundingClientRect();
        return {id,x,y,right,bottom};
      }));
      const start=width/2+192,end=width/2+240;
      for(const b of boxes){
        assert.ok(b.right<=start||b.x>=end||b.y>=240,'lamp overlap '+JSON.stringify(b));
      }
    }
    if(route.approach)await go(...route.approach,o=>!!o.pick);
    const {pick}=await until(o=>o.pick,'loose piece',2500);
    await press('select');
    await until(o=>o.held===pick,'pick up',3500);
    await wait(900);await shot('carrying');
    if(map==='env_etable'){
      // The near wall looks like a plausible fit. The game must reject it
      // without credit, then let the player pick up the same piece again.
      const wrong=o=>o.drop && o.drop!==pick+12 && o.dist<6;
      if(!wrong(await obs()))await go(3,-30,wrong);
      await until(wrong,'mismatched slot',2500);
      await press('select');
      await until(o=>!o.held && !o.pieces.some(p=>p.valid),'mismatch',3000);
      await wait(950);
      await until(o=>o.pick===pick,'recover piece',3000);
      await press('select');
      await until(o=>o.held===pick,'second pickup',3500);
    }
    const target=o=>o.held===pick&&o.drop===pick+12&&o.dist<7;
    for(const [x,y] of route.carry){
      await go(x,y,target);
      if(target(await obs()))break;
    }
    await until(target,'aligned slot',2000);
    await press('select');
    const placed=await until(o=>!o.held && o.pieces.some(p=>p.p===pick&&p.slot===pick&&p.valid),'correct placement',3500);
    const piece=placed.pieces.find(p=>p.p===pick);
    await wait(950);await shot('placed');
    assert.deepEqual(piece.at,piece.to);
    if(finish){
      // Walk around the completed walls. The final roof is on the next
      // floor and cannot be placed until all four ground pieces are credited.
      const steps=[
        [1,[[6,-13]],[[4,-16],[-13,-16],[-13,7]]],
        [3,[],[[-13,11],[13,11],[14,2]]],
        [4,[[11,13]],[[15,11],[15,-10],[7,-12]]],
        [2,[],[]],
      ];
      for(const [index,approach,carry] of steps){
        const part=placed.pieces[index];
        const ready=o=>o.pick===part.p;
        for(const [x,y] of [...approach,part.at]){
          if(ready(await obs()))break;
          await go(x,y,ready);
        }
        await until(ready,'pick part '+index,2500);
        await press('select');
        await until(o=>o.held===part.p,'carrying '+index,3000);
        await wait(900);
        const aligned=o=>o.drop===part.p+12&&o.dist<7.5;
        for(const [x,y] of [...carry,part.to]){
          if(aligned(await obs()))break;
          await go(x,y,aligned);
        }
        await until(aligned,'align '+index,2500);
        await press('select');
        const result=await until(o=>!o.held && o.pieces[index]?.valid,'place '+index,3000);
        console.log('Placed',index,'floor',result.floor);
        await wait(950);
        await shot('placed-'+index);
      }
      await until(o=>!o.building,'building complete',15000);
      await press('skip');
      await until(o=>o.motor===41,'construction award',25000);
      await wait(1500);await shot('award');
    }else{
      await press('escape');
      await until(o=>o.motor===17,'stop building',10000);
      await wait(800);await press('escape');
      await until(o=>o.motor===9 && !o.building,'leave construction',10000);
      await wait(1000);
      assert.equal((await obs()).motor,9,'no accidental pause');
      assert.equal(await page.locator('#player').getAttribute('data-activity'),'');
    }
    errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
    assert.deepEqual(errors,[]);
    const result={map,device,pause:true,back:true,placed:piece.to,parts:placed.pieces.length,
      retriedMismatch:map==='env_etable',completed:finish,exited:!finish,errors};
    await fs.writeFile(out+'/checks.json',JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify(result));
  }catch(e){await shot('failure').catch(()=>{});throw e;}
  finally{await page.close();}
}
try{for(const map of maps)for(const d of devices)await check(map,d);}
finally{await browser.close();}
