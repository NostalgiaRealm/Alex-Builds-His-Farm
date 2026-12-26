const rows=[
  [2,'1234567890'],[16,'QWERTYUIOP'],[30,'ASDFGHJKL'],[44,'ZXCVBNM']
];
const vk=new Map([[1,27],[14,8],[15,9],[28,13],[42,16],[54,16],[57,32],[72,38],[80,40],[75,37],[77,39],[211,46]]);
const punctuation={Minus:[12,189],Equal:[13,187],BracketLeft:[26,219],BracketRight:[27,221],Semicolon:[39,186],Quote:[40,222],Backquote:[41,192],Backslash:[43,220],Comma:[51,188],Period:[52,190],Slash:[53,191],IntlBackslash:[86,226]};
const ansi=new Map(Array.from(new TextDecoder('windows-1252').decode(Uint8Array.from({length:256},(_,i)=>i)),(letter,byte)=>[letter,byte]));
for(const [start,s] of rows)for(let i=0;i<s.length;i++)vk.set(start+i,s.charCodeAt(i));
export const scanCodes = {Escape:1,Backspace:14,Tab:15,Enter:28,Space:57,ShiftLeft:42,ShiftRight:54,ControlLeft:29,AltLeft:56,ArrowUp:200,ArrowDown:208,ArrowLeft:203,ArrowRight:205,Home:199,End:207,Delete:211};
for(const [code,[scan,key]] of Object.entries(punctuation)){scanCodes[code]=scan;vk.set(scan,key);}
for(const [start,s] of rows)for(let i=0;i<s.length;i++)scanCodes[(/\d/.test(s[i])?'Digit':'Key')+s[i]]=start+i;
for(let i=1;i<=10;i++)scanCodes['F'+i]=58+i;
export function installWindow(m,h) {
  const {u32,u8}=m;
  const characters=new Uint8Array(256);
  const api=(n,k,fn)=>m.api('USER32.DLL!'+n,k,fn);
  let wndproc=0,style=0,reg=0xc000;
  const hwnd=0x10001, registered=new Map();
  api('RegisterClassA',1,p=>{wndproc=u32[(p+4)>>>2];return 1;});
  api('CreateWindowExA',12,(_ex,_class,_title,s)=>{style=s;return hwnd;});
  api('GetFocus',0,()=>hwnd);api('IsIconic',1,()=>0);
  api('LoadCursorA',2,()=>1);api('LoadIconA',2,()=>2);
  api('SetCursor',1,()=>1);api('ClipCursor',1,()=>1);
  let visible=0;api('ShowCursor',1,on=>visible+=on?1:-1);
  api('GetWindowLongA',2,(_w,index)=>(index|0)===-4?wndproc:style);
  api('SetWindowLongA',3,(_w,index,v)=>{const prev=style;if((index|0)===-16)style=v;return prev;});
  for(const name of ['GetClientRect','GetWindowRect'])api(name,2,(_w,p)=>{
    u32.set([0,0,h.gameWidth||640,h.gameHeight||480],p>>>2);return 1;
  });
  api('ClientToScreen',2,()=>1);
  api('OffsetRect',3,(p,x,y)=>{for(let i=0;i<4;i++)u32[(p>>>2)+i]+=i%2?y:x;return 1;});
  api('GetDC',1,()=>1);api('ReleaseDC',2,()=>1);
  api('ShowWindow',2,()=>1);api('UpdateWindow',1,()=>1);api('SetWindowTextA',2,()=>1);
  api('LoadKeyboardLayoutA',2,()=>0x04090409);api('GetKeyboardLayoutNameA',1,p=>(m.writeCStr(p,'00000409'),1));
  api('GetKeyState',1,k=>{for(const [sc,v] of vk)if(v===k && h.keys[sc])return 0x8000;return 0;});
  api('MapVirtualKeyExA',3,(sc,kind)=>kind===1?(vk.get(sc&127)||0):sc);
  api('ToAsciiEx',6,(v,sc,state,out)=>{
    if(characters[sc&255]){m.view.setUint16(out,characters[sc&255],true);return 1;}
    if(![8,9,13,27].includes(v) && (v<32||v>126))return 0;
    const c=(v>=65&&v<=90&&!u8[state+16]) ? v+32 : v;
    m.view.setUint16(out,c,true);return 1;
  });
  api('TranslateMessage',1,()=>1);
  // The Quit confirmation delegates WM_CLOSE to Windows. Deliver
  // WM_DESTROY so the native window procedure can post its quit message.
  api('DefWindowProcA',4,(w,msg)=>msg===0x10 && w===hwnd && wndproc ? m.call(wndproc,[w,2,0,0]) : 0);
  api('DispatchMessageA',1,p=>u32[p>>>2] && wndproc ? m.call(wndproc,Array.from(u32.subarray(p>>>2,(p>>>2)+4))) : 0);
  api('SendMessageA',4,(w,msg,wp,lp)=>wndproc && w===hwnd ? m.call(wndproc,[w,msg,wp,lp]) : 0);
  api('PostMessageA',4,(w,msg,wp,lp)=>h.postMessage(1,w,msg,wp,lp));
  api('RegisterWindowMessageA',1,p=>{const s=m.cstr(p);if(!registered.has(s))registered.set(s,reg++);return registered.get(s);});
  api('MessageBoxA',4,(_w,p,title,flags)=>{h.log(m.cstr(title)+' — '+m.cstr(p));return (flags&15)===4?6:1;});
  m.api('GDI32.DLL!GetDeviceCaps',2,(_,k)=>({8:640,10:480,12:16,14:1,88:96,90:96}[k]||0));
  for(const n of ['SetBkColor','SetTextColor'])m.api('GDI32.DLL!'+n,2,()=>0);
  m.api('GDI32.DLL!TextOutA',5,(dc,x,y,p,n)=>{h.graphics?.textOut?.(x,y,h.latin1At(p,n));return 1;});
  h.key=(scan,down,letter)=>{
    if(!scan || h.keys[scan]=== (down?128:0))return;
    h.keys[scan]=down?128:0;
    if(down)characters[scan]=letter?.length===1?(ansi.get(letter)||0):0;
    h.postMessage(1,hwnd,down?0x100:0x101,vk.get(scan)||vk.get(scan&127)||0,(scan<<16)|1);
  };
}
