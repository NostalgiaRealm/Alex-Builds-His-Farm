import {languages} from './locale.js';
import {CutsceneSkipInput} from './skip-input.js';
import {scanCodes} from '../host/window.js';
const $=s=>document.getElementById(s);
const pref='playmobil_alex.';
const read=(key,d)=>{try{return JSON.parse(localStorage.getItem(pref+key))??d;}catch{return d;}};
const save=(key,v)=>{try{localStorage.setItem(pref+key,JSON.stringify(v));}catch{}};
const preferred=navigator.languages?.map(s=>s.toLowerCase().startsWith('pt')?'pt-BR':s.slice(0,2)).find(k=>languages[k])||'en';
let lang=read('language',preferred);if(!languages[lang])lang=preferred;
let settings=read('display',{resolution:'auto',scale:100,msaa:0}),coverage=[0],actual=null;
let worker=null,context=null,nextAudio=0,sources=new Set(),session=0,scene='',closeOK=null;
const skipInput=new CutsceneSkipInput(token=>{
  if(token==='logo')engine(session);else send('skip',{token});
});
const base=new URL('./',document.baseURI);
const params=new URLSearchParams(location.search);
const debug=params.has('debug');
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
  for(const [id,key] of Object.entries({switch:'language',settings:'settings',fullscreen:'fullscreen',keyboard:'keyboard'})){$(id).title=l[key];$(id).setAttribute('aria-label',l[key]);}
  $('resolution').options[0].textContent=l.auto;$('skip').textContent=l.skip+' · E';
  for (const [id,label] of [['up','↑'],['left','←'],['down','↓'],['right','→']])document.querySelector('.'+id).setAttribute('aria-label',label);
}
for(const [k,l] of Object.entries(languages)){
  const label=document.createElement('label'),input=document.createElement('input'),span=document.createElement('span');
  label.className='language';input.type='radio';input.name='language';input.value=k;input.checked=k===lang;span.lang=k;span.textContent=l.name;
  input.addEventListener('change',()=>{lang=k;localized();});label.append(input,span);$('options').append(label);
}
for(let n=25;n<=200;n+=25)$('scale').add(new Option(n+'%',n));
localized();
function status(msg){$('status').textContent=msg;$('status').hidden=!msg;}
function send(kind,data={}){worker?.postMessage({kind,...data});}
function release(){send('release');}
function showScene(token){scene=token||'';$('skip').hidden=!scene;$('player').classList.toggle('cinematic',Boolean(scene));}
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
function audio({bytes,rate,channels,bits}){
  if(!context||context.state==='closed')return;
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
function report(e){diagnostics.errors.push(String(e));status(languages[lang].failed+'\n'+e);console.error(e);}
function got(d){
  switch(d.kind){
    case 'error':report(d.message);if(debug)console.error(d.calls);break;
    case 'quit':chooser();break;
    case 'closed':closeOK?.(d.error);break;
    case 'audio':audio(d);break;
    case 'clearAudio':stopSound();break;
    case 'present':diagnostics.frames=d.frames;diagnostics.intervals.push(...d.intervals);if(diagnostics.intervals.length>18000)diagnostics.intervals.splice(0,9000);status('');break;
    case 'scene':diagnostics.scene=d.scene;break;
    case 'cinematic':showScene(d.token);break;
    case 'graphics':coverage=d.samples;actual=d.dimensions;diagnostics.graphics=actual;break;
    case 'file':diagnostics.requests.push(d.path);break;
    case 'read':diagnostics.reads.push(d);break;
    case 'trace':diagnostics.traces.push(d);break;
    case 'log':console.debug(d.message);break;
  }
}
function engine(id){
  if(id!==session||worker)return;
  const video=$('logo');video.onended=null;video.onerror=null;video.pause();video.hidden=true;showScene(null);
  status(languages[lang].loading);$('player').classList.add('playing');
  const c=document.createElement('canvas');c.tabIndex=0;$('stage').replaceChildren(c);
  const surface=c.transferControlToOffscreen();
  worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
  worker.onerror=e=>{if(closeOK)closeOK(e.message);else report(e.message);};
  worker.onmessage=e=>{if(id===session||e.data.kind==='closed')got(e.data);};
  worker.postMessage({kind:'open',gamepadSupported:typeof navigator.getGamepads==='function',locale:lang,canvas:surface,base:base.href,debug,forceFallback:debug&&params.has('asyncify'),traceCalls:params.has('calls'),...size()},[surface]);c.focus();
}
async function start(){
  if(!$('player').hidden)return;
  skipInput.update('pad',Boolean(currentPad()?.buttons[2]?.pressed),null);
  Object.assign(diagnostics,{frames:0,intervals:[],requests:[],reads:[],traces:[],errors:[],pcmFrames:0,scene:null,graphics:null});
  tick.lastPad=null;const id=++session;save('language',lang);$('chooser').hidden=true;$('player').hidden=false;
  try{
    context=new AudioContext();await context.resume();
    if(id!==session)return;
    const video=$('logo');video.src=new URL('media/logo.mp4',base);video.hidden=false;showScene('logo');
    video.onended=()=>engine(id);video.onerror=()=>report(video.error?.message||'Video');
    await video.play();
  }catch(e){if(id===session&&!worker)report(e.message);}
}
async function chooser(){
  if($('switch').disabled)return;
  $('switch').disabled=true;
  ++session;release();stopSound();showScene(null);$('panel').close();
  const video=$('logo');video.onended=null;video.onerror=null;video.pause();video.removeAttribute('src');video.load();
  let closeError;
  if(worker){const target=worker;closeError=await new Promise(resolve=>{closeOK=resolve;target.postMessage({kind:'close'});});target.terminate();worker=null;closeOK=null;}
  await context?.close();context=null;audioTap=null;recording=null;$('stage').replaceChildren();$('player').classList.remove('playing');$('player').hidden=true;$('chooser').hidden=false;status('');$('play').focus();
  $('switch').disabled=false;
  if(closeError)report(closeError);
}
$('switch').onclick=chooser;$('play').onclick=start;
$('fullscreen').onclick=()=>document.fullscreenElement?document.exitFullscreen():$('player').requestFullscreen?.();
$('settings').onclick=()=>{
  release();$('resolution').value=settings.resolution;$('scale').value=settings.scale;
  $('msaa').replaceChildren(...[0,2,4,8].map(n=>{const el=new Option(n?n+'×':languages[lang].off,n);el.disabled=!coverage.includes(n);return el;}));
  $('msaa').value=coverage.includes(settings.msaa)?settings.msaa:actual?.samples||0;
  $('effective').value=actual?actual.width+' × '+actual.height+' · MSAA '+(actual.samples?actual.samples+'×':languages[lang].off):'';
  $('panel').showModal();
};
$('panel').addEventListener('close',()=>{if($('panel').returnValue==='apply'){settings={resolution:$('resolution').value,scale:+$('scale').value,msaa:+$('msaa').value};save('display',settings);resize();}$('panel').returnValue='';});
document.addEventListener('keydown',e=>key(e,true));document.addEventListener('keyup',e=>key(e,false));
function key(e,down){
  const active=!$('player').hidden&&!$('panel').open&&e.target!==$('typing');
  const buttonKey=e.target===$('skip')&&(e.code==='Enter'||e.code==='Space');
  if(e.code==='KeyE'||buttonKey||skipInput.owns(e.code)){
    if(skipInput.update(e.code,down,active?scene:null,e.repeat)){e.preventDefault();return;}
  }
  if(!active||(scene&&e.code==='Tab'))return;
  if(!worker||!scanCodes[e.code])return;
  e.preventDefault();if(!e.repeat)send('key',{scan:scanCodes[e.code],down,letter:e.key.length===1?e.key:undefined});
}
for(const el of document.querySelectorAll('[data-scan]')){
  el.onpointerdown=e=>{e.preventDefault();el.setPointerCapture(e.pointerId);send('key',{scan:+el.dataset.scan,down:true});};
  el.onlostpointercapture=()=>send('key',{scan:+el.dataset.scan,down:false});
}
const skipButton=$('skip');
skipButton.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0)return;
  e.preventDefault();skipButton.setPointerCapture(e.pointerId);
  skipInput.update('pointer'+e.pointerId,true,scene);
};
for(const type of ['pointerup','pointercancel']){
  document.addEventListener(type,e=>skipInput.update('pointer'+e.pointerId,false,null),true);
}
// Assistive technology can activate a button without any pointer or key event.
skipButton.onclick=e=>{if(e.detail===0)skipInput.click(scene);};
const mouse=e=>{if(!worker)return;const r=$('stage').getBoundingClientRect();send('mouse',{x:e.clientX-r.left,y:e.clientY-r.top,viewportWidth:r.width,viewportHeight:r.height,buttons:e.buttons});};
for(const n of ['pointermove','pointerdown','pointerup'])$('stage').addEventListener(n,mouse);
$('keyboard').onclick=()=>$('typing').focus();
$('typing').oninput=e=>{const val=e.target.value;e.target.value='';send('type',{value:val});};
$('typing').onkeydown=e=>{if(e.key==='Enter'||e.key==='Backspace'){send('type',{value:e.key==='Enter'?'\n':'\b'});if(e.key==='Enter')e.target.blur();}};
function blur(){release();skipInput.blur();}
window.addEventListener('blur',blur);document.addEventListener('visibilitychange',()=>{if(document.hidden)blur();});
const currentPad=()=>Array.from(navigator.getGamepads?.()||[]).find(Boolean);
function tick(){
  if(!$('player').hidden){
    const gamepad=currentPad();
    const canSkip=!document.hidden&&document.hasFocus()&&!$('panel').open;
    const ownsPad=skipInput.update('pad',Boolean(gamepad?.buttons[2]?.pressed),canSkip?scene:null);
    if(worker && gamepad){
      const buttons=gamepad.buttons.map((b,i)=>Boolean(b.pressed && !(i===2 && (scene||ownsPad))));
      const state=JSON.stringify([gamepad.axes,buttons]);
      if(state!==tick.lastPad){tick.lastPad=state;send('gamepad',{axes:Array.from(gamepad.axes),buttons});}
    }
    if(worker && !gamepad && tick.lastPad!=null){tick.lastPad=null;send('gamepad',{axes:[],buttons:[]});}
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
