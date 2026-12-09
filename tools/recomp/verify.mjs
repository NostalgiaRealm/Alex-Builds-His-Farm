import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { installCRT } from '../../source/host/crt.js';
import { Machine } from '../../source/host/machine.js';

const path = process.argv[2] || 'public/game';
const [wasm, entries, json] = await Promise.all(['alex.wasm', 'alex.codemap.bin', 'alex.meta.json']
  .map(name => readFile(join(path, name))));
const meta = JSON.parse(json);
assert.equal(createHash('sha256').update(wasm).digest('hex'), meta.wasmSha256);
const machine = await new Machine(meta).instantiate(wasm, entries);
const state = machine.exports;
const scratch = machine.lowAlloc(4096);
const words = machine.u32;
const globalCount = Object.keys(state).filter(name => name.startsWith('g_')).length;
assert.equal(globalCount, 35);

assert.equal(machine.call(0x50cdc0), 73);
const metaActions = [0, 68, 69, 70, 72].map(id => {
  const pointer = machine.call(0x50cdf0, [id]);
  assert.equal(pointer, 0x5da840 + id * 60);
  return [id, machine.cstr(pointer)];
});
machine.u8.fill(0xcc, scratch, scratch + 64);
machine.call(0x4aee70, [scratch]);
assert.equal(machine.u16[scratch >> 1], 0x80);
assert.deepEqual([4, 8, 12, 16, 20, 32, 48].map(n => machine.f32[(scratch + n) >> 2]),
  [0, 0, 0, 1, 0, 1, 1]);
machine.call(0x4f3300, [scratch]);
const timer1 = machine.view.getBigUint64(scratch, true);
machine.call(0x4f3300, [scratch]);
assert(machine.view.getBigUint64(scratch, true) >= timer1 && timer1 > 0n);

// Verify an x87 result survives native calls, an imported CRT helper, and RET.
installCRT(machine, {});
machine.f32.set([1,0,0,0,1,0], scratch >> 2);
machine.call(0x51dbc0, [scratch, scratch + 12]);
assert.equal(state.g_st0.value, Math.PI / 2);
assert.equal(state.g_ftop.value, 7);
assert.equal(state.g_ftag.value, 0xfffc);
// This path reads two doubles from the module, calls _CIpow, multiplies,
// then pops the result into the original engine's global at 0x8067e0.
machine.u8[0x6a4d9c] = 1;
const dbl = p => machine.view.getFloat64(p, true);
const expectedPower = Math.pow(dbl(0x598f80), dbl(0x598fa0)) * dbl(0x598fa8);
machine.call(0x4ad000);
assert.equal(dbl(0x8067e0), expectedPower);
assert.equal(state.g_st0.value, Math.PI / 2);
assert.equal(state.g_ftop.value, 7);
assert.equal(state.g_ftag.value, 0xfffc);

const audioModules = [];
for (const module of meta.modules.filter(m => m.isDll)) {
  const getVoices = Object.entries(module.exportsByName).find(([name]) => name.startsWith('_SND_fn_lGetNbVoiceWishedSxd'));
  if (module.file === 'wavx2bvr.dll') {
    const name = '_SND_fn_bGetStereoSxd@0';
    assert.equal(machine.call(module.exportsByName[name]), 0);
    audioModules.push([module.name, name, 0]);
  } else if (getVoices) {
    const value = machine.call(getVoices[1]);
    assert.equal(value, module.file === 'apmmxbvr.dll' ? 16 : 2147483647);
    audioModules.push([module.name, getVoices[0], value]);
  } else {
    assert.equal(module.file, 'mpgmxbvr.dll');
    machine.u8.fill(0xcc, scratch, scratch + 64);
    assert.equal(machine.call(module.base + 0x1000, [scratch]), 1);
    for (const offset of [0, 4, 8, 12, 16, 20, 32, 36, 40]) assert.equal(words[(scratch + offset) >> 2], 0);
    audioModules.push([module.name, 'decoder state initialization', 1]);
  }
  if (module.file !== 'apmmxbvr.dll') continue;
  // Call the original MMX mixer block with its caller-supplied frame and MM0 volume.
  const frame = scratch, samples = scratch + 128, mixed = scratch + 256;
  const esp = machine.layout.STACK_TOP - 1024;
  const input = [-32768, 32767, 2000, -2000];
  const destination = [1000, 32767, -32768, -1000, 100, -100, 32767, -32768];
  machine.i32.set(input, samples >> 2);
  machine.i32.set(destination, mixed >> 2);
  words[(frame + 8) >> 2] = mixed;
  words[(frame + 16) >> 2] = samples;
  words[(esp + 28) >> 2] = mixed + 32;
  state.g_ebp.value = frame;
  state.g_mm0.value = 0x4000400040004000n;
  machine.__call(module.base + 0x54e0, esp, 0, 0, 0);
  const expected = destination.map((sample, i) => {
    const scaled = (input[i >> 1] * 0x4000 >> 16) * 2;
    return Math.max(-32768, Math.min(32767, sample + scaled));
  });
  assert.deepEqual([...machine.i32.slice(mixed >> 2, (mixed >> 2) + 8)], expected);
  assert.equal(state.g_ftag.value, 65535);
}
assert.deepEqual(meta.runtime_sets.en, meta.runtime_sets.fr);
assert.deepEqual(meta.runtime_sets.en, meta.runtime_sets.de);
assert.deepEqual(meta.runtime_sets.nl, meta.runtime_sets.es);
assert.deepEqual(meta.runtime_sets.nl, meta.runtime_sets['pt-BR']);
assert.notDeepEqual(meta.runtime_sets.en, meta.runtime_sets.nl);
console.log(JSON.stringify({ wasmSha256: meta.wasmSha256, wasmBytes: wasm.length, globalCount,
  metaActions, matrix: 'identity', timer: 'monotonic', x87: { vectorAngle: Math.PI / 2, power: expectedPower }, audioModules, signedMmxMixersExercised: 2 }, null, 2));
