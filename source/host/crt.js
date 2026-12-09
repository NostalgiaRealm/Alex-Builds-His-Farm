// The Win32 VC5/VC6 runtime used by Alex_D3D. Native instructions continue
// to call the original IAT slots; CRT functions use caller-cleaned cdecl.
import { GameExit } from './machine.js';

export class NativeLongJump extends Error {
  constructor(buffer, result, pc) {
    super('Native longjmp to 0x'+pc.toString(16));
    Object.assign(this,{buffer,result,pc});
  }
}

function classBits(c) {
  let bits=0;
  if (c>=65 && c<=90) bits|=1|0x100;
  if (c>=97 && c<=122) bits|=2|0x100;
  if (c>=48 && c<=57) bits|=4;
  if (c===32 || c>=9 && c<=13) bits|=8;
  if (c<32 || c===127) bits|=0x20;
  if (c===32 || c===9) bits|=0x40;
  if (c>=48&&c<=57 || c>=65&&c<=70 || c>=97&&c<=102) bits|=0x80;
  if (c>=33 && c<=126 && !(bits&0x107)) bits|=0x10;
  return bits;
}

function formatC(m, fmt, argv) {
  const word=()=>{ const v=m.view.getUint32(argv,true);argv+=4;return v; };
  const double=()=>{ const v=m.view.getFloat64(argv,true);argv+=8;return v; };
  let result='', previous=0;
  const pattern=/%([-+ #0]*)(\d+|\*)?(?:\.(\d*|\*))?(I64|hh|ll|[hlL])?([%csdiuoxXpfeEgGn])/g;
  for (const token of fmt.matchAll(pattern)) {
    result+=fmt.slice(previous,token.index);
    previous=token.index+token[0].length;
    const [, flags, w, prec, length, type]=token;
    if (type==='%') { result+='%';continue; }
    let width=w==='*' ? word()|0 : Number(w||0);
    const left=width<0 || flags.includes('-');
    width=Math.min(Math.abs(width),1048576);
    let precision=prec==='*' ? word()|0 : prec===undefined ? -1 : Number(prec);
    if(type==='n'){m.view.setInt32(word(),result.length,true);continue;}
    let value='', prefix='';
    if(type==='s'){
      const p=word();value=p?m.cstr(p):'(null)';
      if(precision>=0)value=value.slice(0,precision);
    }else if(type==='c') value=String.fromCharCode(word()&255);
    else if('feEgG'.includes(type)){
      const n=double(), a=Math.abs(n);
      const digits=Math.min(100, precision<0?6:precision);
      prefix=n<0||Object.is(n,-0)?'-':flags.includes('+')?'+':flags.includes(' ')?' ':'';
      if(type==='f')value=a.toFixed(digits);
      else if(type.toLowerCase()==='e')value=a.toExponential(digits);
      else{
        value=a.toPrecision(Math.max(1,digits));
        if(!flags.includes('#'))value=value.replace(/(\.\d*?[1-9])0+(?=e|$)/i,'$1').replace(/\.0+(?=e|$)/i,'');
      }
      value=value.replace(/e([+-])(\d+)$/i,(_,sign,exp)=>'e'+sign+exp.padStart(3,'0'));
      if(type===type.toUpperCase())value=value.toUpperCase();
    }else{
      const signed=type==='i'||type==='d';
      let n=BigInt(word());
      if(length==='I64'||length==='ll'){ n|=BigInt(word())<<32n; if(signed)n=BigInt.asIntN(64,n); }
      else if(signed)n=BigInt.asIntN(length==='h'?16:32,n);
      const base=type==='o'?8:'xXp'.includes(type)?16:10;
      value=(n<0n?-n:n).toString(base);
      if(type==='X'||type==='p')value=value.toUpperCase();
      if(precision===0&&n===0n)value='';
      value=value.padStart(type==='p'?8:Math.max(0,precision),'0');
      if(n<0n)prefix='-';
      else if(signed && flags.includes('+'))prefix='+';
      else if(signed && flags.includes(' '))prefix=' ';
      else if(flags.includes('#') && type==='o' && !value.startsWith('0'))prefix='0';
      else if(flags.includes('#') && n!==0n && 'xX'.includes(type))prefix='0'+type;
    }
    const pad=Math.max(0,width-prefix.length-value.length);
    if(!left && flags.includes('0') && precision<0 && !'cs'.includes(type))value='0'.repeat(pad)+value;
    else if(left)value+=' '.repeat(pad);
    else prefix=' '.repeat(pad)+prefix;
    result+=prefix+value;
  }
  return result+fmt.slice(previous);
}

function scanC(m, input, fmt, argv) {
  let i=0,k=0,assigned=0;
  while(k<fmt.length){
    if(/\s/.test(fmt[k])){
      while(k<fmt.length&&/\s/.test(fmt[k]))k++;
      while(i<input.length&&/\s/.test(input[i]))i++;
      continue;
    }
    if(fmt[k]!=='%' || fmt[k+1]==='%'){
      if(fmt[k]==='%')k++;
      if(input[i]!==fmt[k])break;
      i++;k++;continue;
    }
    const spec=/^%(\*)?(\d+)?(hh|ll|I64|[hlL])?([diuxXofFeEgGscn])/.exec(fmt.slice(k));
    if(!spec)break;
    const [,skip,width,len,type]=spec;
    k+=spec[0].length;
    if(type!=='c'&&type!=='n')while(i<input.length&&/\s/.test(input[i]))i++;
    const text=input.slice(i,i+Number(width||input.length||1));
    let s;
    if(type==='c')s=text.slice(0,Number(width||1));
    else if(type==='s')s=/^\S+/.exec(text)?.[0];
    else if(type==='n')s='';
    else if('eEfgGF'.includes(type))s=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i.exec(text)?.[0];
    else if('xX'.includes(type))s=/^[+-]?(?:0x)?[0-9a-f]+/i.exec(text)?.[0];
    else if(type==='o')s=/^[+-]?[0-7]+/.exec(text)?.[0];
    else if(type==='i')s=/^[+-]?(?:0x[0-9a-f]+|0[0-7]*|[1-9]\d*)/i.exec(text)?.[0];
    else s=/^[+-]?\d+/.exec(text)?.[0];
    if(!s && type!=='n')break;
    i+=s.length;
    if(skip)continue;
    const p=m.view.getUint32(argv,true);argv+=4;
    if(type==='s')m.writeCStr(p,s);
    else if(type==='c')for(let j=0;j<s.length;j++)m.u8[p+j]=s.charCodeAt(j);
    else if('eEfgGF'.includes(type)){
      if(len==='l'||len==='L')m.view.setFloat64(p,Number(s),true);else m.view.setFloat32(p,Number(s),true);
    }else{
      const n=type==='n'?i:parseInt(s,'xX'.includes(type)?16:type==='o'?8:type==='i'?0:10);
      if(len==='h')m.view.setInt16(p,n,true);
      else if(len==='hh')m.view.setInt8(p,n);
      else m.view.setInt32(p,n,true);
    }
    if(type!=='n')assigned++;
  }
  return !assigned&&!input.length ? -1 : assigned;
}

export function installCRT(m,h) {
  const lib='MSVCRT.DLL!';
  const {vfs,heap}=h;
  const u8=m.u8, v=m.view;
  const word=(p)=>v.getUint32(p,true);
  const set=(p,n)=>v.setUint32(p,n,true);
  const cstr=p=>m.cstr(p);
  const permanent=s=>{const p=m.lowAlloc(s.length+1);m.writeCStr(p,s);return p;};
  const bindings=new Map(Object.values(m.meta.thunks).filter(s=>s.toUpperCase().startsWith(lib)).map(s=>[s.slice(lib.length),s]));
  function raw(name,fn){if(bindings.has(name))m.bindRaw(bindings.get(name),0,fn);}
  function args(name,n,fn) {
    raw(name,esp=>{
      // The argument slots are 32-bit even for narrow C integer types.
      const a=[];for(let i=0;i<n;i++)a.push(word(esp+4+i*4));
      return fn(...a);
    });
  }
  const clock=()=>Math.floor(Date.now()/1000);
  let seed=1;
  args('srand',1,n=>{seed=n;return 0;});
  args('rand',0,()=>{seed=(Math.imul(seed,214013)+2531011)>>>0;return seed>>>16&32767;});
  args('time',1,p=>{const n=clock();if(p)set(p,n);return n;});
  args('_ftime',1,p=>{const d=new Date();set(p,clock());v.setUint16(p+4,d.getMilliseconds(),true);v.setInt16(p+6,d.getTimezoneOffset(),true);v.setInt16(p+8,0,true);return 0;});
  raw('malloc',esp=>{
    const n=word(esp+4),p=heap.alloc(Math.max(1,n),false);
    if(n===0x94 && word(esp)===0x495a4d)h.trackTextureRecord?.(p);
    return p;
  });
  args('calloc',2,(a,b)=>a*b>0xffffffff?0:heap.alloc(Math.max(1,a*b),true));
  args('realloc',2,(p,n)=>!n?(heap.release(p),0):p?heap.realloc(p,n,false):heap.alloc(n,false));
  args('free',1,p=>{heap.release(p);return 0;});
  for(const name of ['memcpy','memmove'])args(name,3,(d,s,n)=>{u8.copyWithin(d,s,s+n);return d;});
  args('memset',3,(d,c,n)=>{u8.fill(c&255,d,d+n);return d;});
  const end=p=>{const k=u8.indexOf(0,p);if(k<0)throw new Error('Unterminated guest string');return k;};
  args('strlen',1,p=>end(p)-p);
  args('strcpy',2,(d,s)=>{u8.copyWithin(d,s,end(s)+1);return d;});
  args('strncpy',3,(d,s,n)=>{const l=Math.min(end(s)-s,n);u8.copyWithin(d,s,s+l);u8.fill(0,d+l,d+n);return d;});
  args('strcat',2,(d,s)=>{u8.copyWithin(end(d),s,end(s)+1);return d;});
  args('strncat',3,(d,s,n)=>{const q=end(d),l=Math.min(n,end(s)-s);u8.copyWithin(q,s,s+l);u8[q+l]=0;return d;});
  const fold=c=>c>=65&&c<=90?c+32:c;
  const upper=c=>c>=97&&c<=122?c-32:c;
  function cmp(p,q,n,ci) {
    for(let i=0;i<n;i++){let a=u8[p+i],b=u8[q+i];if(ci){a=fold(a);b=fold(b);}if(a!==b||a===0)return a-b;}return 0;
  }
  for(const name of ['strcmp','_stricmp','_strcmpi'])args(name,2,(p,q)=>cmp(p,q,0xffffffff,name!=='strcmp'));
  for(const name of ['strncmp','_strnicmp'])args(name,3,(p,q,n)=>cmp(p,q,n,name!=='strncmp'));
  for(const [name,fn] of [['_strlwr',fold],['_strupr',upper]])args(name,1,p=>{for(let q=p;u8[q];q++)u8[q]=fn(u8[q]);return p;});
  args('tolower',1,fold);args('toupper',1,upper);
  args('_isctype',2,(c,mask)=>c<256?classBits(c)&mask:0);
  for(const [name,last] of [['strchr',false],['strrchr',true]])args(name,2,(p,c)=>{
    const s=u8.subarray(p,end(p)+1);const i=last?s.lastIndexOf(c&255):s.indexOf(c&255);return i<0?0:p+i;
  });
  args('strstr',2,(p,q)=>{const i=cstr(p).indexOf(cstr(q));return i<0?0:p+i;});
  for(const name of ['atoi','atol'])args(name,1,p=>parseInt(cstr(p),10)|0);
  args('strtoul',3,(p,out,radix)=>{
    const s=cstr(p);let i=0;while(i<s.length&&/\s/.test(s[i]))i++;
    const neg=s[i]==='-';if(neg||s[i]==='+')i++;
    if((!radix||radix===16)&&/^0x[0-9a-f]/i.test(s.slice(i))){radix=16;i+=2;}
    if(!radix)radix=s[i]==='0'?8:10;
    const start=i;let n=0;
    for(;i<s.length;i++){const digit=parseInt(s[i],36);if(!Number.isFinite(digit)||digit>=radix)break;n=Math.min(0x100000000,n*radix+digit);}
    if(out)set(out,p+(i===start?0:i));return n>0xffffffff?0xffffffff:(neg?-n:n)>>>0;
  });
  args('_itoa',3,(value,d,radix)=>{if(radix<2||radix>36)return 0;m.writeCStr(d,(radix===10?value|0:value).toString(radix));return d;});
  args('_splitpath',5,(p,drive,dir,name,ext)=>{
    const s=cstr(p),dr=/^[a-z]:/i.exec(s)?.[0]||'',tail=s.slice(dr.length),cut=Math.max(tail.lastIndexOf('\\'),tail.lastIndexOf('/'))+1;
    const base=tail.slice(cut),dot=base.lastIndexOf('.');
    if(drive)m.writeCStr(drive,dr);if(dir)m.writeCStr(dir,tail.slice(0,cut));if(name)m.writeCStr(name,dot<0?base:base.slice(0,dot));if(ext)m.writeCStr(ext,dot<0?'':base.slice(dot));return 0;
  });
  const strResult=(p,len,s)=>{if(len<s.length+1 && (p||len))return 0;const dst=p||heap.alloc(Math.max(s.length+1,len),false);m.writeCStr(dst,s);return dst;};
  args('_fullpath',3,(p,s,n)=>strResult(p,n,vfs.resolve(cstr(s))));
  args('_getcwd',2,(p,n)=>strResult(p,n,vfs.cwd));
  args('_chdir',1,p=>vfs.chdir(cstr(p))?0:-1);
  args('_mkdir',1,p=>vfs.mkdir(cstr(p))?0:-1);
  args('_rmdir',1,p=>vfs.rmdir(cstr(p))?0:-1);
  args('_chmod',2,(p,mode)=>{const f=vfs.stat(cstr(p));return f&&(!f.readOnly||!(mode&128))?0:-1;});
  args('_access',2,(p,mode)=>{const f=vfs.stat(cstr(p));return !f||f.readOnly&&(mode&2)?-1:0;});
  for(const name of ['remove','_unlink'])args(name,1,p=>vfs.remove(cstr(p))?0:-1);
  const env=new Map(Object.entries({TEMP:'C:\\Windows\\Temp',TMP:'C:\\Windows\\Temp',WINDIR:'C:\\Windows',SYSTEMROOT:'C:\\Windows',COMSPEC:'C:\\Windows\\command.com'}).map(([k,s])=>[k,permanent(s)]));
  args('getenv',1,p=>env.get(cstr(p).toUpperCase())||0);
  args('_spawnl',0,()=>-1);
  const fp=Array.from({length:8},(_,i)=>m.exports['g_st'+i]);
  function popFP() {
    const n=fp[0].value;
    for(let i=0;i<7;i++)fp[i].value=fp[i+1].value;
    fp[7].value=n;
    m.exports.g_ftop.value=(m.exports.g_ftop.value+1)&7;
    const tags=m.exports.g_ftag.value|3;
    m.exports.g_ftag.value=(tags>>>2 | tags<<14)&65535;
    return n;
  }
  function pushFP(n) {
    for(let i=7;i>0;i--)fp[i].value=fp[i-1].value;
    fp[0].value=n;
    m.exports.g_ftop.value=(m.exports.g_ftop.value-1)&7;
    m.exports.g_ftag.value=(m.exports.g_ftag.value<<2)&65535;
    return 0;
  }
  args('atof',1,p=>pushFP(parseFloat(cstr(p))||0));
  for(const name of ['floor','ceil','asin','acos','exp','fabs','cos','sin','tan','sqrt'])raw(name,esp=>pushFP(Math[name==='fabs'?'abs':name](v.getFloat64(esp+4,true))));
  for(const name of ['pow','atan2'])raw(name,esp=>pushFP(Math[name](v.getFloat64(esp+4,true),v.getFloat64(esp+12,true))));
  raw('_CIacos',()=>{fp[0].value=Math.acos(fp[0].value);return 0;});
  raw('_CIpow',()=>{const exponent=popFP();fp[0].value=Math.pow(fp[0].value,exponent);return 0;});
  raw('_ftol',()=>{const n=popFP();let i=Number.isFinite(n)?BigInt(Math.trunc(n)):-0x8000000000000000n;if(i<-(1n<<63n)||i>=(1n<<63n))i=-(1n<<63n);m.gEdx.value=Number(BigInt.asIntN(32,i>>32n));return Number(BigInt.asIntN(32,i));});
  let control=0x9001f;
  args('_controlfp',2,(newval,mask)=>{
    control=(control&~mask)|(newval&mask);
    const precision=control&0x30000;
    m.gCw.value=(m.gCw.value&~0xf00)|((control&0x300)<<2)|(precision===0x20000?0:precision===0x10000?0x200:0x300);
    return control;
  });
  const cmd=permanent('C:\\UbiSoft\\Alex\\Alex_D3D.exe');
  const data={_pctype:m.lowAlloc(4),__mb_cur_max:m.lowAlloc(4),_iob:m.lowAlloc(3*32),_acmdln:m.lowAlloc(4),_adjust_fdiv:m.lowAlloc(4)};
  const table=m.lowAlloc(257*2)+2;
  for(let i=0;i<256;i++)v.setUint16(table+i*2,classBits(i),true);
  set(data._pctype,table);set(data.__mb_cur_max,1);set(data._acmdln,cmd);set(data._adjust_fdiv,0);
  const iat=m.meta.dataIat || {0x598150:lib+'_pctype',0x598154:lib+'__mb_cur_max',0x598174:lib+'_iob',0x59818c:lib+'_acmdln',0x59819c:lib+'_adjust_fdiv'};
  for(const [slot,name] of Object.entries(iat)){
    const ident=name.split('!').pop();
    if(ident in data)set(Number(slot),data[ident]);
  }
  const fmode=m.lowAlloc(4),commode=m.lowAlloc(4);
  args('__p__fmode',0,()=>fmode);args('__p__commode',0,()=>commode);
  const argv=m.lowAlloc(8),envp=m.lowAlloc(4);set(argv,cmd);set(argv+4,0);set(envp,0);
  args('__getmainargs',5,(ac,av,en)=>{set(ac,1);set(av,argv);set(en,envp);return 0;});
  args('_initterm',2,(begin,end)=>{for(let p=begin;p<end;p+=4){const f=word(p);if(f)m.call(f,[]);}return 0;});
  args('__setusermatherr',1,p=>{h.matherr=p;return 0;});
  args('__set_app_type',1,type=>{h.appType=type;return 0;});
  args('_XcptFilter',2,()=>0);args('_except_handler3',0,()=>1);
  for(const name of ['exit','_exit'])args(name,1,code=>{throw new GameExit(code|0);});
  raw('abort',()=>{throw new Error('Native abort()');});
  raw('_setjmp3',esp=>{
    const p=word(esp+4);
    for(const [off,reg] of [[0,'ebp'],[4,'ebx'],[8,'edi'],[12,'esi']])set(p+off,m.exports['g_'+reg].value);
    set(p+16,esp+4);set(p+20,word(esp));set(p+24,word(m.layout.TIB_BASE));return 0;
  });
  args('longjmp',2,(p,n)=>{throw new NativeLongJump(p,n||1,word(p+20));});
  args('bsearch',5,(key,base,num,width,fn)=>{
    let lo=0,hi=num;
    while(lo<hi){const mid=Math.floor((lo+hi)/2),p=base+mid*width,r=m.call(fn,[key,p])|0;if(!r)return p;if(r<0)hi=mid;else lo=mid+1;}return 0;
  });
  args('qsort',4,(base,num,width,fn)=>{
    if(num<2||!width)return 0;
    const order=Array.from({length:num},(_,i)=>i);
    order.sort((a,b)=>m.call(fn,[base+a*width,base+b*width])|0);
    const original=u8.slice(base,base+num*width);order.forEach((s,i)=>u8.set(original.subarray(s*width,(s+1)*width),base+i*width));return 0;
  });
  const fds=new Map(),streams=new Map(),searches=new Map();
  let nextFd=3,nextSearch=1;
  for(let id=0;id<3;id++){
    const p=data._iob+id*32;
    const f={id,p,pos:0,text:true,system:true,writable:id!==0,readable:id===0};
    fds.set(id,f);streams.set(p,f);set(p+12,id?2:1);set(p+16,id);
  }
  function descriptor(path,{readable,writable,append,create,truncate,exclusive,text}){
    path=vfs.resolve(path);
    const st=vfs.stat(path);
    if(st?.directory || (st?.readOnly&&writable) || (!st&&!create) || (st&&exclusive))return null;
    if((!st||truncate)&&!vfs.write(path,new Uint8Array()))return null;
    const id=nextFd++;
    const f={id,p:0,path,pos:append?(st?.size||0):0,readable,writable,append,text,data:null,size:truncate?0:st?.size||0,dirty:false};
    fds.set(id,f);return f;
  }
  function flag(f,bit,clear=false){
    if(f?.p)set(f.p+12,clear?word(f.p+12)&~bit:word(f.p+12)|bit);
  }
  function close(f){
    if(!f)return -1;
    if(f.system)return 0;
    let ok=true;
    if(f.dirty)ok=vfs.write(f.path,f.data.subarray(0,f.size));
    if(f.p){streams.delete(f.p);heap.release(f.p);}
    fds.delete(f.id);
    return ok?0:-1;
  }
  function seek(f,off,whence){
    if(!f||f.system||whence>2)return -1;
    const pos=[0,f.pos,f.size][whence]+(off|0);
    if(pos<0||pos>0x7fffffff)return -1;
    f.pos=pos;flag(f,16,true);return pos;
  }
  function read(f,dest,n){
    if(!f?.readable || n<0){flag(f,32);return -1;}
    if(f.system || !n)return 0;
    const available=Math.max(0,f.size-f.pos);
    if(!available){flag(f,16);return 0;}
    const get=(p,count)=>f.data?f.data.subarray(p,p+count):vfs.readRange(f.path,p,count);
    if(!f.text){
      const size=Math.min(n,available);
      u8.set(get(f.pos,size),dest);f.pos+=size;
      if(size<n)flag(f,16);
      return size;
    }
    let count=0;
    while(count<n&&f.pos<f.size){
      const bytes=get(f.pos,Math.min(f.size-f.pos,n-count+1,32768));
      let i=0;
      while(i<bytes.length && count<n){
        let b=bytes[i++];
        if(b===26){f.pos+=i-1;flag(f,16);return count;}
        if(b===13){
          const next=i<bytes.length ? bytes[i] : f.pos+i<f.size ? get(f.pos+i,1)[0] : -1;
          if(next===10){i++;b=10;}
        }
        u8[dest+count++]=b;
      }
      f.pos+=i;
    }
    if(count<n)flag(f,16);
    return count;
  }
  function write(f,bytes){
    if(!f?.writable){flag(f,32);return -1;}
    if(f.system){ h.log?.(Array.from(bytes,b=>String.fromCharCode(b)).join(''));return bytes.length; }
    let data=bytes;
    if(f.text && bytes.includes(10)){
      const buffer=new Uint8Array(bytes.length+bytes.reduce((n,b)=>n+Number(b===10),0));let at=0;
      for(const b of bytes){if(b===10)buffer[at++]=13;buffer[at++]=b;}data=buffer;
    }
    if(f.append)f.pos=f.size;
    const target=f.pos+data.length;
    if(!f.data||target>f.data.length){
      const larger=new Uint8Array(Math.max(256,f.size*2,target));
      if(f.size)larger.set(f.data?f.data.subarray(0,f.size):vfs.read(f.path));
      f.data=larger;
    }
    f.data.set(data,f.pos);f.pos=target;f.size=Math.max(target,f.size);f.dirty=true;
    if(!f.p){if(!vfs.write(f.path,f.data.subarray(0,f.size)))return -1;f.dirty=false;}
    return bytes.length;
  }
  const scratch=m.lowAlloc(4);
  args('fopen',2,(p,modePtr)=>{
    const mode=cstr(modePtr);if(!/^[rwa]/.test(mode))return 0;
    const first=mode[0],update=mode.includes('+');
    const f=descriptor(cstr(p),{readable:first==='r'||update,writable:first!=='r'||update,
      append:first==='a',create:first!=='r',truncate:first==='w',exclusive:mode.includes('x'),text:!mode.includes('b')&&(mode.includes('t')||word(fmode)!==0x8000)});
    if(!f)return 0;
    f.p=heap.alloc(32,true);if(!f.p){close(f);return 0;}
    set(f.p+12,update?0x80:first==='r'?1:2);set(f.p+16,f.id);streams.set(f.p,f);return f.p;
  });
  args('fclose',1,p=>close(streams.get(p)));
  args('fseek',3,(p,off,w)=>seek(streams.get(p),off,w)<0?-1:0);
  raw('fread',esp=>{
    const dest=word(esp+4),size=word(esp+8),num=word(esp+12),f=streams.get(word(esp+16));
    if(!size||!num||size*num>0xffffffff)return 0;
    const count=Math.floor(Math.max(0,read(f,dest,size*num))/size);
    // The level settings reader opens at 0x4f6842 and omits fclose. Its
    // last fread returns here even on a short read. Other callers can seek
    // after EOF, so close only at this specific call site.
    if(word(esp)===0x4f6bd0)close(f);
    return count;
  });
  args('fwrite',4,(src,size,num,p)=>{if(!size||!num||size*num>0xffffffff)return 0;return Math.floor(Math.max(0,write(streams.get(p),u8.subarray(src,src+size*num)))/size);});
  args('getc',1,p=>read(streams.get(p),scratch,1)>0?u8[scratch]:-1);
  args('putc',2,(byte,p)=>{u8[scratch]=byte;return write(streams.get(p),u8.subarray(scratch,scratch+1))===1?(byte&255):-1;});
  args('fgets',3,(dst,n,p)=>{
    if(!n)return 0;
    let at=0;const f=streams.get(p);
    while(at<n-1 && read(f,dst+at,1)===1){const b=u8[dst+at++];if(b===10)break;}
    if(!at && n!==1)return 0;u8[dst+at]=0;return dst;
  });
  args('_open',3,(p,flags)=>{
    const f=descriptor(cstr(p),{readable:(flags&3)!==1,writable:(flags&3)!==0,
      append:!!(flags&8),create:!!(flags&0x100),truncate:!!(flags&0x200),exclusive:!!(flags&0x400),text:!(flags&0x8000)&&((flags&0x4000)!==0||word(fmode)!==0x8000)});
    return f?f.id:-1;
  });
  args('_close',1,id=>close(fds.get(id)));
  args('_fileno',1,p=>streams.get(p)?.id??-1);
  args('_filelength',1,id=>fds.get(id)?.size??-1);
  args('_tell',1,id=>fds.get(id)?.pos??-1);
  args('_eof',1,id=>{const f=fds.get(id);return f?Number(f.pos>=f.size):-1;});
  args('_lseek',3,(id,off,w)=>seek(fds.get(id),off,w));
  args('_read',3,(id,p,n)=>read(fds.get(id),p,n));
  args('_write',3,(id,p,n)=>write(fds.get(id),u8.subarray(p,p+n)));
  function found(f,p) {
    u8.fill(0,p,p+280);set(p,(f.directory?16:32)|(f.readOnly?1:0));
    set(p+4,f.mtime);set(p+8,f.mtime);set(p+12,f.mtime);set(p+16,f.size);m.writeCStr(p+20,f.name.split('\\').pop(),260);
  }
  args('_findfirst',2,(pattern,p)=>{
    const list=vfs.list(cstr(pattern));if(!list.length)return -1;
    const id=nextSearch++;searches.set(id,{list,index:0});found(vfs.stat(list[0]),p);return id;
  });
  args('_findnext',2,(id,p)=>{const s=searches.get(id);if(!s||++s.index>=s.list.length)return -1;found(vfs.stat(s.list[s.index]),p);return 0;});
  args('_findclose',1,id=>searches.delete(id)?0:-1);
  const bytes=s=>Uint8Array.from(s,c=>c.charCodeAt(0));
  for(const name of ['sprintf','vsprintf','_snprintf','_vsnprintf','fprintf','printf']){
    raw(name,esp=>{
      let p=esp+4;const take=()=>{const r=word(p);p+=4;return r;};
      const stream=name==='printf'||name==='fprintf';
      const dst=name==='printf'?data._iob+32:take();
      const capacity=name.startsWith('_')?take():null;
      const fmt=cstr(take());const result=formatC(m,fmt,name.includes('vs')?take():p);
      if(stream)return write(streams.get(dst),bytes(result));
      if(capacity!==null && result.length>=capacity){
        u8.set(bytes(result.slice(0,capacity)),dst);return result.length>capacity?-1:capacity;
      }
      m.writeCStr(dst,result);return result.length;
    });
  }
  raw('sscanf',esp=>scanC(m,cstr(word(esp+4)),cstr(word(esp+8)),esp+12));
  return Object.fromEntries(Object.entries(data).map(([name,p])=>[lib+name,p]));
}
