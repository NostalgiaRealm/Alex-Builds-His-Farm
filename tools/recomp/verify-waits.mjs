import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Machine } from '../../source/host/machine.js';

const dir = process.argv[2] || 'public/game';
const file = process.argv[3] || join(dir, 'alex.asyncify.wasm');
const [js, wasm, cm] = await Promise.all([join(dir,'alex.meta.json'), file, join(dir,'alex.codemap.bin')].map(p=>readFile(p)));
const m = await new Machine(JSON.parse(js)).instantiate(wasm, cm);
const wait = 'KERNEL32.DLL!WaitForSingleObject';
let callbacks = [];
m.api(wait,2,()=>new Promise(resolve=>callbacks.push(resolve)));
// Two native game callers park independently in the same original waiting
// function. Resume the second first and ensure neither host call is replayed.
const first = m.asyncCall(0x4022b0, m.layout.STACK_TOP - 2048, 0, 0, 0);
const second = m.asyncCall(0x4022b0, m.layout.STACK_TOP - 4096, 0, 0, 0);
assert.equal(callbacks.length, 2);
callbacks[1](0);
assert.equal(await second, 1);
callbacks[0](0);
assert.equal(await first, 1);
assert.equal(callbacks.length,2);
m.api(wait,2,()=>0);
assert.equal(m.call(0x4022b0),1);
console.log(JSON.stringify({ file, parked: 2, completionOrder: [2,1], nativeReturn: 1, synchronousWaitSucceeded: true }));
