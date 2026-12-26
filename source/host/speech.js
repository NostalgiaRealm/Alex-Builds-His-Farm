// The retail SND list at 0x6d4288 holds both music and speech. Match the
// request class and live flag used by 0x4df920, plus the optional request ID
// used by 0x4e0750. A completed entry can remain linked for another tick.
export function findVoice(m,group,handle){
  if(!group)return 0;
  const u=m.u32;
  let p=u[0x6d4288>>>2];
  for(let n=0;p && n<256;n++,p=u[(p+0x2c)>>>2]){
    if(u[(p+4)>>>2]===group && u[(p+0x18)>>>2] &&
       (handle===undefined || u[(p+0x20)>>>2]===handle))return p;
  }
  return 0;
}
