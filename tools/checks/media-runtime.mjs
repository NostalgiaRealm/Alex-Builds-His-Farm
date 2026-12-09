// Check original bytes through the shipping VFS; verify CRT file handles and data
// imports against the translated guest. Run from the project root.
import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import * as fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {GameVFS} from '../../source/host/vfs.js';
import {Machine} from '../../source/host/machine.js';
import {Heap} from '../../source/host/kernel32.js';
import {installCRT} from '../../source/host/crt.js';

const root='build/assets/';
const baseURL=pathToFileURL(process.cwd()+'/'+root).href;
const load=(url,offset,n)=>{
  const fd=fs.openSync(new URL(url),'r');
  const buf=Buffer.alloc(n);
  try{const count=fs.readSync(fd,buf,0,n,offset);assert.equal(count,n);return buf;}finally{fs.closeSync(fd);}
};
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const digest=b=>createHash('sha256').update(b).digest('hex');
const pending=new Map();
const storage={put:async(p,v)=>pending.set(p,v)};
let tested=0,totalBytes=0;
for(const locale of ['nl','en','fr','de','pt-BR','es']){
  const index=json(root+'editions/'+locale+'.json');
  const vfs=new GameVFS(index,{baseURL,rangeReader:load,storage});
  const mapping=json('original-game-decompiled/media/runtime/'+locale+'.json').install;
  assert.equal(vfs.iniGet('C:\\Windows\\UbiSoft\\ubi.ini','Alex Builds His Farm','Language'),index.language);
  assert.equal(index.volumeLabel,'ALEX');
  for(const [name,r] of Object.entries(mapping)){
    if(!name.startsWith('gamedata/'))continue;
    const blob=vfs.read(name);
    assert.equal(digest(blob),r.sha256,[locale,name].join(':'));
    tested++;totalBytes+=blob.length;
  }
  for(const path of vfs.list('D:\\Directx\\*.*')){
    const stat=vfs.stat(path);if(!stat.directory)assert.equal(vfs.readRange(path,stat.size,16).length,0);
  }
  assert.equal(vfs.resolve('D:\\a\\..\\b'),'D:\\b');
  assert.equal(vfs.mkdir('test'),true);assert.equal(vfs.chdir('test'),true);
  assert.equal(vfs.write('S.bin',Uint8Array.of(10,20,30)),true);
  assert.deepEqual([...vfs.read('s.BIN')],[10,20,30]);
  assert.equal(vfs.list('*.bin').length,1);assert.equal(vfs.rmdir('.'),false);
  assert.equal(vfs.remove('S.bin'),true);assert.equal(vfs.chdir('..'),true);
  assert.equal(vfs.rmdir('test'),true);assert.equal(vfs.write('d:\\oops',new Uint8Array()),false);
  await vfs.flush();
}
const pre='public/game/';
const m=new Machine(json(pre+'alex.meta.json'));
await m.instantiate(fs.readFileSync(pre+'alex.wasm'),fs.readFileSync(pre+'alex.codemap.bin'));
const vfs=new GameVFS(json(root+'editions/en.json'),{baseURL,rangeReader:load,storage});
const h={vfs,heap:new Heap(m,m.layout.HEAP_BASE,m.u8.length)};
const locations=installCRT(m,h);
const imports=Object.values(m.meta.thunks).filter(s=>s.startsWith('MSVCRT.DLL!'));
for(const symbol of imports)assert(m.bound.has(symbol)||symbol in locations,symbol);
for(const [p,s] of Object.entries(m.meta.dataIat))assert.equal(m.view.getUint32(Number(p),true),locations[s]);
const str=s=>{const p=m.lowAlloc(s.length+1);m.writeCStr(p,s);return p;};
const call=(name,...args)=>m.call(m.layout.THUNK_BASE+m.thunkId('MSVCRT.DLL!'+name),args);
const buf=m.lowAlloc(128);
const target=str('test-data.bin');
const f=call('fopen',target,str('w+b'));assert(f>0);
assert.equal(call('fwrite',str('Hello\n'),1,6,f),6);
assert.equal(call('fseek',f,0,0),0);assert.equal(call('fread',buf,1,6,f),6);
assert.equal(m.cstr(buf),'Hello\n');assert.equal(call('fclose',f),0);
const id=call('_open',target,0x8000,0);assert(id>=3);
assert.equal(call('_read',id,buf,128),6);assert.equal(call('_eof',id),1);assert.equal(call('_close',id),0);
assert.equal(call('sprintf',buf,str('%c:%s%03d'),'D'.charCodeAt(0),str('\\disc\\'),3),11);
assert.equal(m.cstr(buf),'D:\\disc\\003');
console.log(JSON.stringify({locales:6,installedGameFilesCompared:tested,verifiedBytes:totalBytes,crtImports:imports.length,dataImports:Object.keys(locations).length}));
