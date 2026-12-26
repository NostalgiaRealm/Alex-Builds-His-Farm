import {createDialogue} from '../host/dialogue.js';
import {makeGame} from '../host/runtime.js';
import {scanCodes} from '../host/window.js';
import {createVFS} from '../host/vfs.js';
import {DownloadStopped,answerDownload,configureDownloads,fetchFile} from '../host/downloads.js';
import {layoutHash,loadRanges} from '../host/load-ranges.js';
import {installTravel} from '../host/travel.js';
import {GameExit} from '../host/machine.js';
import {openD3DContext} from '../render/d3d.js';
import {TouchAction} from '../host/touch-actions.js';
import {touchActionsForFrame} from '../host/menu-touch-actions.js';
let game,frames=0,lastScene='',lastReport=0,stopped=false,intervals=[],lastFrame=0;
let pendingPad=null, stickAxes=null;
let reportedName=null, requestedName=null, nameKeyDown=0, nameCharacters;
let pendingSize=null;
let touchEnabled=false, touchMask=0, menuLabels=false, cinematic=null;
let activity='', dialogue=null, dialogueX=false;
const buildSites=new Set(['env_etable','env_ecurie','env_poulailler']);
// Keep the browser controls clear of the native score displays, including
// when using a controller without the touch overlay.
function activityForFrame({scene,state}){
  if(state!==9)return '';
  if(scene==='course')return 'race';
  if(!buildSites.has(scene))return '';
  const word=p=>game.m.u32[p>>>2];
  if(word(0x6e3f38))return 'construction';
  if(scene==='env_etable'){
    const table=word(0x7f8560+17*4), level=table && word(table+16);
    // INombreVache's visible rule draws the two rows of cow indicators.
    if(level && word(level+0x1ca4c+8)===level+0x1b4c0)return 'cows';
  }
  return '';
}
const actionForScan=new Map([
  [scanCodes.Escape,TouchAction.escape], [scanCodes.Tab,TouchAction.book],
  [scanCodes.Enter,TouchAction.use], [scanCodes.ShiftLeft,TouchAction.shift],
  [scanCodes.Space,TouchAction.select], [scanCodes.ControlLeft,TouchAction.take],
]);
const inWorker=typeof document==='undefined';
let transport=self, pageCanvas;
const send=(kind,data={},transfer=[])=>transport.postMessage({kind,...data},transfer);
const error=err=>{
  if(stopped)return;
  stopped=true;
  if(err instanceof DownloadStopped)return; // The page is closing this session.
  if(err instanceof GameExit && err.code===0)send('quit');
  else {
    const summary=String(err), stack=err?.stack;
    send('error',{message:stack && !stack.includes(summary) ? summary+'\n'+stack : stack || summary,calls:game?.recent});
  }
};
configureDownloads({notify:notice=>{if(!stopped)send('download',{notice});}});
self.addEventListener('unhandledrejection',e=>{error(e.reason);});
// This worker belongs to one language selection. Loading and compiling can
// overlap the logo. The game loop and audio still wait for the real open.
let warming, skipFrom='logo', lakeLoad;
async function prepareFiles(locale,base,askPlayer){
  const vfs=await createVFS(locale,{baseURL:new URL('assets/',base).href,askPlayer});
  const ranges=loadRanges[locale];
  if(inWorker && ranges && self.crypto?.subtle && vfs.index.chunkBytes===8388608){
    // Pack names are content hashes. A repacked installation can always
    // fall back to the original synchronous reader.
    const bytes=new TextEncoder().encode(vfs.index.chunks.join('\n'));
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    if(Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('')===layoutHash){
      vfs.loadRanges=ranges;
      await vfs.preload(ranges.menu);
    }
  }
  return vfs;
}
let metaLoad;
function loaders(data){
  const base=new URL(data.base);
  // While the logo plays, a failure only means that open() starts over.
  const ask=data.kind!=='warm';
  const load=(path,read)=>fetchFile(new URL(path,base),read,{ask});
  return [
    ()=>metaLoad=load('game/alex.meta.json'),
    ()=>load('game/'+(!data.forceFallback && WebAssembly.Suspending && WebAssembly.promising ? 'alex.wasm':'alex.asyncify.wasm'),
      // Firefox never settles compileStreaming when the program ends early.
      r=>r.arrayBuffer().then(b=>WebAssembly.compile(b))),
    ()=>load('game/alex.codemap.bin',async r=>{
      const b=new Uint8Array(await r.arrayBuffer());
      // Only its size shows that a code map ended early.
      if(b.length<(await metaLoad)?.codeMapBytes)throw new TypeError('Incomplete download');
      return b;
    }),
    ()=>prepareFiles(data.locale,base,ask)
  ];
}
async function open(data){
  if(inWorker && !openD3DContext(data.canvas)){
    send('windowCanvasRequired');
    return;
  }
  if(!inWorker)data.canvas=pageCanvas;
  pendingSize=data;
  touchEnabled=data.touchEnabled;
  // Retry only failed downloads. An interrupted metadata fetch must not
  // start a second copy of the Wasm compiler or the asset cache.
  const [meta,wasm,map,vfs]=await Promise.all(loaders(data).map(async (load,i)=>
    (await warming?.[i]) ?? load()));
  warming=null;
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
    error,cinematic:token=>{cinematic=token;send('cinematic',{token});},log:message=>{if(data.debug)send('log',{message});},
    fileOpen:path=>{lastFile=path;if(data.debug)send('file',{path});},
    clearAudio:()=>send('clearAudio'),
    audio:(bytes,rate,channels,bits)=>{if(!stopped)send('audio',{bytes,rate,channels,bits},[bytes.buffer]);},
    present:info=>{
      game.h.travel?.present();
      if(skipFrom){
        const {lastFrame:f,cutscenes}=game.h;
        const resumed=skipFrom==='conclusion' ? f?.state===0x17 :
          f?.state===9 && (skipFrom!=='env_intro' || f.scene!=='env_intro');
        if(cutscenes.speed===1 && resumed){
          skipFrom=null;
          send('skipFinished');
        }
      }
      const now=performance.now();if(lastFrame)intervals.push(now-lastFrame);lastFrame=now;frames++;
      if(now-lastReport>1000){lastReport=now;send('present',{frames,info,intervals});intervals=[];}
    },
    frame:f=>{
      game.h.travel?.frame(f);
      updateNotebook(f);
      updateTouchActions(f);
      const token=game.h.dialogue.poll(f);
      // X/Square is also Backspace in the name editor and Select on the
      // farm and on travel pages. R3 always works, including in those cases.
      const allowX=Boolean(token && !f.editing && (f.state!==9 || f.scene==='bkgd') &&
        (f.state!==0x29 || !(touchActionsForFrame(game.m,f) & TouchAction.select)));
      if(token!==dialogue || allowX!==dialogueX){
        dialogue=token;
        dialogueX=allowX;
        send('dialogue',{token,allowX});
      }
      const current=activityForFrame(f);
      if(current!==activity){activity=current;send('activity',{activity});}
      if(f.scene!==lastScene){
        lastScene=f.scene;
        send('scene',{...f});
        // Cond_Mnu_IntroForNewGame (0x5188c0 -> 0x4174c0). The menu
        // replay returns to the title and must not download the lake.
        if(f.scene==='env_intro' && game.m.u32[0x5b9390>>>2] && vfs.loadRanges)
          lakeLoad=vfs.preload(vfs.loadRanges.lake);
        else lakeLoad=null;
      }
      if(data.debug && (game.h.frameNumber||0)%30===0)send('trace',{...f,frames,lastFile,native:game.h.trace});
      game.h.frameNumber=(game.h.frameNumber||0)+1;
    }
  };
  game=await makeGame({...data,wasm,map,meta,vfs,events});
  game.h.dialogue=createDialogue(game.m,game.h);
  installTravel(game.m,game.h,loading=>send('travel',{loading}));
  // The retail notebook passes this character list to IPT_fn_cGetValidAsciiKey.
  nameCharacters=new Set(game.m.cstr(0x5b9630));
  game.h.touchKeyEdges=new Map();
  // The retail executable enumerates DirectInput devices once. Expose a
  // centered virtual pad immediately, including when a physical pad connects later.
  if(data.gamepadSupported){
    pendingPad ??= {axes:[],buttons:[]};
    updatePad();
  }
  if(data.debug)self.alex=game;
  resize(pendingSize);
  pendingSize=null;
  game.start();
}
function updateTouchActions(frame){
  const mask=touchEnabled && !cinematic && game.h.cutscenes.speed===1 ? touchActionsForFrame(game.m,frame) : 0;
  const menu=Boolean(mask && (frame.state!==9 || frame.scene==='bkgd'));
  if(mask===touchMask && menu===menuLabels)return;
  for(const [scan,bit] of actionForScan){
    if((touchMask & bit) && !(mask & bit))game.h.touchKeyEdges.delete(scan);
  }
  if(!(mask & TouchAction.stick)){
    game.h.pendingStick=null;
    if(stickAxes){stickAxes=null;updatePad();}
  }
  touchMask=mask;
  menuLabels=menu;
  send('touchActions',{actions:Object.keys(TouchAction).filter(id=>mask & TouchAction[id]),menu});
}
// The notebook accepts one keyboard edge per native update. Keep the latest
// edit and let its original insert, Backspace and Enter routines handle it.
function updateNotebook(frame){
  const name=frame.editing ? frame.name : null;
  if(nameKeyDown){
    game.h.key(nameKeyDown,false);
    nameKeyDown=0;
    if(name!==null)return;
  }
  if(name===null){
    requestedName=null;
  }else if(requestedName){
    let letter;
    // A replacement removes the old suffix through Backspace, then appends
    // the new one. The native editor declines letters when its line is full.
    if(requestedName.value!==name && requestedName.before!==name){
      letter=requestedName.value.startsWith(name)?requestedName.value[name.length]:'\b';
      requestedName.before=name;
    }else if(requestedName.submit){
      letter='\n';
      requestedName.submit=false;
    }
    if(letter){
      const code=letter==='\n'?'Enter':letter==='\b'?'Backspace':letter===' '?'Space':
        /[0-9]/.test(letter)?'Digit'+letter:'Key'+letter.normalize('NFD')[0].toUpperCase();
      nameKeyDown=scanCodes[code]||scanCodes.Quote;
      game.h.key(nameKeyDown,true,letter>=' '?letter:undefined);
      return;
    }
  }
  if(name!==reportedName || requestedName){
    send('notebook',{name,id:requestedName?.id,characters:name===null ? undefined : [...nameCharacters].join('')});
    reportedName=name;
  }
  requestedName=null;
}
function resize(d){
  if(!game){pendingSize=d;return;}
  const {h}=game;h.width=d.width;h.height=d.height;
  h.graphics.resize(d.width,d.height,d.msaa||0);
  send('graphics',{dimensions:h.graphics.dimensions(),samples:h.graphics.supportedSamples});
}
function updatePad(){
  if(!game)return;
  // A held touchscreen stick owns X/Y. Physical buttons and further axes
  // stay live, and releasing the thumb restores the current physical X/Y.
  game.h.gamepad=stickAxes ? {
    axes:[...stickAxes,...(pendingPad?.axes.slice(2) || [])],
    buttons:pendingPad?.buttons || [],
  } : pendingPad;
}
async function receive(e){
  const d=e.data;
  try{
    if(d.signals)configureDownloads({signals:d.signals});
    if(d.waitTexts)configureDownloads({texts:d.waitTexts});
    if(d.kind==='downloadRetry'){answerDownload(d.id);return;}
    if(d.kind==='warm'){
      if(!game && !warming)warming=loaders(d).map(load=>load().catch(()=>null));
      return;
    }
    if(d.kind==='open'){await open(d);return;}
    if(d.kind==='close'){
      const alreadyStopped=stopped;
      stopped=true;
      try{await game?.h.vfs.close();}
      catch(err){stopped=alreadyStopped;send('closeFailed',{message:String(err)});return;}
      send('closed');transport.close();
      return;
    }
    if(d.kind==='gamepad'&&!stopped){
      pendingPad={axes:d.axes,buttons:d.buttons};
      updatePad();
      return;
    }
    if(d.kind==='stick'&&!stopped){
      stickAxes=(touchMask & TouchAction.stick) ? d.axes : null;
      // Preserve a short flick until the next joystick poll. A cancelled
      // gesture or a control that disappeared must never move the next scene.
      if(game && (d.axes || d.cancel))game.h.pendingStick=stickAxes;
      updatePad();
      return;
    }
    if(d.kind==='touchEnabled'){touchEnabled=d.enabled;return;}
    if(d.kind==='resize'&&!stopped){resize(d);return;}
    if(!game||stopped)return;
    const {h}=game;
    switch(d.kind){
      case 'key': {
        const edges=h.touchKeyEdges;
        if(d.touch && d.down && !(touchMask & actionForScan.get(d.scan)))break;
        if(d.cancel)edges.delete(d.scan);
        else if((d.touch||edges.has(d.scan)) && Boolean(h.keys[d.scan])!==d.down){
          if(!edges.has(d.scan))edges.set(d.scan,[]);
          edges.get(d.scan).push(d.down?128:0);
        }
        h.key(d.scan,d.down,d.letter);break;
      }
      case 'dialogueSkip':h.dialogue.request(d.token);break;
      case 'skip':
        if(h.cutscenes.request(d.token)){
          skipFrom=h.lastFrame.state===0x17?'credits':h.lastFrame.scene;
          if(skipFrom==='env_intro' && lakeLoad)h.pendingSceneLoad=lakeLoad;
          send('skipStarted');
        }
        break;
      case 'name': {
        if(!h.lastFrame?.editing)break;
        const value=Array.from(d.value.normalize('NFC')).filter(c=>c>=' ' && nameCharacters.has(c)).join('').trimStart();
        requestedName={value,id:d.id,submit:d.submit};
        break;
      }
      case 'release':h.pendingStick=null;h.touchKeyEdges.clear();for(let i=0;i<256;i++)if(h.keys[i])h.key(i,false);h.mouse.buttons=0;break;
      case 'mouse': {
        const p=h.graphics.toGame(d.x,d.y,d.viewportWidth,d.viewportHeight);
        h.mouse.dx+=p.x-(h.mouse.x??p.x);h.mouse.dy+=p.y-(h.mouse.y??p.y);
        Object.assign(h.mouse,{x:p.x,y:p.y,buttons:d.buttons});break;
      }
    }
  }catch(err){error(err);}
}
// Each play session owns either a dedicated worker or a same-origin frame.
// Removing that realm also stops all its guest threads, timers and requests.
if(inWorker){
  self.onmessage=receive;
  send('ready');
}else{
  window.connectGameFrame=(canvas,port)=>{
    pageCanvas=canvas;
    transport=port;
    port.onmessage=receive;
    send('ready');
  };
}
