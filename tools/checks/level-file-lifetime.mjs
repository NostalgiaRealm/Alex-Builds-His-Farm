// Exercise the guest CRT stack convention and the real FILE allocator without
// loading the renderer. Run from the project root after the native build.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Machine} from '../../source/host/machine.js';
import {Heap} from '../../source/host/kernel32.js';
import {installCRT} from '../../source/host/crt.js';
import {GameVFS} from '../../source/host/vfs.js';

const game=file=>readFileSync('public/game/alex.'+file);
const m=new Machine(JSON.parse(game('meta.json')));
await m.instantiate(game('wasm'),game('codemap.bin'));
const heap=new Heap(m,m.layout.HEAP_BASE,m.u8.length);
const vfs=new GameVFS({directories:['.'],files:[]});
installCRT(m,{vfs,heap});
const esp=m.lowAlloc(20),path=m.lowAlloc(32),mode=m.lowAlloc(4);
m.writeCStr(path,'settings.bin');
m.writeCStr(mode,'rb');
const call=(name,pc,...args)=>{
  m.u32.set([pc,...args],esp>>2);
  return m.thunks[m.thunkId('MSVCRT.DLL!'+name)](esp);
};
const dest=0x84d10c;
const data=Uint8Array.of(1,2,3,4,5,6,7,8);
assert.ok(vfs.write(m.cstr(path),data));
const other=call('fopen',0,path,mode);
assert.ok(other);
assert.equal(call('fread',0,dest,4,3,other),2);
assert.equal(call('fseek',0,other,0,0),0,'EOF must not close ordinary streams');
const baseline=heap.bytesInUse;
for(let i=0;i<1000;i++){
  // Alternate a complete last field with a short one.
  const file=call('fopen',0x4f6848,path,mode);
  assert.ok(file);
  const fd=call('_fileno',0,file);
  assert.ok(fd>=3);
  assert.equal(call('fread',0,dest,1,4+i%2,file),4+i%2);
  assert.equal(call('_filelength',0,fd),8);
  assert.equal(call('fread',0x4f6bd0,dest,4,1,file),1-i%2);
  assert.equal(m.u8[dest],5+i%2);
  assert.equal(call('_fileno',0,file),-1);
  assert.equal(call('_filelength',0,fd),-1);
  assert.equal(heap.bytesInUse,baseline);
}
assert.equal(call('fread',0,dest,4,1,other),1);
assert.equal(call('fclose',0,other),0);
assert.equal(heap.bytesInUse,baseline-32);
console.log('1,000 level streams released, including short reads. Ordinary stream remained seekable.');
