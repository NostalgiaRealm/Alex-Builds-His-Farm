import {makeGame} from '../host/runtime.js';
import {scanCodes} from '../host/window.js';
import {createVFS} from '../host/vfs.js';
import {GameExit} from '../host/machine.js';
let game,frames=0,lastScene='',lastReport=0,stopped=false,intervals=[],lastFrame=0;
let typing=Promise.resolve(),pendingPad=null;
let pendingSize=null;
const send=(kind,data={})=>postMessage({kind,...data});
const error=err=>{
  if(stopped)return;
  stopped=true;
  if(err instanceof GameExit && err.code===0)send('quit');
  else send('error',{message:err?.stack||String(err),calls:game?.recent});
};
self.addEventListener('unhandledrejection',e=>{error(e.reason);});
async function open(data){
  pendingSize=data;
  const base=new URL(data.base);
  const fetchOK=async path=>{const r=await fetch(new URL(path,base));if(!r.ok)throw Error(path+' '+r.status);return r;};
  const [meta,wasm,map,vfs]=await Promise.all([
    fetchOK('game/alex.meta.json').then(r=>r.json()),
    fetchOK('game/'+(!data.forceFallback && WebAssembly.Suspending && WebAssembly.promising ? 'alex.wasm':'alex.asyncify.wasm')).then(r=>WebAssembly.compileStreaming(r)),
    fetchOK('game/alex.codemap.bin').then(r=>r.arrayBuffer()).then(b=>new Uint8Array(b)),
    createVFS(data.locale,{baseURL:new URL('assets/',base).href})
  ]);
  let lastFile='';
  if(data.debug){
    const observed=new Set();
    vfs.onRead=(path,position,count)=>{
      if(!/\.(mpu|apm|bnm)$/i.test(path))return;
      const key=lastScene+'|'+path;
      if(observed.has(key))return;
      observed.add(key);
      send('read',{path,position,count,scene:lastScene,time:performance.now()});
    };
  }
  const events={
    error,cinematic:token=>send('cinematic',{token}),log:message=>{if(data.debug)send('log',{message});},
    fileOpen:path=>{lastFile=path;if(data.debug)send('file',{path});},
    clearAudio:()=>send('clearAudio'),
    audio:(bytes,rate,channels,bits)=>{if(!stopped)postMessage({kind:'audio',bytes,rate,channels,bits},[bytes.buffer]);},
    present:info=>{
      const now=performance.now();if(lastFrame)intervals.push(now-lastFrame);lastFrame=now;frames++;
      if(now-lastReport>1000){lastReport=now;send('present',{frames,info,intervals});intervals=[];}
    },
    frame:f=>{
      if(f.scene!==lastScene){lastScene=f.scene;send('scene',{...f});}
      if(data.debug && (game.h.frameNumber||0)%30===0)send('trace',{...f,frames,lastFile,native:game.h.trace});
      game.h.frameNumber=(game.h.frameNumber||0)+1;
    }
  };
  game=await makeGame({...data,wasm,map,meta,vfs,events});
  // The retail executable enumerates DirectInput devices once. Expose a
  // centered virtual pad immediately, including when a physical pad connects later.
  if(data.gamepadSupported)game.h.gamepad=pendingPad||{axes:[],buttons:[]};
  if(data.debug)self.alex=game;
  resize(pendingSize);
  pendingSize=null;
  game.start();
}
function resize(d){
  if(!game){pendingSize=d;return;}
  const {h}=game;h.width=d.width;h.height=d.height;
  h.graphics.resize(d.width,d.height,d.msaa||0);
  send('graphics',{dimensions:h.graphics.dimensions(),samples:h.graphics.supportedSamples});
}
self.onmessage=async e=>{
  const d=e.data;
  try{
    if(d.kind==='open'){await open(d);return;}
    if(d.kind==='close'){
      const alreadyStopped=stopped;
      stopped=true;
      try{await game?.h.vfs.close();}
      catch(err){stopped=alreadyStopped;send('closeFailed',{message:String(err)});return;}
      send('closed');close();
      return;
    }
    if(d.kind==='gamepad'&&!stopped){
      pendingPad={axes:d.axes,buttons:d.buttons};
      if(game)game.h.gamepad=pendingPad;
      return;
    }
    if(d.kind==='resize'&&!stopped){resize(d);return;}
    if(!game||stopped)return;
    const {h}=game;
    switch(d.kind){
      case 'key':h.key(d.scan,d.down,d.letter);break;
      case 'skip':h.cutscenes.request(d.token);break;
      case 'type': {
        typing=typing.then(async()=>{for(const letter of d.value){
          if(stopped)return;
          const code = letter==='\n'?'Enter':letter==='\b'?'Backspace':letter===' '?'Space':/\d/.test(letter)?'Digit'+letter:'Key'+letter.normalize('NFD')[0].toUpperCase();
          const scan=scanCodes[code]||scanCodes.Quote;
          h.key(scan,true,letter>=' '?letter:undefined);
          await new Promise(resolve=>setTimeout(resolve,110));
          h.key(scan,false);
          await new Promise(resolve=>setTimeout(resolve,80));
        }});
        await typing;
        break;
      }
      case 'release':for(let i=0;i<256;i++)if(h.keys[i])h.key(i,false);h.mouse.buttons=0;break;
      case 'mouse': {
        const p=h.graphics.toGame(d.x,d.y,d.viewportWidth,d.viewportHeight);
        h.mouse.dx+=p.x-(h.mouse.x??p.x);h.mouse.dy+=p.y-(h.mouse.y??p.y);
        Object.assign(h.mouse,{x:p.x,y:p.y,buttons:d.buttons});break;
      }
    }
  }catch(err){error(err);}
};
// The page can discard a worker whose module never finished loading.
// Only start the game after it knows the close handler is installed.
send('ready');
