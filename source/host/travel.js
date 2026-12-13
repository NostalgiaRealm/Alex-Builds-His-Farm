import {travelLayout,travelRanges} from './travel-ranges.js';
import {layoutHash} from './load-ranges.js';

// The menu and introduction already check the ordered pack hashes in the
// worker. A stale travel table must also fail closed after a partial rebuild.
export function installTravel(m,h,notify) {
  const {vfs}=h;
  const plans=travelRanges[vfs.locale];
  if(!vfs.loadRanges || travelLayout!==layoutHash || !plans)return;
  const word=p=>m.u32[p>>>2];
  let preview,loading;
  function cancel(){
    if(!preview)return;
    vfs.preloading?.abort();
    preview=null;
  }
  h.travel={
    frame({state,scene}){
      if(state!==0x29 || !m.u8[0x5e17f0] || globalThis.navigator?.connection?.saveData){
        cancel();
        return;
      }
      // Mirror the comparison in 0x40e590. The menu reuses two internal
      // strings across languages. Only the affirmative choice needs data.
      const page=word(0x5e1854),choice=word(0x5e1794);
      if(!page || !choice || m.cstr(choice+0x2c).toLowerCase()===m.cstr(0x5e1978).toLowerCase()){
        cancel();
        return;
      }
      const target=m.cstr(page+0x94).toLowerCase();
      if(preview?.target===target)return;
      cancel();
      if(target!==scene && Object.hasOwn(plans,target))
        preview={target,done:vfs.preload(plans[target])};
    },
    load(){
      if(loading)return;
      const target=m.cstr(0x71c341).toLowerCase();
      if(preview?.target!==target)cancel();
      if(!Object.hasOwn(plans,target) || h.lastFrame?.scene==='env_intro')return;
      // The game has committed to the change. The same wait is reached by
      // ordinary exits, scripted transitions and the farm book.
      const done=preview?.done ?? vfs.preload(plans[target]);
      preview=null;
      loading=target;
      notify(true);
      return done;
    },
    present(){
      if(loading && m.u8[0x71c340]===9 && h.lastFrame?.scene===loading){
        loading=null;
        notify(false);
      }
    },
  };
}
