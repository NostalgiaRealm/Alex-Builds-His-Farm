// The waits and retries of source/host/downloads.js with mocked transport.
// No server and no real waiting.
import assert from 'node:assert/strict';
import {GameVFS} from '../../source/host/vfs.js';
import {DownloadStopped,answerDownload,blockedTime,configureDownloads,fetchFile,waitTime} from '../../source/host/downloads.js';

const page=128*1024, pack=new Uint8Array(page).fill(7), name='packs/test.bin';
const at=Date.parse('Fri, 01 Jan 2027 02:00:00 GMT');
assert.deepEqual([0,1,2,3,4,5,9].map(n=>waitTime(null,n)),[1000,2000,4000,8000,16000,30000,30000]);
assert.equal(waitTime('5',0),5000);
assert.equal(waitTime('Fri, 01 Jan 2027 02:00:09 GMT',0,at),9000);
assert.equal(waitTime('86400',0),30000);
assert.equal(waitTime('nonsense',2),4000);
assert.equal(waitTime('0',0),1000);

let clock=0, requests=0, replies=[];
const notices=[], gone=new Set();
performance.now=()=>clock;
const ok={status:206,data:pack}, short={status:206,data:pack.subarray(0,page/2)};
const refuse=(status,after)=>({status,after,data:new Uint8Array(9)});
const range='bytes 0-'+(page-1)+'/'+page;
globalThis.XMLHttpRequest=class {
  open(method,url){this.url=String(url);}
  setRequestHeader(){}
  getResponseHeader(key){return key==='Content-Range' ? range : key==='Retry-After' ? this.reply.after ?? null : null;}
  send(){
    if(this.url.startsWith('blob:')){
      if(gone.has(this.url))throw Error('revoked');
      this.status=200;return;
    }
    requests++;
    this.reply=replies.shift() ?? ok;
    if(this.reply.error)throw Error(this.reply.error);
    this.status=this.reply.status;
    this.response=this.reply.data.slice().buffer;
  }
};
let onNotice=()=>{};
configureDownloads({
  block:ms=>{clock+=ms;},
  notify:notice=>{notices.push(notice && [notice.state,notice.seconds ?? notice.status]);onNotice(notice);},
});
const files=()=>new GameVFS({locale:'en',chunkBytes:page,packSize:page,chunks:[name],directories:[],files:[['a.bin',page,0]]},
  {baseURL:'https://test.invalid/'});
function read(...answers){
  replies=answers;requests=0;notices.length=0;
  const from=clock, data=files().readRange('a.bin',0,page);
  assert.deepEqual(data,pack);
  return clock-from;
}
assert.equal(read(),0);
assert.deepEqual(notices,[]);
// A short range answer, both refusals and a broken connection all wait.
assert.equal(read(short,short),3000);
assert.deepEqual(notices,[['wait',1],['wait',2],null]);
assert.equal(read(refuse(429,'3'),refuse(503)),5000);
assert.deepEqual(notices,[['wait',3],['wait',2],null]);
assert.equal(read({error:'connection lost'}),1000);
assert.equal(blockedTime(),9000,'The guest clock must leave out every wait');
assert.throws(()=>read({status:404,data:new Uint8Array()}),/HTTP 404/);
// Without a page to ask, the last attempt fails.
assert.throws(()=>read(...Array(7).fill(short)),/Incomplete asset range/);

const signals={stop:'blob:stop',retry:['blob:0','blob:1']};
configureDownloads({signals});
clock+=60000;read(); // The host is back.
onNotice=notice=>{if(notice?.state==='retry')gone.add(signals.retry[notice.signal]);};
assert.equal(read(...Array(7).fill(refuse(429))),61000);
assert.deepEqual(notices.slice(-2),[['retry',429],null]);
assert.equal(requests,8,'The same read continues after the player retries');
onNotice=notice=>{if(notice)gone.add(signals.stop);};
assert.throws(()=>read(refuse(503)),DownloadStopped);
gone.delete(signals.stop);

// Requests that do not block share the pause and ask through a message.
clock+=60000;read();
let answers=Array(7).fill(503);
globalThis.fetch=async()=>{requests++;return new Response('{"a":1}',{status:answers.shift() ?? 200});};
const timeout=globalThis.setTimeout;
globalThis.setTimeout=(done,ms)=>timeout(()=>{clock+=ms;done();},0);
notices.length=0;
onNotice=notice=>{if(notice?.state==='retry')answerDownload(notice.id);};
assert.deepEqual(await fetchFile('https://test.invalid/index.json',r=>r.json()),{a:1});
assert.deepEqual(notices.map(n=>n && n[0]),[...Array(6).fill('wait'),'retry',null]);
answers=Array(7).fill(429);
await assert.rejects(fetchFile('https://test.invalid/index.json',r=>r.json(),{ask:false}),/HTTP 429/);
console.log('Verified waits, short answers, 429, 503, lost connections, the retry question, leaving and the guest clock.');
