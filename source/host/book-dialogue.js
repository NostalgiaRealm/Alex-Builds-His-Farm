import {findVoice} from './speech.js';

export function createBookDialogue(m,h){
  const word=p=>m.u32[p>>>2];
  let serial=0,current=null;

  function read(){
    const state=m.u8[0x71c340];
    if(state!==0x29 && state!==0x2a)return null;
    // The farm book interpreter (0x40f350) suspends a linked list of
    // commands on an illustration (8) or sound (9). One explanation may
    // cross several waits. Keep its identity until the interpreter exits.
    const script=word(0x5e186c),pc=word(0x5e17a8);
    if(state===0x29 && !m.u8[0x5e17f0] && script && pc){
      const op=word(pc);
      return op===8 || op===9 ? {state,script} : null;
    }
    // Page descriptions and the travel prompt (0x5e17f0) don't store
    // their voice in 0x5e17f4. Stop only that line and leave the choice
    // to the player. The close loop at 0x40dab0 waits for a specific ID.
    const handle=state===0x2a ? word(0x5e17f4) : undefined;
    const p=findVoice(m,word(0x71f308),handle) ||
      (state===0x2a && findVoice(m,word(0x71c330),handle));
    return p && word(p)===0xffffffff ? {state,voice:word(p+0x20),group:word(p+4)} : null;
  }

  function refresh(){
    const live=read();
    if(!live)current=null;
    else if(!current || current.state!==live.state || current.script!==live.script || current.voice!==live.voice)
      current={...live,token:'book-'+(++serial)};
    return current;
  }

  function advance(live){
    // Mirror 0x40e590's native shortcut. Expire the illustration timer
    // and silence the book's own sounds. The next native tick still runs
    // the commands that award items, count visits and unlock navigation.
    if(live.script && (word(0x5e17a0)!==0xffffffff || word(0x5e1830))){
      const timer=m.u16[0x5e1850>>>1],scale=m.f32[0x5e17e8>>>2];
      m.u32[0x5e1828>>>2]=Math.ceil(2/scale)+1;
      h.runCallback(0x4f2bd0,[timer,0x5e1828]);
      h.runCallback(0x4f2760,[timer]);
    }
    h.runCallback(0x4e07b0,[-1,live.group ?? word(0x71f308)]);
    if(live.script)h.runCallback(0x4e07b0,[-1,word(0x71c330)]);
    if(!live.cleared){
      h.clearAudio?.();
      live.cleared=true;
    }
  }

  return {
    poll(){
      const live=refresh();
      if(!live?.accepted)return live?.token ?? null;
      advance(live);
      return null;
    },
    skip(token){
      const live=refresh();
      if(!live || live.token!==token || live.accepted)return false;
      live.accepted=true;
      return true;
    },
  };
}
