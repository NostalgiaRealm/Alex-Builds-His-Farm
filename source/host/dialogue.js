import {createBookDialogue} from './book-dialogue.js';
import {findVoice} from './speech.js';

// Dialogue runs alongside normal input. A button press refers to one
// request, never to the next voice that happens to use the same SND slot.
export function createDialogue(m,h){
  const book=createBookDialogue(m,h);
  const word=p=>m.u32[p>>>2];
  let current=null,pending=null;

  // The race announcer uses a fixed wait for the welcome and result
  // instead of waiting on the sound ID. Only expire the current wait if
  // both its event operand and its live duration match WCourse's script.
  function finishRaceLine(event){
    const table=word(0x7f8560+6*4),base=table && word(table+32);
    if(!base)return;
    const world=base+0x193e78,brain=word(word(world+4)+16);
    const ai=word(word(brain)+4),pc=word(ai+4);
    if(!pc || !m.u8[ai+0x21] || word(pc-16)!==0x25 || m.u8[pc-9]!==5)return;
    const duration=word(pc-8);
    if((duration===4000 && word(pc-48)===event) || (duration===6000 && word(pc-24)===event)){
      if(h.runCallback(0x511ef0,[0,world])===duration)h.runCallback(0x511f60,[0,world,0]);
    }
  }

  function voice({state,scene},requested){
    if(!state || state===0x17 || state===0x29 || state===0x2a ||
       (state===9 && (scene==='env_intro' || scene==='conclusion')))return null;
    // Menus, name entry and prompts use flat sounds. Only consider
    // character voices in the active world, never under a paused menu.
    let p=findVoice(m,word(0x71f308));
    const flat=p && word(p)===0xffffffff;
    if(!flat){
      if(state!==9)return null;
      p=findVoice(m,word(0x726b84));
      if(!p)return null;
      // The milking game also plays VacBulle through SendVoiceRequest.
      if(scene==='env_etable' && word(word(p+0x14))===0x360057)return null;
    }
    const id=word(p+0x20);
    // Volume sliders test their settings with a sample on the same bus.
    if(flat && id===word(0x5e21f0))return null;
    // Some menus leave completed requests linked until returning to 3D.
    // Use the playback query and both end codes from 0x418b20.
    const status=h.runCallback(0x4e0750,[id])|0;
    if(status===-1 || status===-2)return null;
    const token=(flat?'menu-':'voice-')+id;
    if(token!==requested)return token;

    if(!flat && scene==='course')finishRaceLine(word(p+8));
    const owner=word(p),perso=!flat && owner && owner!==0xffffffff && word(owner+4);
    const body=perso && word(perso);
    // LSY_StopSpeech also clears the actor's lip-sync record. Plain
    // SendVoiceRequestAndWait waits for the sound ID alone (0x531c80).
    if(body && word(body+0x1a4))h.runCallback(0x431050,[owner]);
    else h.runCallback(0x4e07b0,[owner,word(p+4)]);
    h.clearAudio?.();
    return null;
  }

  return {
    poll(frame){
      const requested=pending;
      pending=null;
      current=h.cinematic || h.cutscenes.speed!==1 ? null :
        book.poll() ?? voice(frame,requested);
      return current;
    },
    request(token){
      if(!token || token!==current || pending)return false;
      if(token.startsWith('book-'))return book.skip(token);
      // Recheck identity and run native calls on the frame thread only.
      pending=token;
      return true;
    },
  };
}
