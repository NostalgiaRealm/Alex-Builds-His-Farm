import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Machine } from '../../source/host/machine.js';
import { installCRT } from '../../source/host/crt.js';

if(process.argv.length!==4)throw Error('Use verify-fp.mjs <scalar-build-directory> <optimized-build-directory>');
async function run(path) {
  const [json, wasm, cm] = await Promise.all(['alex.meta.json','alex.wasm','alex.codemap.bin'].map(f=>readFile(join(path,f))));
  const m = await new Machine(JSON.parse(json)).instantiate(wasm,cm);
  installCRT(m,{});
  const base=m.lowAlloc(4096);
  let seed=5;
  const rand=()=>{seed=(Math.imul(seed,69069)+1)>>>0;return seed/0x100000000-0.5;};
  const results=[];
  for(const addr of [0x4af470,0x4b0bc0,0x561013,0x51dbc0]) {
    for(const mode of [0x7f,0x27f,0x37f]) {
      for(let trial=0;trial<20;trial++){
        for(let i=0;i<200;i++)m.f32[(base>>2)+i]=rand();
        const a=base,b=base+256,d=base+512;
        if(addr===0x4af470||addr===0x4b0bc0){m.u8[a]=m.u8[b]=0x70;}
        const params=addr===0x51dbc0||addr===0x561013?[a,b]:[d,a,b];
        for(let k=0;k<8;k++)m.exports['g_st'+k].value=rand()*100;
        m.exports.g_ftop.value=trial&7;
        m.exports.g_ftag.value=[0xffff,0x3ffc,0xfffc][trial%3];
        m.exports.g_fsw.value=0x200;
        m.exports.g_cw.value=mode;
        const eax=m.call(addr,params);
        const snapshot=Object.entries(m.exports).filter(([n])=>n.startsWith('g_'))
          .map(([n,g])=>[n,g.value]);
        results.push([addr,mode,trial,eax,Buffer.from(m.u8.slice(base,base+1024)).toString('base64'),snapshot]);
      }
    }
  }
  return results;
}
const expected=await run(process.argv[2]);
const actual=await run(process.argv[3]);
for(let i=0;i<actual.length;i++)assert.deepEqual(actual[i],expected[i],expected[i].slice(0,3).join(' '));
console.log('Verified',actual.length,'native math calls, all registers, x87 environment and output bytes at three precision settings.');
