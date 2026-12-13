// Exercise the shipping page cache with a range reader that exposes the
// original backing store, including pack boundaries and a short final page.
import assert from 'node:assert/strict';
import {GameVFS} from '../../source/host/vfs.js';

const page = 128 * 1024, chunk = 8 * 1024 * 1024, cap = 48 * 1024 * 1024;
const size = cap + chunk + 143;
const index = {
  chunkBytes:chunk, packSize:size, directories:[],
  chunks:Array.from({length:Math.ceil(size/chunk)}, (_,i)=>String(i)),
  files:[['gamedata/test.bin',size-17,17]],
};
const pack = Buffer.alloc(size);
for(let p=0; p<size; p+=page)pack.fill((p/page)%251,p,Math.min(p+page,size));
const requests=[];
const vfs = new GameVFS(index,{
  baseURL:'https://test.invalid/',
  rangeReader(url,offset,length){
    const start=Number(new URL(url).pathname.slice(1))*chunk+offset;
    assert.ok(offset+length<=chunk && start+length<=size);
    requests.push([start,length]);
    return pack.subarray(start,start+length);
  },
});
function check(start,n,expected){
  requests.length=0;
  const actual=vfs.readRange('gamedata/test.bin',start-17,n);
  assert.equal(Buffer.compare(actual,pack.subarray(start,start+n)),0);
  assert.deepEqual(requests,expected);
  assert.ok(vfs.cacheBytes<=cap);
}
check(17,1,[[0,page]]);
check(20,120,[]);
check(4*page,1,[[4*page,page]]);
// Hot pages split cold runs. End exactly at a page boundary.
check(page-1,7*page+1,[[page,3*page],[5*page,3*page]]);
check(page-1,7*page+1,[]);
assert.equal(vfs.readPage(2*page+37).length,page);
check(chunk-3,5,[[chunk-page,page],[chunk,page]]);
check(chunk+page,12*page+2,[[chunk+page,8*page],[chunk+9*page,5*page]]);
check(size-150,1000,[[size-143-page,page],[size-143,143]]);
check(size,1,[]);

// Keep the newest 48 MiB, even if a reader returns views of an entire pack.
await vfs.close();
for(let i=0;i<6;i++)check(i*chunk+17,chunk-17,
  Array.from({length:8},(_,j)=>[i*chunk+j*8*page,8*page]));
assert.equal(vfs.cacheBytes,cap);
check(17,1,[]); // Refresh page 0 before evicting the oldest page.
check(cap,1,[[cap,page]]);
assert.ok(vfs.cache.has(0) && !vfs.cache.has(page));
const buffers=new Set([...vfs.cache.values()].map(view=>view.buffer));
assert.equal(buffers.size,cap/page);
assert.equal([...buffers].reduce((sum,b)=>sum+b.byteLength,0),cap);
await vfs.close();
assert.equal(vfs.cacheBytes,0);
vfs.rangeReader=(_url,_offset,n)=>new Uint8Array(n-1);
assert.throws(()=>vfs.readRange('gamedata/test.bin',0,2*page),/Incomplete asset range/);
assert.equal(vfs.cache.size,0);
assert.equal(vfs.cacheBytes,0);
console.log('Verified exact ranges, cache hits, 8 MiB pack boundaries, EOF, eviction and short responses.');
