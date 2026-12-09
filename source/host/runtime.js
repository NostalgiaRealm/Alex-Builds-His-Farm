import {Machine} from './machine.js';
import {installKernel32} from './kernel32.js';
import {installFiles,installModules} from './files.js';
import {installThreads} from './threads.js';
import {installAudio} from './audio.js';
import {installWindow} from './window.js';
import {installCRT} from './crt.js';
import {installCutscenes} from './cutscenes.js';
import {installDirectX} from './directx.js';

// InventoryExit and InventorySelect both use A/Cross in the retail input
// table. Exit is checked first. Give selection the same X/Square button
// as Take_Pad (Space) in the live table, keeping the native input gates.
function bindBookSelection(m) {
  const action=m.u32[0x71c2ac >>> 2];
  if(!action || m.u32[action >>> 2]!==9)return;
  const list=m.u32[(action+4) >>> 2];
  // The final three 8-byte entries encode joystick button, device and code.
  const button=(list+6*8) >>> 2;
  if(list && m.u32[button]===0xf01a && m.u32[button+2]===0 && m.u32[button+4]===0x0a){
    m.u32[button+4]=0x0c;
  }
}

export async function makeGame({meta,wasm,map,vfs,locale,canvas,width=640,height=480,events={},debug=false,traceCalls=false}) {
  const m=new Machine(meta);
  await m.instantiate(wasm,map);
  if(!m.asyncCall)throw Error('This browser needs WebAssembly JavaScript Promise Integration for native threads.');
  const trace={};
  const recent=[];
  const h={vfs,locale,canvas,width,height,keys:new Uint8Array(256),mouse:{dx:0,dy:0,wheel:0,buttons:0},
    frameInterval:1000/60,nowMs:()=>performance.now()+1000,wallClockMs:Date.now,pollAsync:()=>{},
    log:msg=>events.log?.(msg),onError:err=>events.error?.(err),audio:events.audio,clearAudio:events.clearAudio,
    onPresent:events.present,onFileOpen:events.fileOpen,trace
  };
  m.onTrace=(pc,esp,eax)=>{trace[pc]=(trace[pc]||0)+1;events.trace?.(pc,esp,eax);};
  if(traceCalls)m.traceApi=(id,esp)=>{
    recent.push([m.thunkNames[id],m.u32[esp>>>2]?.toString(16)]);
    if(recent.length>60)recent.shift();
  };
  installKernel32(m,h);installFiles(m,h);installModules(m,h);installThreads(m,h);installWindow(m,h);
  installAudio(m,h);installDirectX(m,h);
  installCutscenes(m,h);
  const crt=installCRT(m,h);
  for(const [slot,name] of Object.entries(meta.dataIat||{})){
    const addr=crt?.[name] ?? crt?.[name.split('!')[1]] ?? crt?.get?.(name) ?? crt?.get?.(name.split('!')[1]);
    if(addr)m.u32[Number(slot)>>>2]=addr;
  }
  let cinematic=null;
  h.frameBoundary=()=>{
    const token=h.cutscenes.poll();
    if(token!==cinematic){cinematic=h.cinematic=token;events.cinematic?.(token);}
    const actor=m.u32[0x71c328>>>2],transform=actor?m.u32[(actor+0x24)>>>2]:0;
    const frame={scene:m.cstr(0x71c341),state:m.u8[0x71c340],actor,position:transform?Array.from(m.f32.subarray((transform+4)>>>2,(transform+16)>>>2)):null};
    if(frame.state===0x29 && h.lastFrame?.state!==0x29)bindBookSelection(m);
    if(frame.state===20){
      frame.editing=Boolean(m.u32[0x5e32ac>>>2]);frame.name=m.cstr(0x5e1c48);
    }
    h.lastFrame=frame;events.frame?.(frame);
  };
  return {m,h,recent,start:h.start};
}
