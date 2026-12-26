// Test transition preloading with controlled HTTP responses, without a game
// installation or server. Each 128 KiB page has its own recognizable contents.
import assert from 'node:assert/strict';
import {GameVFS} from '../../source/host/vfs.js';

const page=128*1024, chunk=8*1024*1024, cap=48*1024*1024;
const size=cap+page+143, file='gamedata/test.bin';
const index={
  chunkBytes:chunk, packSize:size, directories:[], files:[[file,size,0]],
  chunks:Array.from({length:Math.ceil(size/chunk)},(_,i)=>String(i)),
};
const requests=[], demand=[];
function bytes(start,length){
  const out=new Uint8Array(length);
  for(let i=0;i<length;i+=page)out.fill((start+i)/page%251,i,i+page);
  return out;
}
const vfs=new GameVFS(index,{
  baseURL:'https://test.invalid/',
  rangeReader(url,offset,length){
    const start=Number(new URL(url).pathname.slice(1))*chunk+offset;
    demand.push([start,length]);
    return bytes(start,length);
  },
});
function reply({part,offset,end,start,length},{status=206,short=0,range}={}){
  const total=Math.min(chunk,size-part*chunk);
  return {
    status,
    headers:new Headers({'Content-Range':range ?? 'bytes '+offset+'-'+end+'/'+total}),
    arrayBuffer:async()=>bytes(start,length-short).buffer,
  };
}
function verifyCache(){
  const pages=[...vfs.cache.values()], buffers=new Set(pages.map(p=>p.buffer));
  assert.equal(pages.length,buffers.size,'Each page must be independently evictable');
  assert.equal([...buffers].reduce((n,b)=>n+b.byteLength,0),vfs.cacheBytes);
  assert.ok(vfs.cacheBytes<=cap);
}
function heldResponses(){
  let resume;
  const gate=new Promise(resolve=>{resume=resolve;});
  // Deliberately deliver bodies even after abort to reproduce a close racing
  // with a response that has already reached the worker.
  respond=async request=>{await gate;return reply(request);};
  return resume;
}
const fetch=globalThis.fetch;
let respond;
globalThis.fetch=(url,{headers,signal})=>{
  const part=Number(new URL(url).pathname.slice(1));
  const [,first,last]=/^bytes=(\d+)-(\d+)$/.exec(new Headers(headers).get('Range'));
  const offset=Number(first), end=Number(last);
  const request={signal,part,offset,end,start:part*chunk+offset,length:end-offset+1};
  requests.push(request);
  return respond(request);
};
try{
  const ranges=[0,24,63,4,383,3];
  const hot=vfs.readPage(3*page);
  const release=heldResponses();
  const warming=vfs.preload(ranges);
  assert.equal(requests.length,6,'Six reads can progress before any reply');
  const interleaved=vfs.readPage(5*page);
  release();
  await warming;
  assert.deepEqual(requests.map(r=>[r.start,r.length]),[
    [0,3*page],[4*page,8*page],[12*page,8*page],[20*page,4*page],
    [63*page,page],[chunk,3*page],[cap-page,page],[cap,page+143],
  ]);
  assert.equal(vfs.cache.get(3*page),hot);
  assert.equal(vfs.cache.get(5*page),interleaved);
  assert.equal(vfs.cacheBytes,30*page+143);
  verifyCache();
  await vfs.preload(ranges);
  assert.equal(requests.length,8,'A hot plan must not fetch again');
  for(const [start,count] of [[0,24],[63,4],[383,3]]){
    const n=Math.min(count*page,size-start*page);
    assert.deepEqual(vfs.readRange(file,start*page,count*page),bytes(start*page,n));
  }
  assert.deepEqual(demand,[[3*page,page],[5*page,page]]);

  // The cache budget covers both demand reads and prepared pages. Refresh a
  // shared page before the final two pages displace the two oldest cold ones.
  await vfs.close();
  respond=reply;
  await vfs.preload([0,cap/page]);
  assert.equal(vfs.cacheBytes,cap);
  const [shared,old,next]=vfs.cache.keys();
  await vfs.preload([shared/page,1,cap/page,2]);
  assert.ok(vfs.cache.has(shared) && !vfs.cache.has(old) && !vfs.cache.has(next));
  assert.equal(vfs.cacheBytes,cap-page+143);
  verifyCache();

  // A range that ends early is a refusal by the host. Ask for it again.
  await vfs.close();
  requests.length=demand.length=0;
  let early=1;
  respond=async request=>reply(request,{short:early});
  const retried=vfs.preload([2,1]);
  early=0;
  await retried;
  assert.equal(requests.length,2);
  assert.deepEqual(vfs.readPage(2*page),bytes(2*page,page));
  assert.deepEqual(demand,[]);

  // Unsupported and mismatched ranges and lost connections fall back to a normal
  // read. Never publish an unverified response as a cached page.
  for(const failure of [{status:200},{range:'bytes 0-131071/8388608'},null]){
    await vfs.close();
    requests.length=demand.length=0;
    respond=async request=>{
      if(!failure)throw Error('Network interrupted');
      return reply(request,failure);
    };
    await vfs.preload([2,1]);
    assert.equal(requests.length,1);
    assert.ok(requests[0].signal.aborted);
    assert.equal(vfs.cacheBytes,0);
    assert.deepEqual(vfs.readPage(2*page),bytes(2*page,page));
    assert.deepEqual(demand,[[2*page,page]]);
  }

  await vfs.close();
  requests.length=0;
  const finish=heldResponses();
  const previous=vfs.preload([0,64]), current=vfs.preload([64,64]);
  assert.equal(requests.length,12);
  assert.ok(requests.slice(0,6).every(r=>r.signal.aborted),'An obsolete transition kept fetching');
  assert.ok(requests.slice(6).every(r=>!r.signal.aborted));
  await vfs.close();
  assert.ok(requests.every(r=>r.signal.aborted));
  finish();
  await Promise.all([previous,current]);
  assert.equal(requests.length,12,'An aborted batch started another request');
  assert.equal(vfs.cache.size,0);
  assert.equal(vfs.cacheBytes,0);
  console.log('Verified parallel preloading, cached and interleaved reads, pack edges, eviction, failures, replacement and close.');
}finally{
  globalThis.fetch=fetch;
  await vfs.close();
}
