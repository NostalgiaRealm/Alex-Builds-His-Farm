import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

const url=new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug','');
const locale=process.env.ALEX_LOCALE || 'en';
// Capture matching native checkpoints in separate clean profiles, then compare:
// node tools/checks/lake-placement.mjs natural
// node tools/checks/lake-placement.mjs skipped   (or mid-approach)
// node tools/checks/lake-placement.mjs compare [natural.json] [skipped.json]
const mode=process.argv[2] || 'natural';
assert.ok(['natural','skipped','mid-approach','compare'].includes(mode));
const out=process.env.ALEX_CHECK_OUT || 'evidence/browser/lake-placement';
await fs.mkdir(out,{recursive:true});
if(mode==='compare') {
  const reference=process.argv[3] || path.join(out,'natural.json');
  const actual=process.argv[4] || path.join(out,'skipped.json');
  await compare(reference,actual);
} else {
  await capture();
}

async function compare(referencePath, actualPath) {
  const reference=JSON.parse(await fs.readFile(referencePath,'utf8'));
  const actual=JSON.parse(await fs.readFile(actualPath,'utf8'));
  assert.ok(reference.passed && actual.passed, 'Both recordings must complete the Oscar response');
  assert.equal(reference.mode,'natural');
  assert.equal(actual.locale,reference.locale);
  // Two natural reference runs differed by 0.001 units and 2.5 degrees for Alex,
  // by 0.075 units for the camera, and by 0.39 units for the moving dog after
  // Space. The original GoToWPXY arrival radius is 0.25. At the final blocking
  // instruction the dog is playing an action, so allow its observed travel.
  const tolerances={
    Alex:{distance:0.30,degrees:8},
    iPere_EnvMaisonLac:{distance:0.03,degrees:8},
    IGrandMereExt:{distance:0.03,degrees:1},
    IChien_MaisonExt:{distance:0.20,afterSpaceDistance:0.75,degrees:3},
    StdCamer:{distance:0.25,degrees:4},
  };
  const checkpoints={awaitingOscar:0x13f28, afterSpace:0x141a8};
  const result={reference:referencePath,actual:actualPath,tolerances,deltas:{},failures:[]};
  for(const [label,pc] of Object.entries(checkpoints)) {
    const expected=reference.samples[label], received=actual.samples[label];
    for(const frame of [expected,received]) {
      assert.equal(frame.rule,0x5630);
      assert.equal(frame.pc,pc);
      assert.equal(frame.blocked,true);
    }
    result.deltas[label]={};
    for(const [name,limit] of Object.entries(tolerances)) {
      const first=expected.actors[name], second=received.actors[name];
      const distance=Math.hypot(...first.position.map((n,i)=>n-second.position[i]));
      // Compare all three normalized basis vectors, including camera pitch.
      let degrees=0;
      for(let axis=0;axis<9;axis+=3) {
        const a=first.orientation.slice(axis,axis+3), b=second.orientation.slice(axis,axis+3);
        const dot=a.reduce((sum,n,i)=>sum+n*b[i],0)/(Math.hypot(...a)*Math.hypot(...b));
        degrees=Math.max(degrees,Math.acos(Math.max(-1,Math.min(1,dot)))*180/Math.PI);
      }
      const delta={distance,degrees};
      let facingDifference=degrees;
      // These actors turn toward other moving actors. Two valid arrivals at
      // the edge of Alex's waypoint give different absolute target angles.
      // Compare their facing relative to the actual target in each recording.
      const target = name==='iPere_EnvMaisonLac' ? 'Alex'
        : name==='Alex' && label==='awaitingOscar' ? 'IChien_MaisonExt' : null;
      if(target) {
        const wrap=angle=>((angle+540)%360)-180;
        function headingError(actors) {
          const {position,orientation}=actors[name], destination=actors[target].position;
          const yaw=Math.atan2(orientation[1],orientation[0])*180/Math.PI;
          const bearing=Math.atan2(destination[0]-position[0],position[1]-destination[1])*180/Math.PI;
          return wrap(yaw-bearing);
        }
        const original=headingError(expected.actors), current=headingError(received.actors);
        facingDifference=Math.abs(wrap(current-original));
        delta.facing={target,reference:original,actual:current,difference:facingDifference};
      }
      result.deltas[label][name]=delta;
      const bound=label==='afterSpace' ? limit.afterSpaceDistance ?? limit.distance : limit.distance;
      let placementError=distance;
      if(name==='IChien_MaisonExt' && label==='awaitingOscar' && reference.oscarIdle) {
        const {minimum,maximum}=reference.oscarIdle;
        // Compare against Oscar's measured positions while the native script
        // waits for Space. A stationary prompt produces a single point.
        placementError=Math.hypot(...second.position.map((value,i)=>{
          const low=Math.min(first.position[i],minimum[i]), high=Math.max(first.position[i],maximum[i]);
          return Math.max(0,low-value,value-high);
        }));
        delta.distanceOutsideNaturalIdle=placementError;
      }
      if(!(placementError<=bound && facingDifference<=limit.degrees))
        result.failures.push(label+' '+name+' placement differs by '+placementError.toFixed(3)+' units and '+facingDifference.toFixed(2)+' degrees'+(target?' relative to '+target:''));
    }
  }
  result.passed=!result.failures.length;
  await fs.writeFile(path.join(out,'comparison-'+actual.mode+'.json'),JSON.stringify(result,null,2)+'\n');
  assert.deepEqual(result.failures,[],'Lake placements diverged from natural playback');
  console.log('Both native actor and camera checkpoints match',actual.mode);
}

async function capture() {
  // Original envir_maison_lac super-object records in level block 0602.
  const actorOffsets={Alex:0x12fbd8,StdCamer:0x12fcd4,iPere_EnvMaisonLac:0x145c58,
    IMaison_Ext:0x1a4b94,IBalle:0x2c07a0,IChien_MaisonExt:0x2cd400,IGrandMereExt:0x387754,
    IDummyPorteurDeCamera:0x3838e8,IPorteurCine:0x3839f8,IPositionAlexEnvMaison3:0x387644};
  const browser=await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
    args:['--autoplay-policy=no-user-gesture-required','--ignore-gpu-blocklist','--enable-gpu','--use-angle=gl','--ozone-platform=x11']});
  const report={mode,locale,browser:await browser.version(),samples:{},errors:[]};
  try {
    const page=await browser.newPage({viewport:{width:800,height:600}});
    page.on('pageerror',err=>report.errors.push(String(err)));
    async function waitFrames(count) {
      await page.workers()[0].evaluate(async count=>{
        const first=alex.h.frameNumber, deadline=performance.now()+8000;
        while(alex.h.frameNumber-first<count) {
          if(performance.now()>deadline) throw Error('Native keyboard sampling stalled');
          await new Promise(resolve=>setTimeout(resolve,12));
        }
      },count);
    }
    async function tap(key) {
      await page.keyboard.down(key);
      try { await waitFrames(4); } finally { await page.keyboard.up(key); }
      await waitFrames(3);
    }
    await page.goto(url.href);
    await page.locator('input[value="'+locale+'"]').check({force:true});
    await page.locator('#play').click();
    await page.locator('#skip').click();
    await page.waitForFunction(()=>alexDiagnostics.traces.some(f=>f.scene==='bkgd' && f.state===9 && f.native?.[4846080]>30),undefined,{timeout:90000});
    await tap('Enter');
    await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.editing);
    for(const key of 'alex') await tap(key);
    await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.name==='alex');
    await tap('Enter');
    await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.scene==='env_intro' && alexDiagnostics.traces.at(-1)?.state===9,undefined,{timeout:60000});
    await page.locator('#skip').click();
    const worker=page.workers()[0];
    await worker.evaluate(async()=>{
      const deadline=performance.now()+60000;
      while(alex.m.cstr(0x71c341).toLowerCase()!=='envir_maison_lac' || alex.m.u8[0x71c340]!==9) {
        if(performance.now()>deadline) throw Error('Native first lake scene did not start');
        await new Promise(resolve=>setTimeout(resolve,16));
      }
    });
    await worker.evaluate(offsets=>{
      const {m,h}=alex, word=p=>m.u32[p>>>2], ai=word(word(0x7f8560+17*4)+16),
        objects=word(word(0x7f8560+6*4)+32), fixed=word(word(0x7f8560+17*4)), director=ai+0x17da0;
      self.lakeState=()=>({pc:word(director+4)-ai,rule:word(director+8)-ai,blocked:Boolean(m.u8[director+0x21]),alexRule:word(fixed+0x99d4+8)-fixed});
      self.positions=()=>{
        const actors={};
        const vector=(p,len)=>Array.from(m.f32.subarray(p>>>2,(p>>>2)+len));
        for(const [name,offset] of Object.entries(offsets)){
          const so=objects+offset, transform=word(so+0x24);
          if(!transform) throw Error('Missing native transform for '+name);
          const readMatrix=p=>({type:word(p),position:vector(p+4,3),orientation:vector(p+16,9)});
          // HIE_fn_vComputeNewRelativeMatrix 0x4eddd0 uses SO+0x24 as the
          // world matrix. SO+0x20 is the corresponding parent-relative matrix.
          const relative=word(so+0x20);
          const mechanics=word(word(so+4)+8), dynamics=mechanics && word(mechanics+0x10);
          actors[name]={...readMatrix(transform),relative:relative ? readMatrix(relative) : null};
          if(dynamics) actors[name].previousDynamics={position:vector(dynamics+0x310,3),angleAxis:vector(dynamics+0x31c,4)};
        }
        return {frame:h.frameNumber,elapsed:performance.now(),...lakeState(),actors};
      };
      // Match the exact retail frame boundary at which each blocking instruction
      // becomes visible. Keep sampling read-only and preserve the original loop.
      self.matches={};
      self.lakeRequests=[];
      const request=h.cutscenes.request;
      h.cutscenes.request=function(token) {
        const first=positions();
        const accepted=request.call(this,token);
        lakeRequests.push({token,accepted,first});
        return accepted;
      };
      const frame=h.frameBoundary;
      h.frameBoundary=function(...args) {
        const result=frame.apply(this,args);
        const {pc,rule,blocked}=lakeState();
        if(rule===0x5630 && blocked) {
          if(pc===0x13f28 && !matches.awaitingOscar) matches.awaitingOscar=positions();
          if(pc===0x141a8 && !matches.afterSpace) matches.afterSpace=positions();
        }
        return result;
      };
    },actorOffsets);
    if(mode==='mid-approach') {
      // MainActor Rule[30] owns the original walk. Press after Alex has made
      // real progress toward waypoint 1101+0x14a4, before its arrival signal.
      report.beforeSkip=await worker.evaluate(async()=>{
        const until=performance.now()+360000;
        while(performance.now()<until) {
          if(lakeState().alexRule===0x1774) {
            const state=positions();
            const [x,y]=state.actors.Alex.position;
            const distance=Math.hypot(x-41.944,y-3.925);
            if(distance>5 && distance<11) return {...state,horizontalDistance:distance};
          }
          await new Promise(resolve=>setTimeout(resolve,30));
        }
        throw Error('Alex never entered the original mid-approach window: '+JSON.stringify(lakeState()));
      });
      console.log(mode,'distance before Skip',report.beforeSkip.horizontalDistance);
    }
    if(mode!=='natural') await page.locator('#skip').click();
    async function collect(label,budget=360000) {
      let nextLog=Date.now()+15000;
      const until=Date.now()+budget;
      while(Date.now()<until) {
        const sample=await worker.evaluate(label=>self.matches[label],label);
        if(sample) {
          report.samples[label]=sample;
          // The fast-forward keeps the preceding picture on screen. Compare
          // screenshots only after the native renderer has resumed presenting
          // the scene whose first motor boundary we recorded above.
          await worker.evaluate(async()=>{
            const initial=alex.h.graphics.frames, until=performance.now()+8000;
            while(alex.h.graphics.frames-initial<6 || alex.h.cutscenes.speed!==1) {
              if(performance.now()>until) throw Error('Native scene did not resume presentation');
              await new Promise(resolve=>setTimeout(resolve,16));
            }
          });
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          await page.screenshot({path:path.join(out,mode+'-'+label+'.png')});
          await fs.writeFile(path.join(out,mode+'.json'),JSON.stringify(report,null,2)+'\n');
          console.log(mode,label, sample.frame, sample.actors.Alex.position);
          return;
        }
        if(Date.now()>nextLog) {
          const {pc,rule}=await worker.evaluate(()=>lakeState());
          console.log(mode,label,'rule 0x'+rule.toString(16),'PC 0x'+pc.toString(16));
          nextLog+=15000;
        }
        await page.waitForTimeout(120);
      }
      throw Error('Wait for '+label+' timed out at '+JSON.stringify(await worker.evaluate(()=>lakeState())));
    }
    await collect('awaitingOscar');
    report.skipRequests=await worker.evaluate(()=>lakeRequests);
    if(mode==='natural') assert.deepEqual(report.skipRequests,[]);
    else {
      assert.equal(report.skipRequests.length,1);
      const request=report.skipRequests[0];
      assert.match(request.token,/^envir_maison_lac-/);
      assert.ok(request.accepted);
      report.elapsedSkipMs=report.samples.awaitingOscar.elapsed-request.first.elapsed;
    }
    // Measure whether Oscar's world origin moves during the first prompt,
    // separately from the native action that follows Space.
    report.oscarIdle=await worker.evaluate(async()=>{
      const observations=[];
      const begin=performance.now(), initialFrame=alex.h.frameNumber;
      while(performance.now()-begin<2400) {
        const sample=positions();
        if(sample.pc!==0x13f28) throw Error('Oscar prompt advanced without input');
        observations.push(sample.actors.IChien_MaisonExt.position);
        await new Promise(resolve=>setTimeout(resolve,30));
      }
      return {frames:alex.h.frameNumber-initialFrame,minimum:[0,1,2].map(i=>Math.min(...observations.map(p=>p[i]))),
        maximum:[0,1,2].map(i=>Math.max(...observations.map(p=>p[i])))};
    });
    await tap('Space');
    await collect('afterSpace');
    await page.waitForFunction(()=>alexDiagnostics.reads.some(r=>r.path.toLowerCase().includes('alxxxx07')), undefined, {timeout:10000});
    report.errors.push(...await page.evaluate(()=>alexDiagnostics.errors));
    assert.deepEqual(report.errors,[]);
    report.passed=true;
  } finally {
    await fs.writeFile(path.join(out,mode+'.json'),JSON.stringify(report,null,2)+'\n');
    await browser.close();
  }
}
