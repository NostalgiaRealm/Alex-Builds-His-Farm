// Win32 file handles retain an independent cursor. The VFS resolves paths with the selected disc and locale.
import { GAME_DIR, GAME_EXE } from './kernel32.js';

export function installFiles(m, h) {
  const { vfs, handles } = h;
  const { u32, u8 } = m;
  const api = (name, n, fn) => m.api('KERNEL32.DLL!' + name, n, fn);
  const str = p => m.cstr(p);
  const invalid = 0xffffffff;
  const fail = (error, ret) => { h.lastError = error; return ret; };
  const out = (p, value) => { if (p) u32[p >>> 2] = value; };
  const dir = (s, p, n) => n > s.length ? m.writeCStr(p, s, n) : s.length + 1;
  api('GetCurrentDirectoryA', 2, (n,p) => dir(vfs.cwd,p,n));
  api('SetCurrentDirectoryA', 1, p => vfs.chdir(str(p)) ? 1 : fail(3,0));
  api('GetTempPathA', 2, (n,p) => dir('C:\\Windows\\Temp\\',p,n));
  api('GetWindowsDirectoryA', 2, (p,n) => dir('C:\\Windows',p,n));
  api('GetLogicalDriveStringsA', 2, (n,p) => {
    const s = 'C:\\\0D:\\\0';
    if (n <= s.length) return s.length + 1;
    return m.writeCStr(p,s,n);
  });
  const drive = p => (p ? str(p) : vfs.cwd).slice(0,1).toUpperCase();
  api('GetDriveTypeA', 1, p => ({C:3,D:5}[drive(p)] || 1));
  api('GetDiskFreeSpaceA', 5, (p, sectors, bytes, free, total) => {
    const d = drive(p);
    if (!['C','D'].includes(d)) return fail(3,0);
    out(sectors, d === 'D' ? 1 : 8); out(bytes, d === 'D' ? 2048 : 512);
    out(free, d === 'D' ? 0 : 0x30000); out(total, d === 'D' ? 320000 : 0x40000);
    return 1;
  });
  api('GetVolumeInformationA', 8, (p,label,n,serial,max,flags,fs,fsLen) => {
    const d = drive(p);
    if (!['C','D'].includes(d)) return fail(3,0);
    if (label && n) m.writeCStr(label, d === 'D' ? (vfs.iniGet('C:\\Windows\\UbiSoft\\ubi.ini','Alex Builds His Farm','VolumeName') || 'ALEX') : 'WINDOWS', n);
    if (fs && fsLen) m.writeCStr(fs, d === 'D' ? 'CDFS' : 'FAT32', fsLen);
    out(serial,d === 'D' ? 0xa1e0 : 1); out(max,255); out(flags,d === 'D' ? 0x80001 : 0x6);
    return 1;
  });
  api('CreateFileA',7,(p,access,share,sa,disp) => {
    const path = vfs.resolve(str(p));
    const st = vfs.stat(path);
    if (st?.directory || ((access & 0x40000000) && st?.readOnly)) return fail(5,invalid);
    if (!st && (disp === 3 || disp === 5)) return fail(2,invalid);
    if (disp === 1 && st) return fail(80,invalid);
    if (!st || disp === 2 || disp === 5) {
      if (!vfs.write(path,new Uint8Array())) return fail(5,invalid);
    }
    h.lastError = 0;
    h.onFileOpen?.(path);
    return h.newHandle({type:'file',path,pos:0});
  });
  api('ReadFile',5,(id,buf,n,got) => {
    const f = handles.get(id); out(got,0);
    if (f?.type !== 'file') return fail(6,0);
    const data = vfs.readRange(f.path,f.pos,n);
    if (!data) return fail(30,0);
    u8.set(data,buf); f.pos += data.length; out(got,data.length); return 1;
  });
  api('WriteFile',5,(id,buf,n,written) => {
    const f = handles.get(id); out(written,0);
    if (f?.type !== 'file') return fail(6,0);
    const old = vfs.read(f.path) || new Uint8Array();
    const data = new Uint8Array(Math.max(old.length, f.pos+n));
    data.set(old); data.set(u8.subarray(buf,buf+n),f.pos);
    if (!vfs.write(f.path,data)) return fail(5,0);
    f.pos += n; out(written,n); return 1;
  });
  api('SetFilePointer',4,(id,delta,high,whence) => {
    const f = handles.get(id);
    if (f?.type !== 'file') return fail(6,invalid);
    const base = [0, f.pos, vfs.stat(f.path).size][whence];
    const dest = base + (high ? (m.i32[high>>>2]*4294967296+(delta>>>0)) : (delta|0));
    if (!Number.isSafeInteger(dest) || dest < 0) return fail(131,invalid);
    out(high,Math.floor(dest/4294967296)); f.pos = dest; return dest >>> 0;
  });
  api('GetFileTime',4,(id,...dates) => {
    if (handles.get(id)?.type !== 'file') return fail(6,0);
    for (const p of dates) if (p) m.view.setBigUint64(p,125911584000000000n,true);
    return 1;
  });
  api('GetFileSize',2,(id,p) => {
    const f = handles.get(id);
    if (f?.type !== 'file') return fail(6,invalid);
    out(p,0); return vfs.stat(f.path).size;
  });
  api('GetFileType',1,id => handles.get(id)?.type === 'file' ? 1 : 0);
  api('FlushFileBuffers',1,id => handles.has(id) ? 1 : fail(6,0));
  api('DeleteFileA',1,p => vfs.remove(str(p)) ? 1 : fail(2,0));
  api('CloseHandle',1,id => handles.delete(id) ? 1 : fail(6,0));
  api('GetPrivateProfileStringA',6,(section,key,def,dst,n,file) => {
    if (!dst || !n) return 0;
    const path = str(file);
    if (section && key) return m.writeCStr(dst,vfs.iniGet(path,str(section),str(key)) ?? str(def).trimEnd(),n);
    const raw = vfs.read(path);
    const lines = raw ? new TextDecoder('windows-1252').decode(raw).split(/\r?\n/) : [];
    let inSection = false;
    const names = [];
    for (const line of lines) {
      const match = /^\s*\[([^\]]+)\]/.exec(line);
      if (match) {
        inSection = section && match[1].toLowerCase() === str(section).toLowerCase();
        if (!section) names.push(match[1]);
      } else if (inSection && /^[^;#=]+\s*=/.test(line)) names.push(line.split('=')[0].trim());
    }
    const length = m.writeCStr(dst,names.join('\0'),Math.max(1,n-1));
    if (length+1<n) u8[dst+length+1]=0;
    return names.length ? Math.min(length+1,n-2) : 0;
  });
  api('WritePrivateProfileStringA',4,(s,k,v,f) => vfs.iniSet(str(f),str(s),str(k),v ? str(v) : null) ? 1 : 0);
  api('OutputDebugStringA',1,p => { h.log(str(p)); return 0; });
  api('DebugBreak',0,() => { throw new Error('Native DebugBreak at '+u32[m.esp>>>2].toString(16)); });
  api('WinExec',2,() => 2);
  m.api('SHELL32.DLL!FindExecutableA',3,() => 31);
}

export function installModules(m,h) {
  const mods = m.meta.modules;
  const main = mods.find(x => !x.isDll);
  const selected = m.meta.runtime_sets[h.locale];
  const refs = new Map([[main.base,1]]);
  const systems = new Map([...new Set(Object.values(m.meta.thunks).map(n=>n.split('!')[0].toLowerCase()))].map((n,i)=>[n,0x77000000+i*65536]));
  const name = p => m.cstr(p).split(/[\\/]/).pop().toLowerCase();
  const native = n => mods.find(x => x.name === selected[n] || (x === main && n === 'alex_d3d.exe'));
  const api = (n,k,fn) => m.api('KERNEL32.DLL!'+n,k,fn);
  api('GetModuleHandleA',1,p=>{
    if (!p) return main.base;
    const n=name(p), mod=native(n);
    return (mod && refs.get(mod.base) ? mod.base : systems.get(n) || systems.get(n+'.dll')) || 0;
  });
  api('GetModuleFileNameA',3,(id,p,n)=>{
    const mod=id ? mods.find(x=>x.base===id) : main;
    return mod ? m.writeCStr(p,mod===main ? GAME_EXE : GAME_DIR+'\\DLL\\'+mod.file,n) : 0;
  });
  api('LoadLibraryA',1,p=>{
    const n=name(p), mod=native(n);
    if (!mod) return systems.get(n) || systems.get(n+'.dll') || 0;
    const count=refs.get(mod.base)||0;
    refs.set(mod.base,count+1);
    if (!count && mod.entry && !m.call(mod.entry,[mod.base,1,0])) { refs.delete(mod.base); return 0; }
    h.log('Loaded '+mod.file); return mod.base;
  });
  api('FreeLibrary',1,id=>{
    const mod=mods.find(x=>x.base===id), n=refs.get(id)||0;
    if (!mod || mod===main) return [...systems.values()].includes(id) ? 1 : 0;
    if (n===1 && mod.entry) m.call(mod.entry,[id,0,0]);
    refs.set(id,Math.max(0,n-1)); return n ? 1 : 0;
  });
  api('GetProcAddress',2,(id,p)=>{
    const mod=mods.find(x=>x.base===id);
    const n=p<65536 ? p : m.cstr(p);
    if(mod){
      if(Array.isArray(mod.exports))return mod.exports.find(e => e[typeof n==='number' ? 0 : 1]===n)?.[2]||0;
      return mod.exports[n] || 0;
    }
    const system=[...systems].find(([,v])=>v===id)?.[0];
    const fn=system?.toUpperCase()+'!'+n;
    return m.bound.has(fn) ? m.layout.THUNK_BASE+m.thunkId(fn) : 0;
  });
}
