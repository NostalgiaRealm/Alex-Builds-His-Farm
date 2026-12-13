// Exercise the complete retail CPU probe and the clocks on either side of it.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Machine} from '../../source/host/machine.js';
import {installAudio} from '../../source/host/audio.js';

const file=name=>readFileSync(new URL('../../public/game/alex.'+name,import.meta.url));
for(const variant of ['wasm','asyncify.wasm']){
  const m=new Machine(JSON.parse(file('meta.json')));
  await m.instantiate(file(variant),file('codemap.bin'));
  const nowMs=()=>performance.now()+1000;
  installAudio(m,{nowMs});
  const ptr=m.lowAlloc(8);
  const sample=()=>{
    const first=performance.now();
    m.call(0x4f3300,[ptr]);
    const tick=Number(m.view.getBigUint64(ptr,true))/1e6;
    assert.ok(tick>=first-.01 && tick<=performance.now()+.01,'RDTSC left the browser clock');
    return tick;
  };
  const timeGetTime=m.thunks[m.thunkNames.indexOf('WINMM.DLL!timeGetTime')];
  const before=sample(), start=performance.now();
  // This version of Alex maps clocks of 380 MHz and up to its top CPU class.
  assert.equal(m.call(0x4f3320),400_000_000);
  const duration=performance.now()-start;
  assert.ok(duration<500,'Unexpected one-second busy loop');
  assert.equal(m.calibrationTick,undefined);
  assert.ok(sample()>=before);
  const ms=Math.floor(nowMs()), tick=timeGetTime(m.esp);
  assert.ok(tick>=ms && tick<=nowMs());
  console.log(variant,'400 MHz CPU class, probe took',duration.toFixed(2),'ms, normal clocks restored');
}
