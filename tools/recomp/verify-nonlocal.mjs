import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Machine } from '../../source/host/machine.js';
import { installCRT } from '../../source/host/crt.js';

const dir = process.argv[2] || 'public/game';
const [json, map] = await Promise.all(['alex.meta.json','alex.codemap.bin'].map(f=>readFile(join(dir,f))));
for (const file of ['alex.wasm','alex.asyncify.wasm']) {
  const m = await new Machine(JSON.parse(json)).instantiate(await readFile(join(dir,file)), map);
  installCRT(m, {});
  const id = m.thunkId('MSVCRT.DLL!_setjmp3');
  const save = m.thunks[id];
  const jump = m.meta.layout.THUNK_BASE + m.thunkId('MSVCRT.DLL!longjmp');
  const observed = [];
  const originalEBP = m.exports.g_ebp.value = 1234567;
  m.thunks[id] = (sp, ...regs) => {
    save(sp, ...regs);
    const buf = m.view.getUint32(sp + 4, true);
    observed.push([m.view.getUint32(buf+20,true), m.view.getUint32(buf,true)]);
    if (observed.length === 1) {
      // A recursive instance of the same original SCR function. Jump past it
      // to the older invocation's saved PC and EBP.
      return m.call(0x4bd640);
    }
    const outer = m.u32[(buf-68+20) >>> 2];
    assert.equal(outer, 0x4bd674);
    m.i32[0x82d20c >>> 2] = -1;
    return m.call(jump, [buf-68, 0]); // C longjmp(outer,0) resumes with one
  };
  m.i32[0x82d20c >>> 2] = -1;
  m.i32[0x82c200 >>> 2] = 123;
  assert.equal(m.call(0x4bd640),1);
  assert.equal(m.i32[0x82c200 >>> 2],123); // normal return clears this script error
  assert.equal(m.exports.g_ebp.value, originalEBP);
  assert.equal(observed.length,2);
  assert.notEqual(observed[0][1],observed[1][1]);
  console.log(file, 'nested SCR reader longjmp resumed', observed);
}
