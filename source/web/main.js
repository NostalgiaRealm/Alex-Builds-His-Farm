import {controllerAxes,ControllerKeyboard} from './controller.js';
import {ControllerNavigation} from './controller-navigation.js';
import {languages} from './locale.js';
import {CutsceneSkipInput} from './skip-input.js';
import {scanCodes} from '../host/window.js';
import {DownloadNotice,Reload,createSignals} from './download-notice.js';
const $=s=>document.getElementById(s);
const pref='playmobil_alex.';
const read=(key,d)=>{try{return JSON.parse(localStorage.getItem(pref+key))??d;}catch{return d;}};
const save=(key,v)=>{try{localStorage.setItem(pref+key,JSON.stringify(v));}catch{}};
const preferred=navigator.languages?.map(s=>s.toLowerCase().startsWith('pt')?'pt-BR':s.slice(0,2)).find(k=>languages[k])||'en';
let lang=read('language',preferred);if(!languages[lang])lang=preferred;
let settings=read('display',{resolution:'auto',scale:100,msaa:0});
let worker=null,context=null,nextAudio=0,sources=new Set(),session=0,scene='',closeOK=null;
let workerReady=false,warmWorker=null;
let dialogue=null, dialogueX=false;
const skipInput=new CutsceneSkipInput(token=>{
  if(token==='logo')engine(session);else send(token===dialogue?'dialogueSkip':'skip',{token});
});
const base=new URL('./',document.baseURI);
const params=new URLSearchParams(location.search);
const debug=params.has('debug');
const touchMedia=matchMedia('(any-pointer:coarse)');
let touchEnabled=touchMedia.matches;
const touchControls=Array.from(document.querySelectorAll('#stick,#touch button'));
let menuLabels=false;
const diagnostics={frames:0,intervals:[],requests:[],traces:[],errors:[],pcmFrames:0};
diagnostics.reads=[];
let recording=null, audioTap=null, recorded=[];
if(debug){
  window.alexDiagnostics=diagnostics;
  window.alexRecording={
    start(){
      if(recording?.state==='recording')return;
      audioTap ||= context.createMediaStreamDestination();recorded=[];
      recording=new MediaRecorder(audioTap.stream);
      recording.ondataavailable=event=>{if(event.data.size)recorded.push(event.data);};
      recording.start();
    },
    stop(){
      return new Promise(resolve=>{recording.onstop=async()=>resolve(Array.from(new Uint8Array(await new Blob(recorded).arrayBuffer())));recording.stop();});
    }
  };
}
function localized(){
  const l=languages[lang];
  document.documentElement.lang=lang;document.title=l.title+' • Playmobil';
  for(const [id,key] of Object.entries({title:'title',prompt:'choose','display-title':'settings','resolution-label':'resolution','scale-label':'scale',cancel:'cancel',apply:'apply',select:'select',use:'use'}))$(id).textContent=l[key];
  $('play').firstChild.textContent=l.play+' ';
  $('activate').textContent=l.play+' ▶';
  for(const [id,key] of Object.entries({switch:'language',settings:'settings',fullscreen:'fullscreen',keyboard:'keyboard'})){$(id).title=l[key];$(id).setAttribute('aria-label',l[key]);}
  $('resolution').options[0].textContent=l.auto;$('skip').textContent=l.skip;
  $('stick').setAttribute('aria-label',l.movement);
  labelActions();
}
function labelActions(){
  const l=languages[lang];
  $('use').textContent=menuLabels?'OK':l.use;
  $('book').textContent=l.book;
  $('take').textContent=l.take;
  $('shift').textContent=l.run;
  for(const [id,label] of [['escape',menuLabels?l.back:l.menu],['shift',l.run]]){
    $(id).title=label;
    $(id).setAttribute('aria-label',label);
  }
  $('escape').textContent=menuLabels?'↩':'☰';
}
for(const [k,l] of Object.entries(languages)){
  const label=document.createElement('label'),input=document.createElement('input'),span=document.createElement('span');
  label.className='language';input.type='radio';input.name='language';input.value=k;input.checked=k===lang;span.lang=k;span.textContent=l.name;
  input.addEventListener('change',()=>{lang=k;localized();});label.append(input,span);$('options').append(label);
}
for(let n=25;n<=200;n+=25)$('scale').add(new Option(n+'%',n));
localized();
let loadingTimer;
function status(msg,loading=false){
  clearTimeout(loadingTimer);loadingTimer=undefined;
  const label=$('status');
  label.classList.toggle('loading',loading);
  label.hidden=!msg;
  label.textContent=msg;
}
function beginLoading(){
  // Keep short skips free of flashes. A worker can be occupied loading the
  // next scene, so both this delay and the animation belong to the page.
  if(loadingTimer!==undefined || !$('status').hidden)return;
  loadingTimer=setTimeout(()=>status(languages[lang].loading,true),180);
}
function finishLoading(){
  if(loadingTimer!==undefined || $('status').classList.contains('loading'))status('');
}
function send(kind,data={}){worker?.postMessage({kind,...data});}
const downloadNotice=new DownloadNotice($('player'),()=>languages[lang]);
// The worker module and the logo load outside the worker's own downloads.
const engineReload=new Reload(downloadNotice), logoReload=new Reload(downloadNotice,4);
function showDownload(notice){
  const target=worker;
  downloadNotice.show(notice,()=>{
    if(notice.signal!==undefined)target.signals.retry(notice.signal);
    target.postMessage({kind:'downloadRetry',id:notice.id});
  });
}
let rearmPad=false;
const gameKeySources=new Map();
const stick=$('stick');
let stickPointer=null;
let stagePointer=null;
function setGameKey(source,scan,letter,cancel=false){
  const previous=gameKeySources.get(source);
  if(previous===scan)return;
  const touch=typeof source==='number';
  if(previous){
    gameKeySources.delete(source);
    if(!Array.from(gameKeySources.values()).includes(previous))
      send('key',{scan:previous,down:false,touch,cancel});
  }
  if(scan){
    const alreadyHeld=Array.from(gameKeySources.values()).includes(scan);
    gameKeySources.set(source,scan);
    if(!alreadyHeld)send('key',{scan,down:true,letter,touch});
  }
}
function release(){
  padKeyboard.reset();
  gameKeySources.clear();
  releaseStick();
  stagePointer=null;
  send('release');
  if(tick.lastPad!=null){send('gamepad',{axes:[],buttons:[]});tick.lastPad=null;}
  rearmPad=true;
}
function showTouchActions(actions=[],menu=false){
  for(const el of touchControls){
    const hide=!actions.includes(el.id);
    if(hide && !el.hidden){
      if(el===stick)releaseStick();
      for(const [id,scan] of gameKeySources){
        if(typeof id==='number' && scan===Number(el.dataset.scan)){
          setGameKey(id,undefined,undefined,true);
          if(el.hasPointerCapture(id))el.releasePointerCapture(id);
        }
      }
    }
    el.hidden=hide;
  }
  if(menuLabels!==menu){menuLabels=menu;labelActions();}
}
function enableTouch(enabled){
  touchEnabled=enabled;
  $('player').classList.toggle('touch-input',enabled);
  if(!enabled)showTouchActions();
  send('touchEnabled',{enabled});
}
enableTouch(touchEnabled);
touchMedia.addEventListener('change',()=>enableTouch(touchMedia.matches));
// A hybrid laptop may advertise only its mouse even while the screen is in use.
document.addEventListener('pointerdown',e=>{
  if(!touchEnabled && e.pointerType==='touch')enableTouch(true);
},true);
// Ordinary speech leaves the stick, choice buttons and notebook active.
function updateSkip(){
  const button=$('skip');
  button.hidden=!(scene || dialogue);
  button.setAttribute('aria-keyshortcuts',!scene && nativeName!==null?'F2':'E');
}
function showScene(token){
  scene=token||'';
  if(scene){dialogue=null;dialogueX=false;}
  updateSkip();
  $('player').classList.toggle('cinematic',Boolean(scene));
  if(scene){
    releaseStick();
    for(const source of gameKeySources.keys())
      if(typeof source==='number')setGameKey(source,undefined,undefined,true);
  }
}
function size(){
  const cw=$('stage').clientWidth||innerWidth,ch=$('stage').clientHeight||innerHeight;
  const n=settings.resolution==='auto'?ch*devicePixelRatio:Number(settings.resolution.split('×')[1]);
  const height=Math.max(1,Math.round(n*settings.scale/100)),width=Math.max(1,Math.round(n*cw/ch*settings.scale/100));
  return {width,height,msaa:settings.msaa};
}
const resize=()=>{if(worker)send('resize',size());};
new ResizeObserver(resize).observe($('stage'));
document.addEventListener('fullscreenchange',resize);visualViewport?.addEventListener('resize',resize);
function watchDpr(){matchMedia('(resolution: '+devicePixelRatio+'dppx)').addEventListener('change',()=>{resize();watchDpr();},{once:true});}watchDpr();
function stopSound(){
  for(const source of sources){try{source.stop();}catch{}}
  sources.clear();
  // An empty queue has no scheduled end. The next buffer takes its start
  // time from the AudioContext that will play it, including after a switch.
  nextAudio=0;
}
function resumeSound(){
  if(document.hidden || $('player').hidden || $('switch').disabled || !context)return;
  if(context.state==='suspended' || context.state==='interrupted'){
    // Some devices allow resume on return, others require a fresh gesture.
    context.resume().catch(()=>{});
  }
}
document.addEventListener('visibilitychange',resumeSound);
window.addEventListener('pageshow',resumeSound);
document.addEventListener('pointerup',resumeSound,true);
document.addEventListener('keydown',resumeSound,true);
function audio({bytes,rate,channels,bits}){
  if(context?.state!=='running')return;
  const samples=bits===16?new Int16Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/2):bytes;
  const frames=Math.floor(samples.length/channels);if(!frames)return;
  diagnostics.pcmFrames+=frames;
  const buf=context.createBuffer(channels,frames,rate);
  for(let ch=0;ch<channels;ch++){
    const dest=buf.getChannelData(ch);
    for(let i=0,k=ch;i<frames;i++,k+=channels)dest[i]=bits===16?samples[k]/32768:(samples[k]-128)/128;
  }
  const src=context.createBufferSource();src.buffer=buf;src.connect(context.destination);if(audioTap)src.connect(audioTap);
  nextAudio=Math.max(context.currentTime+.012,nextAudio);src.start(nextAudio);nextAudio+=buf.duration;
  sources.add(src);src.onended=()=>sources.delete(src);
}
function report(e){
  downloadNotice.show(null);
  cancelWarmWorker();
  const message=e?languages[lang].failed+'\n'+e:languages[lang].failed;
  diagnostics.errors.push(String(e||message));status(message);console.error(e||message);
}
function got(d){
  switch(d.kind){
    case 'error':report(d.message);if(debug)console.error(d.calls);break;
    case 'quit':chooser();break;
    case 'download':showDownload(d.notice);break;
    case 'closed':closeOK?.();break;
    case 'closeFailed':closeOK?.(d.message);break;
    case 'audio':audio(d);break;
    case 'clearAudio':stopSound();break;
    case 'travel':if(d.loading)beginLoading();else finishLoading();break;
    case 'skipStarted':beginLoading();break;
    case 'skipFinished':finishLoading();break;
    case 'present':diagnostics.frames=d.frames;diagnostics.intervals.push(...d.intervals);if(diagnostics.intervals.length>18000)diagnostics.intervals.splice(0,9000);break;
    case 'scene':releaseStick();diagnostics.scene=d.scene;break;
    case 'activity':
      if(d.activity)$('player').dataset.activity=d.activity;
      else delete $('player').dataset.activity;
      break;
    case 'notebook':notebook(d);break;
    case 'touchActions':showTouchActions(d.actions,d.menu);break;
    case 'cinematic':showScene(d.token);break;
    case 'dialogue':dialogue=d.token;dialogueX=d.allowX;updateSkip();break;
    case 'graphics':
      diagnostics.graphics=d.dimensions;
      if($('panel').open)updateDisplayPanel();
      break;
    case 'file':diagnostics.requests.push(d.path);break;
    case 'read':diagnostics.reads.push(d);break;
    case 'trace':diagnostics.traces.push(d);break;
    case 'log':console.debug(d.message);break;
  }
}
function windowEngine(canvas){
  const frame=document.createElement('iframe');
  frame.hidden=true;
  const channel=new MessageChannel(), target=channel.port1;
  target.terminate=()=>{target.close();channel.port2.close();frame.remove();};
  frame.onload=()=>{
    // A refused frame or module leaves no function to call.
    if(typeof frame.contentWindow.connectGameFrame!=='function'){target.onerror?.({});return;}
    try {frame.contentWindow.connectGameFrame(canvas,channel.port2);}
    catch(error){target.onerror?.(error);}
  };
  frame.src=new URL('engine-frame.html',base);
  $('player').append(frame);
  return target;
}
function makeWorker(){
  const target=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
  target.signals=createSignals();
  const terminate=target.terminate.bind(target);
  target.terminate=()=>{terminate();target.signals.close();};
  return target;
}
function edition(){return {locale:lang,base:base.href,forceFallback:debug&&params.has('asyncify')};}
function cancelWarmWorker(){
  warmWorker?.target.terminate();
  warmWorker=null;
}
function warmEngine(){
  if(!HTMLCanvasElement.prototype.transferControlToOffscreen)return;
  // Start loading the selected edition while the original logo plays. No
  // canvas, controls or game loop are handed over until engine() runs.
  try{
    const warm=warmWorker={target:makeWorker(),ready:false};
    warm.target.onmessage=({data})=>{
      if(warmWorker!==warm)return;
      if(data.kind==='ready')warm.ready=true;
      if(data.kind==='download')warm.download=data.notice;
      if(data.kind==='error')cancelWarmWorker();
    };
    warm.target.onerror=event=>{
      if(warmWorker!==warm)return;
      event.preventDefault();
      cancelWarmWorker();
    };
    warm.target.postMessage({kind:'warm',signals:warm.target.signals.urls,...edition()});
  }catch{cancelWarmWorker();} // Normal launch can retry when the logo ends.
}
function engine(id,requireWindow=false){
  if(id!==session||worker)return;
  logoReload.cancel();
  const video=$('logo');video.onended=null;video.onerror=null;video.pause();video.hidden=true;showScene(null);
  beginLoading();$('player').classList.add('playing');
  const c=document.createElement('canvas');c.tabIndex=0;$('stage').replaceChildren(c);
  try{
    const surface=!requireWindow && c.transferControlToOffscreen?.();
    if(!surface)cancelWarmWorker();
    const warm=warmWorker;
    warmWorker=null;
    const target=surface ? warm?.target || makeWorker() : windowEngine(c);
    worker=target;workerReady=false;
    if(warm?.download)showDownload(warm.download);
    const open=()=>{
      const {waiting,loadFailed,retry}=languages[lang];
      target.postMessage({kind:'open',waitTexts:{waiting,loadFailed,retry},signals:target.signals?.urls,...edition(),touchEnabled,gamepadSupported:touchEnabled || typeof navigator.getGamepads==='function' || navigator.maxTouchPoints>0,canvas:surface,debug,traceCalls:params.has('calls'),...size()},surface?[surface]:[]);
      workerReady=true;
      engineReload.reset();
    };
    target.onerror=e=>{
      if(worker!==target||session!==id)return;
      if(!workerReady){
        target.terminate();worker=null;
        // A script error has a message. A module that did not load has none.
        if(!e.message){engineReload.again('worker.js',()=>engine(id,requireWindow));return;}
      }
      if(closeOK)closeOK(e.message||languages[lang].failed);else report(e.message);
    };
    target.onmessage=({data})=>{
      if(worker!==target||session!==id)return;
      if(data.kind==='windowCanvasRequired' && surface){
        if(closeOK)return;
        target.terminate();worker=null;workerReady=false;
        engine(id,true);
        return;
      }
      if(data.kind==='ready')open();
      else got(data);
    };
    if(warm?.ready)open();
    c.focus();
  }catch(error){report(error.message);}
}
async function start(event){
  if(!$('player').hidden)return;
  skipInput.update('pad',Boolean(currentPad()?.buttons[2]?.pressed),null);
  Object.assign(diagnostics,{frames:0,intervals:[],requests:[],reads:[],traces:[],errors:[],pcmFrames:0,scene:null,graphics:null});
  tick.lastPad=null;const id=++session;save('language',lang);$('chooser').hidden=true;$('player').hidden=false;
  try{
    const output=new AudioContext();
    context=output;
    output.onstatechange=()=>{
      if(context===output && output.state!=='running')stopSound();
    };
    // On browsers requiring a trusted page gesture, a controller press alone
    // can leave startup pending. Keep a real, localized Play button reachable.
    if(event?.isTrusted===false){
      $('activate').hidden=false;
      $('activate').focus();
    }
    const resumed=output.resume();
    // Chrome needs the Play gesture for fullscreen. Request it on the page
    // so the movie, skippable 3D introduction and controls stay together.
    if(event?.isTrusted && touchEnabled && innerWidth<innerHeight &&
       !fullscreenButton.hidden && !document.fullscreenElement && !document.webkitFullscreenElement)
      toggleFullscreen();
    await resumed;
    if(id!==session)return;
    $('activate').hidden=true;
    const video=$('logo');video.src=new URL('media/logo.mp4',base);video.hidden=false;showScene('logo');
    video.onended=()=>engine(id);
    video.onerror=()=>logoReload.again('logo.mp4',()=>{
      if(id!==session||worker)return;
      video.load();video.play().catch(()=>{});
    },()=>engine(id));
    video.onplaying=()=>logoReload.reset();
    warmEngine();
    await video.play();
  }catch(e){if(id===session&&!worker&&!$('logo').error)report(e.message);}
}
async function chooser(){
  if($('switch').disabled)return;
  $('switch').disabled=true;
  cancelWarmWorker();
  engineReload.cancel();logoReload.cancel();
  finishLoading();
  release();stopSound();
  // A game that waits for the server cannot hear the request to close and
  // save. Take it out of its read first.
  if(downloadNotice.visible)worker?.signals?.stop();
  downloadNotice.show(null);
  if(worker && workerReady){
    const closeError=await new Promise(resolve=>{closeOK=resolve;worker.postMessage({kind:'close'});});
    closeOK=null;
    if(closeError){
      status(languages[lang].saveFailed+'\n'+closeError);
      $('switch').disabled=false;
      return;
    }
  }
  ++session;worker?.terminate();worker=null;workerReady=false;
  $('activate').hidden=true;
  dialogue=null;dialogueX=false;
  notebook({name:null});
  delete $('player').dataset.activity;
  showTouchActions();
  showScene(null);$('panel').close();
  const video=$('logo');video.onended=null;video.onerror=null;video.pause();video.removeAttribute('src');video.load();
  await context?.close();context=null;audioTap=null;recording=null;$('stage').replaceChildren();$('player').classList.remove('playing');$('player').hidden=true;$('chooser').hidden=false;status('');$('play').focus();
  $('switch').disabled=false;
}
$('switch').onclick=chooser;$('play').onclick=start;$('activate').onclick=resumeSound;
const fullscreenButton=$('fullscreen');
const fullscreenRoot=document.documentElement;
const requestFullscreen=fullscreenRoot.requestFullscreen || fullscreenRoot.webkitRequestFullscreen;
const exitFullscreen=document.exitFullscreen || document.webkitExitFullscreen;
fullscreenButton.hidden=!(document.fullscreenEnabled ?? document.webkitFullscreenEnabled) ||
  !requestFullscreen || !exitFullscreen;
async function toggleFullscreen(){
  try {
    if(document.fullscreenElement || document.webkitFullscreenElement) await exitFullscreen.call(document);
    else await requestFullscreen.call(fullscreenRoot,{navigationUI:'hide'});
  } catch(error) {
    console.warn('Fullscreen change failed',error);
  }
}
fullscreenButton.onclick=toggleFullscreen;
function updateDisplayPanel(){
  const actual=diagnostics.graphics,field=$('msaa');
  field.disabled=!actual;
  for(const option of field.options){
    option.disabled=Boolean(actual&&!actual.supportedSamples.includes(+option.value));
  }
  if(actual&&!actual.supportedSamples.includes(+field.value))field.value=actual.samples;
  $('effective').value=actual?actual.width+' × '+actual.height+' · MSAA '+(actual.samples?actual.samples+'×':languages[lang].off):'';
}
$('settings').onclick=()=>{
  release();$('resolution').value=settings.resolution;$('scale').value=settings.scale;
  $('msaa').replaceChildren(...[0,2,4,8].map(n=>new Option(n?n+'×':languages[lang].off,n)));
  $('msaa').value=settings.msaa;
  updateDisplayPanel();
  $('panel').showModal();
};
$('panel').addEventListener('close',()=>{if($('panel').returnValue==='apply'){settings={resolution:$('resolution').value,scale:+$('scale').value,msaa:+$('msaa').value};save('display',settings);resize();}$('panel').returnValue='';});
document.addEventListener('keydown',e=>key(e,true));document.addEventListener('keyup',e=>key(e,false));
function key(e,down){
  if(!down){
    const releasedSkip=skipInput.update(e.code,false,null);
    const releasedGameKey=gameKeySources.has(e.code);
    if(releasedGameKey)setGameKey(e.code);
    if(releasedSkip||releasedGameKey)e.preventDefault();
    return;
  }
  const active=!$('player').hidden&&!$('panel').open&&e.target!==$('typing');
  const buttonKey=e.target===$('skip')&&(e.code==='Enter'||e.code==='Space');
  // E is a valid letter in a save name, even with focus on the canvas.
  const editing=!scene && nativeName!==null;
  if(e.code===(editing?'F2':'KeyE')||buttonKey||skipInput.owns(e.code)){
    const enabled=active || (editing && e.code==='F2' && !$('panel').open);
    if(skipInput.update(e.code,true,enabled?scene || dialogue:null,e.repeat)){e.preventDefault();return;}
  }
  const activatesButton=(e.code==='Enter'||e.code==='Space')&&
    (e.target.closest?.('#toolbar button,#download button')||e.target===$('keyboard'));
  if(!active||activatesButton||(scene&&e.code==='Tab'))return;
  if(!worker||!scanCodes[e.code])return;
  e.preventDefault();
  if(!e.repeat)setGameKey(e.code,scanCodes[e.code],e.key.length===1?e.key:undefined);
}
function moveStick(e){
  const box=stick.getBoundingClientRect();
  const radius=box.width/2;
  if(!radius)return;
  const dx=e.clientX-(box.left+radius), dy=e.clientY-(box.top+box.height/2);
  const distance=Math.hypot(dx,dy);
  const travel=distance ? Math.min(distance,radius)/distance*0.6 : 0;
  stick.style.setProperty('--stick-x',dx*travel+'px');
  stick.style.setProperty('--stick-y',dy*travel+'px');
  // RedCat's stick has a 12% radial dead zone and clamps at the rim.
  const strength=Math.max(0,(Math.min(distance/radius,1)-0.12)/0.88);
  // Alex tests each joystick axis against half its native range. Give a
  // gentle push the same directions as a full push at this angle, including
  // both directions on diagonals. The game's own code controls walking speed.
  function nativeAxis(delta){
    if(!strength)return 0;
    const component=Math.abs(delta)/distance;
    const minimum=component>0.5 ? 0.501 : 0;
    const maximum=minimum ? Math.max(component,minimum) : Math.min(component,0.499);
    return Math.sign(delta)*(minimum+(maximum-minimum)*strength);
  }
  send('stick',{axes:[nativeAxis(dx),nativeAxis(dy)]});
}
function releaseStick(cancel=true){
  if(stickPointer===null)return;
  const id=stickPointer;
  stickPointer=null;
  stick.style.removeProperty('--stick-x');
  stick.style.removeProperty('--stick-y');
  if(stick.hasPointerCapture(id))stick.releasePointerCapture(id);
  send('stick',{axes:null,cancel});
}
stick.onpointerdown=e=>{
  if(e.button!==0 || stickPointer!==null || stick.hidden || scene || $('panel').open)return;
  e.preventDefault();
  stickPointer=e.pointerId;
  stick.setPointerCapture(stickPointer);
  moveStick(e);
};
stick.onpointermove=e=>{if(e.pointerId===stickPointer)moveStick(e);};
for(const type of ['pointerup','pointercancel','lostpointercapture']){
  stick.addEventListener(type,e=>{if(e.pointerId===stickPointer)releaseStick(type!=='pointerup');});
}
stick.oncontextmenu=e=>e.preventDefault();
window.addEventListener('resize',()=>releaseStick());
for(const el of document.querySelectorAll('[data-scan]')){
  el.onpointerdown=e=>{
    if(e.button!==0 || el.hidden || scene || $('panel').open)return;
    e.preventDefault();el.setPointerCapture(e.pointerId);
    setGameKey(e.pointerId,+el.dataset.scan);
  };
  for(const type of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(type,e=>{
    setGameKey(e.pointerId,undefined,undefined,type!=='pointerup');
  });
}
const skipButton=$('skip');
skipButton.onpointerdown=e=>{
  if(e.button!==0||(!e.isPrimary&&e.pointerType!=='touch'))return;
  e.preventDefault();skipButton.setPointerCapture(e.pointerId);
  skipInput.update('pointer'+e.pointerId,true,scene || dialogue);
};
for(const type of ['pointerup','pointercancel']){
  document.addEventListener(type,e=>skipInput.update('pointer'+e.pointerId,false,null),true);
}
// Assistive technology can activate a button without any pointer or key event.
skipButton.onclick=e=>{if(e.detail===0)skipInput.click(scene || dialogue);};
const stage=$('stage');
function mouse(e){
  if(!worker||$('panel').open)return;
  if(e.type==='pointerdown'){
    if(stagePointer!==null && stagePointer!==e.pointerId)return;
    stagePointer=e.pointerId;stage.setPointerCapture(e.pointerId);
  }else if(stagePointer!==e.pointerId){
    // Hover from a mouse or pen is valid. A drag cleared by focus loss or
    // a dialog needs a new press before it can affect the game again.
    if(stagePointer!==null||e.pointerType==='touch'||e.type!=='pointermove'||e.buttons)return;
  }
  const ended=e.type==='pointerup'||e.type==='pointercancel'||e.type==='lostpointercapture';
  if(ended)stagePointer=null;
  const r=stage.getBoundingClientRect();
  send('mouse',{x:e.clientX-r.left,y:e.clientY-r.top,viewportWidth:r.width,viewportHeight:r.height,buttons:ended?0:e.buttons});
}
for(const n of ['pointermove','pointerdown','pointerup','pointercancel','lostpointercapture'])stage.addEventListener(n,mouse);
const typing=$('typing');
let nativeName=null, nameEditId=0, pendingNameId=null, composing=false;
const padKeyboard=new ControllerKeyboard($('player'),typing,setName);
const padNavigation=new ControllerNavigation();
function notebook({name,id,characters}){
  nativeName=name;
  updateSkip();
  $('keyboard').disabled=name===null;
  if(name===null){
    pendingNameId=null;composing=false;typing.blur();typing.value='';
  }else if(pendingNameId===null || pendingNameId===id){
    pendingNameId=null;
    if(!composing && typing.value!==name)typing.value=name;
  }
  padKeyboard.notebook(name,characters);
}
$('keyboard').onclick=()=>typing.focus({preventScroll:true});
function setName(submit=false){
  if(nativeName===null)return;
  pendingNameId=++nameEditId;
  send('name',{value:typing.value,id:pendingNameId,submit});
}
typing.addEventListener('compositionstart',()=>{composing=true;});
typing.addEventListener('compositionend',()=>{composing=false;setName();});
typing.oninput=e=>{if(!composing&&!e.isComposing)setName();};
function submitName(){
  typing.blur();
  setName(true);
}
typing.onbeforeinput=e=>{
  if(!composing && !e.isComposing && (e.inputType==='insertLineBreak'||e.inputType==='insertParagraph')){
    e.preventDefault();submitName();
  }
};
typing.onkeydown=e=>{
  if(!composing && !e.isComposing && e.key==='Enter'){
    e.preventDefault();submitName();
  }
};
$('use').addEventListener('pointerdown',e=>{
  if(e.button!==0 || nativeName===null || (document.activeElement!==typing && pendingNameId===null))return;
  e.preventDefault();e.stopImmediatePropagation();submitName();
},true);
function blur(){release();padNavigation.reset();skipInput.blur();}
window.addEventListener('blur',blur);document.addEventListener('visibilitychange',()=>{if(document.hidden)blur();});
const currentPad=()=>Array.from(navigator.getGamepads?.()||[]).find(Boolean);
const blockedPadButtons=new Set();
function tick(){
  const gamepad=currentPad();
  const active=!document.hidden && document.hasFocus();
  const inPlayer=!$('player').hidden;
  const navigating=padNavigation.toolbar || $('panel').open || padNavigation.waitForRelease;
  const canSkip=active && inPlayer && !navigating && !rearmPad;
  const ownsPad=skipInput.update('pad',Boolean(gamepad?.buttons[2]?.pressed),
    canSkip ? scene || (dialogueX && dialogue) : null);
  const ownsR3=skipInput.update('padR3',Boolean(gamepad?.buttons[11]?.pressed),
    canSkip ? scene || dialogue : null);
  if(active && gamepad){
    const buttons=gamepad.buttons.map((b,i)=>{
      if(!b.pressed)blockedPadButtons.delete(i);
      else if(rearmPad)blockedPadButtons.add(i);
      return Boolean(b.pressed && !blockedPadButtons.has(i) && !(i===2 && (scene||ownsPad)) && !(i===11 && ownsR3));
    });
    rearmPad=false;
    const axes=controllerAxes(gamepad.axes,buttons,gamepad.mapping);
    if((!padNavigation.toolbar && !$('panel').open && downloadNotice.pad(buttons)) || padNavigation.update(axes,buttons)){
      axes.fill(0);
      buttons.fill(false);
    }else{
      padKeyboard.update(axes,buttons,nativeName);
      if(buttons[9] && !scene)buttons[1]=true;
    }
    const state=JSON.stringify([axes,buttons]);
    if(worker && state!==tick.lastPad){tick.lastPad=state;send('gamepad',{axes,buttons});}
  }
  if(!gamepad){
    if(tick.connected){padNavigation.reset();padKeyboard.reset();}
    blockedPadButtons.clear();
    if(active)rearmPad=false;
  }
  if(tick.connected!==Boolean(gamepad)){
    tick.connected=Boolean(gamepad);
    $('skip').classList.toggle('gamepad',tick.connected);
  }
  if(worker && (!active||!gamepad) && tick.lastPad!=null){tick.lastPad=null;send('gamepad',{axes:[],buttons:[]});}
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
