import { GameExit } from './machine.js';


const INVALID_HANDLE = 0xFFFFFFFF;
export const GAME_DIR = 'C:\\UbiSoft\\Alex';
export const GAME_EXE = GAME_DIR + '\\Alex_D3D.exe';

/**
 * Heap for every allocation API. Small blocks come from per-size free lists; large blocks from an
 * address-ordered free list with coalescing, so scene loads and unloads do not grow memory forever.
 * Block header (16 bytes before the pointer): [capacity, requested size, magic, 0].
 */
export class Heap {
  constructor(m, base, limit) {
    this.m = m;
    this.bump = base;
    this.highWater = base;
    this.limit = limit;
    this.small = new Map();
    this.large = [];            // free blocks [addr, size] sorted by addr (addr = header start)
    this.pageBump = limit;
    this.bytesInUse = 0;
  }

  alloc(size, zero = false) {
    const m = this.m;
    const n = Math.max(16, (size + 15) & ~15);
    let p = 0;
    let fresh = false;
    if (n <= 1024) {
      const list = this.small.get(n);
      if (list && list.length) p = list.pop();
    } else {
      const L = this.large;
      let best = -1;
      for (let k = 0; k < L.length; k++) {
        if (L[k][1] >= n + 16 && (best < 0 || L[k][1] < L[best][1])) {
          best = k;
          if (L[k][1] === n + 16) break;
        }
      }
      if (best >= 0) {
        const blk = L[best];
        p = blk[0] + 16;
        const rest = blk[1] - (n + 16);
        if (rest >= 1024 + 32) {
          blk[0] += n + 16;
          blk[1] = rest;
          m.u32[(p - 16) >> 2] = n;
        } else {
          L.splice(best, 1);
          m.u32[(p - 16) >> 2] = blk[1] - 16;
        }
      }
    }
    if (!p) {
      p = this.bump + 16;
      this.bump = p + n;
      if (this.bump >= this.pageBump) throw new Error('out of game memory (heap ' + (this.bytesInUse >> 20) + ' MB in use)');
      m.u32[(p - 16) >> 2] = n;
      // memory above the high-water mark has never been handed out and is still zero
      fresh = p - 16 >= this.highWater;
      if (this.bump > this.highWater) this.highWater = this.bump;
    }
    m.u32[(p - 12) >> 2] = size;
    m.u32[(p - 8) >> 2] = 0x48454150;
    this.bytesInUse += m.u32[(p - 16) >> 2];
    if (zero && !fresh) m.u8.fill(0, p, p + n);
    return p;
  }

  valid(p) {
    return p > 16 && p < this.bump && this.m.u32[(p - 8) >> 2] === 0x48454150;
  }

  size(p) { return this.valid(p) ? this.sizeOf(p) : 0; }

  sizeOf(p) {
    return this.m.u32[(p - 12) >> 2];
  }

  release(p) {
    if (!p) return;
    const m = this.m;
    if (!this.valid(p)) return;   // double free or foreign pointer: ignore, as HeapFree fails softly
    this.onRelease?.(p);
    const n = m.u32[(p - 16) >> 2];
    m.u32[(p - 8) >> 2] = 0;
    this.bytesInUse -= n;
    if (n <= 1024) {
      let list = this.small.get(n);
      if (!list) this.small.set(n, list = []);
      list.push(p);
      return;
    }
    const L = this.large;
    const a = p - 16;
    let lo = 0;
    let hi = L.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (L[mid][0] < a) lo = mid + 1; else hi = mid;
    }
    let blk = [a, n + 16];
    if (lo < L.length && a + blk[1] === L[lo][0]) {
      blk[1] += L[lo][1];
      L.splice(lo, 1);
    }
    if (lo > 0 && L[lo - 1][0] + L[lo - 1][1] === a) {
      L[lo - 1][1] += blk[1];
      blk = L[lo - 1];
    } else {
      L.splice(lo, 0, blk);
    }
    if (blk[0] + blk[1] === this.bump) {
      // the top block goes back to the bump area
      this.bump = blk[0];
      L.splice(L.indexOf(blk), 1);
    }
  }

  realloc(p, size, zero = false) {
    const m = this.m;
    const cap = m.u32[(p - 16) >> 2];
    const oldSize = m.u32[(p - 12) >> 2];
    if (size <= cap) {
      m.u32[(p - 12) >> 2] = size;
      if (zero && size > oldSize) m.u8.fill(0, p + oldSize, p + size);
      return p;
    }
    const q = this.alloc(Math.max(size, size < 65536 ? size * 2 : size + (size >> 2)), false);
    m.u32[(q - 12) >> 2] = size;
    m.u8.copyWithin(q, p, p + Math.min(oldSize, size));
    if (zero) m.u8.fill(0, q + oldSize, q + size);
    this.release(p);
    return q;
  }

  /** Page-aligned block for VirtualAlloc, zero on first use. */
  pages(size) {
    const n = (size + 0xFFFF) & ~0xFFFF;
    this.pageBump -= n;
    if (this.pageBump <= this.bump) throw new Error('out of game memory (pages)');
    return this.pageBump;
  }
}

export function installKernel32(m, host) {
  const { u8, u16, u32 } = m;
  const L = m.layout;
  const heap = new Heap(m, L.HEAP_BASE, L.MEM_PAGES * 65536);
  host.heap = heap;
  host.lastError = 0;
  const setErr = (e) => { host.lastError = e; };
  const handles = host.handles = new Map();
  let nextHandle = 0x100;
  host.newHandle = (obj) => { const h = nextHandle; nextHandle += 4; handles.set(h, obj); return h; };
  const K = 'KERNEL32.DLL!';

  const cmdLineStr = host.commandLine || '"' + GAME_EXE + '"';
  const cmdLine = m.lowAlloc(cmdLineStr.length + 1);
  m.writeCStr(cmdLine, cmdLineStr);
  const environment = new Map([
    ['WINDIR', 'C:\\WINDOWS'], ['SYSTEMROOT', 'C:\\WINDOWS'],
    ['TEMP', 'C:\\WINDOWS\\TEMP'], ['TMP', 'C:\\WINDOWS\\TEMP'],
    ['PATH', 'C:\\WINDOWS;C:\\WINDOWS\\SYSTEM;' + GAME_DIR],
  ]);
  const environmentBlocks = new Set();
  const makeEnvironment = (wide) => {
    const value = [...environment].map(([key, val]) => key + '=' + val).join('\0') + '\0\0';
    const p = heap.alloc(value.length * (wide ? 2 : 1));
    for (let i = 0; i < value.length; i++) {
      if (wide) u16[(p >> 1) + i] = value.charCodeAt(i); else u8[p + i] = value.charCodeAt(i);
    }
    environmentBlocks.add(p); return p;
  };

  // --- process and CRT start-up ---------------------------------------------
  m.api(K + 'GetVersion', 0, () => 0x00000501);    // Windows XP: retail NT waveOut backend
  m.api(K + 'GetVersionExA', 1, (p) => {
    u32[(p + 4) >> 2] = 5;
    u32[(p + 8) >> 2] = 1;
    u32[(p + 12) >> 2] = 2600;
    u32[(p + 16) >> 2] = 2;   // VER_PLATFORM_WIN32_NT
    u8[p + 20] = 0;
    return 1;
  });
  m.api(K + 'GetProcessVersion', 1, () => 0x00040000);
  m.api(K + 'GetCommandLineA', 0, () => cmdLine);
  m.api(K + 'GetStartupInfoA', 1, (p) => {
    u8.fill(0, p, p + 68);
    u32[p >> 2] = 68;
    return 0;
  });
  m.api(K + 'ExitProcess', 1, (code) => { throw new GameExit(code); });
  m.api(K + 'TerminateProcess', 2, (h, code) => { throw new GameExit(code); });
  m.api(K + 'FatalAppExitA', 2, (a, msg) => { throw new Error('FatalAppExit: ' + m.cstr(msg)); });
  m.api(K + 'GetCurrentProcess', 0, () => 0xFFFFFFFF);
  m.api(K + 'GetCurrentThread', 0, () => 0xFFFFFFFE);
  m.api(K + 'GetCurrentThreadId', 0, () => 1);
  m.api(K + 'GetLastError', 0, () => host.lastError);
  m.api(K + 'SetLastError', 1, (e) => { host.lastError = e; return 0; });
  m.api(K + 'SetErrorMode', 1, () => 0);
  m.api(K + 'SetUnhandledExceptionFilter', 1, () => 0);
  m.api(K + 'UnhandledExceptionFilter', 1, () => 0);
  m.api(K + 'SetConsoleCtrlHandler', 2, () => 1);
  m.api(K + 'RaiseException', 4, (code, flags, n, args) => {
    // C++ throw (0xE06D7363) or SEH. See docs/recompiler.md, Exceptions.
    return host.raiseException(code, flags, n, args);
  });
  m.api(K + 'RtlUnwind', 4, (frame, ip, rec, ret) => host.rtlUnwind(frame, ip, rec, ret));
  m.api(K + 'IsBadWritePtr', 2, (p) => (p < 0x10000 ? 1 : 0));
  m.api(K + 'IsBadReadPtr', 2, (p) => (p < 0x10000 ? 1 : 0));
  m.api(K + 'IsBadCodePtr', 1, (p) => (m.isCode(p) ? 0 : 1));
  m.api(K + 'SetHandleCount', 1, (n) => n);
  m.api(K + 'GetStdHandle', 1, () => 0);
  m.api(K + 'SetStdHandle', 2, () => 1);
  m.api(K + 'GetEnvironmentStrings', 0, () => makeEnvironment(false));
  m.api(K + 'GetEnvironmentStringsA', 0, () => makeEnvironment(false));
  m.api(K + 'GetEnvironmentStringsW', 0, () => makeEnvironment(true));
  const freeEnvironment = (p) => {
    if (!environmentBlocks.delete(p)) { setErr(87); return 0; }
    heap.release(p); return 1;
  };
  m.api(K + 'FreeEnvironmentStringsA', 1, freeEnvironment);
  m.api(K + 'FreeEnvironmentStringsW', 1, freeEnvironment);
  m.api(K + 'SetEnvironmentVariableA', 2, (name, value) => {
    const key = m.cstr(name).toUpperCase();
    if (!key || key.includes('=')) { setErr(87); return 0; }
    if (value) environment.set(key, m.cstr(value)); else environment.delete(key);
    return 1;
  });
  m.api(K + 'GetEnvironmentVariableA', 3, (name, out, size) => {
    const value = environment.get(m.cstr(name).toUpperCase());
    if (value === undefined) { setErr(203); return 0; }
    if (size <= value.length) return value.length + 1;
    if (out) m.writeCStr(out, value, size);
    return value.length;
  });
  m.api(K + 'ExpandEnvironmentStringsA', 3, (src, dst, n) => {
    const s = m.cstr(src).replace(/%([^%]+)%/g, (match, key) => environment.get(key.toUpperCase()) ?? match);
    if (dst && n) m.writeCStr(dst, s, n);
    return s.length + 1;
  });
  m.api(K + 'GetSystemInfo', 1, (p) => {
    u8.fill(0, p, p + 36);
    u32[(p + 4) >> 2] = 4096;
    u32[(p + 8) >> 2] = 0x00010000;
    u32[(p + 12) >> 2] = 0x7FFEFFFF;
    u32[(p + 16) >> 2] = 1;
    u32[(p + 20) >> 2] = 1;
    u32[(p + 24) >> 2] = 586;
    u32[(p + 28) >> 2] = 65536;
    u16[(p + 32) >> 1] = 5;
    return 0;
  });
  m.api(K + 'GlobalMemoryStatus', 1, (p) => {
    const free = Math.max(0, heap.pageBump - heap.bump);
    u32[p >> 2] = 32;
    u32[(p + 4) >> 2] = 50;
    u32[(p + 8) >> 2] = 64 << 20;
    u32[(p + 12) >> 2] = Math.min(free, 48 << 20);
    u32[(p + 16) >> 2] = 256 << 20;
    u32[(p + 20) >> 2] = Math.min(free, 128 << 20);
    u32[(p + 24) >> 2] = 2047 << 20;
    u32[(p + 28) >> 2] = Math.min(free, 1024 << 20);
    return 0;
  });
  m.api(K + 'MulDiv', 3, (a, b, c) => {
    a |= 0; b |= 0; c |= 0;
    if (!c) return -1;
    const r = (a * b) / c;
    return (r >= 0 ? Math.floor(r + 0.5) : Math.ceil(r - 0.5)) | 0;
  });
  m.api(K + 'InterlockedIncrement', 1, (p) => (u32[p >> 2] = (u32[p >> 2] + 1) >>> 0) | 0);
  m.api(K + 'InterlockedDecrement', 1, (p) => (u32[p >> 2] = (u32[p >> 2] - 1) >>> 0) | 0);
  m.api(K + 'InitializeCriticalSection', 1, () => 0);
  m.api(K + 'DeleteCriticalSection', 1, () => 0);
  m.api(K + 'EnterCriticalSection', 1, () => 0);
  m.api(K + 'LeaveCriticalSection', 1, () => 0);
  const tls = [];
  m.api(K + 'TlsAlloc', 0, () => { tls.push(0); return tls.length - 1; });
  m.api(K + 'TlsFree', 1, () => 1);
  m.api(K + 'TlsGetValue', 1, (i) => { host.lastError = 0; return tls[i] | 0; });
  m.api(K + 'TlsSetValue', 2, (i, v) => { tls[i] = v; return 1; });

  // Blocking calls are installed by threads.js after kernel initialization.
  m.api(K + 'DuplicateHandle', 7, (sp, h, tp, out) => { if (out) u32[out >> 2] = h; return 1; });
  m.api(K + 'Sleep', 1, (ms) => { host.sleep(ms); return 0; });

  // --- heap -------------------------------------------------------------------
  m.api(K + 'HeapCreate', 3, () => 1);
  m.api(K + 'HeapDestroy', 1, () => 1);
  m.api(K + 'HeapAlloc', 3, (h, flags, size) => heap.alloc(size, (flags & 8) !== 0));
  m.api(K + 'HeapFree', 3, (h, flags, p) => { heap.release(p); return 1; });
  m.api(K + 'HeapReAlloc', 4, (h, flags, p, size) => heap.realloc(p, size, (flags & 8) !== 0));
  m.api(K + 'HeapSize', 3, (h, flags, p) => heap.sizeOf(p));
  m.api(K + 'VirtualAlloc', 4, (addr, size) => (addr || heap.pages(size)));
  m.api(K + 'VirtualFree', 3, (addr, size, type) => {
    if (type & 0x4000 && size) u8.fill(0, addr, addr + size);
    return 1;
  });

  // Global/Local memory. GMEM_MOVEABLE (2) blocks get a real handle: an 8-byte entry
  // [pointer, lock count | flags] in a table, so GlobalReAlloc can move the data while the
  // handle stays valid, as the title's Mac-style handle code expects. Fixed blocks are pointers.
  const HT_BASE = m.lowAlloc(0x10000);
  const HT_END = HT_BASE + 0x10000;
  let htNext = HT_BASE;
  const htFree = [];
  const isHandle = (h) => h >= HT_BASE && h < HT_END;
  const gAlloc = (flags, size) => {
    const zero = (flags & 0x40) !== 0;
    if (!(flags & 2)) return heap.alloc(size, zero);
    let h = htFree.pop();
    if (!h) {
      h = htNext;
      htNext += 8;
      if (htNext > HT_END) throw new Error('out of memory handles');
    }
    u32[h >> 2] = heap.alloc(size, zero);
    u32[(h + 4) >> 2] = 0;
    return h;
  };
  const gLock = (h) => {
    if (!isHandle(h)) return h;
    u32[(h + 4) >> 2]++;
    return u32[h >> 2];
  };
  const gUnlock = (h) => {
    if (!isHandle(h)) return 1;
    if (u32[(h + 4) >> 2] > 0) u32[(h + 4) >> 2]--;
    return u32[(h + 4) >> 2] ? 1 : 0;
  };
  const gFree = (h) => {
    if (!h) return 0;
    if (isHandle(h)) {
      heap.release(u32[h >> 2]);
      u32[h >> 2] = 0;
      htFree.push(h);
    } else heap.release(h);
    return 0;
  };
  const gSize = (h) => {
    const p = isHandle(h) ? u32[h >> 2] : h;
    return p && heap.valid(p) ? heap.sizeOf(p) : 0;
  };
  const gReAlloc = (h, size, flags) => {
    if (flags & 0x80) return h;             // GMEM_MODIFY: only attributes change
    const zero = (flags & 0x40) !== 0;
    if (isHandle(h)) {
      u32[h >> 2] = u32[h >> 2] ? heap.realloc(u32[h >> 2], size, zero) : heap.alloc(size, zero);
      return h;
    }
    return heap.realloc(h, size, zero);
  };
  const gHandle = (p) => {
    // pointer -> handle: scan is rare (GlobalHandle is used by the C runtime's GlobalFreePtr style macros)
    for (let h = HT_BASE; h < htNext; h += 8) if (u32[h >> 2] === p) return h;
    return p;
  };
  host.globalLock = gLock;
  host.globalUnlock = gUnlock;
  host.globalAlloc = gAlloc;
  host.globalSize = gSize;
  host.globalFree = gFree;
  for (const pre of ['Global', 'Local']) {
    m.api(K + pre + 'Alloc', 2, gAlloc);
    m.api(K + pre + 'Lock', 1, gLock);
    m.api(K + pre + 'Unlock', 1, gUnlock);
    m.api(K + pre + 'Free', 1, gFree);
    m.api(K + pre + 'Size', 1, gSize);
    m.api(K + pre + 'ReAlloc', 3, gReAlloc);
    m.api(K + pre + 'Handle', 1, gHandle);
    m.api(K + pre + 'Flags', 1, (h) => (isHandle(h) ? u32[(h + 4) >> 2] & 0xFF : 0));
  }
  const atoms = new Map();
  const atomNames = new Map();
  let nextAtom = 0xC000;
  host.addAtom = (s) => {
    const k = s.toUpperCase();
    if (!atoms.has(k)) { atoms.set(k, nextAtom); atomNames.set(nextAtom, s); nextAtom++; }
    return atoms.get(k);
  };
  host.atomName = (a) => atomNames.get(a);
  m.api(K + 'GlobalAddAtomA', 1, (p) => (p < 0x10000 ? p : host.addAtom(m.cstr(p))));
  m.api(K + 'GlobalDeleteAtom', 1, () => 0);
  m.api(K + 'GlobalGetAtomNameA', 3, (a, p, n) => m.writeCStr(p, atomNames.get(a) || '', n));

  // --- time ---------------------------------------------------------------------
  const msNow = () => { host.pollAsync(); return host.nowMs() >>> 0; };
  m.api(K + 'QueryPerformanceFrequency', 1, (p) => { u32[p >> 2] = 1000000; u32[(p + 4) >> 2] = 0; return 1; });
  m.api(K + 'QueryPerformanceCounter', 1, (p) => {
    host.pollAsync();
    const t = Math.floor(host.nowMs() * 1000);
    u32[p >> 2] = t % 4294967296;
    u32[(p + 4) >> 2] = Math.floor(t / 4294967296);
    return 1;
  });
  m.api(K + 'GetTickCount', 0, msNow);
  const writeSystemTime = (p, d) => {
    u16[p >> 1] = d.getUTCFullYear();
    u16[(p + 2) >> 1] = d.getUTCMonth() + 1;
    u16[(p + 4) >> 1] = d.getUTCDay();
    u16[(p + 6) >> 1] = d.getUTCDate();
    u16[(p + 8) >> 1] = d.getUTCHours();
    u16[(p + 10) >> 1] = d.getUTCMinutes();
    u16[(p + 12) >> 1] = d.getUTCSeconds();
    u16[(p + 14) >> 1] = d.getUTCMilliseconds();
  };
  const nowDate = () => new Date(host.wallClockMs());
  m.api(K + 'GetSystemTime', 1, (p) => { writeSystemTime(p, nowDate()); return 0; });
  m.api(K + 'GetLocalTime', 1, (p) => {
    const d = nowDate();
    writeSystemTime(p, new Date(d.getTime() - d.getTimezoneOffset() * 60000));
    return 0;
  });
  const writeFileTime = (p, ms) => {
    const t = BigInt(Math.floor(ms)) * 10000n + 116444736000000000n;
    u32[p >> 2] = Number(t & 0xFFFFFFFFn);
    u32[(p + 4) >> 2] = Number(t >> 32n);
  };
  const copy8 = (a, b) => { u32[b >> 2] = u32[a >> 2]; u32[(b + 4) >> 2] = u32[(a + 4) >> 2]; return 1; };
  m.api(K + 'FileTimeToLocalFileTime', 2, copy8);
  m.api(K + 'LocalFileTimeToFileTime', 2, copy8);
  m.api(K + 'FileTimeToSystemTime', 2, (a, b) => {
    const t = (BigInt(u32[(a + 4) >> 2]) << 32n) | BigInt(u32[a >> 2]);
    writeSystemTime(b, new Date(Number((t - 116444736000000000n) / 10000n)));
    return 1;
  });
  m.api(K + 'SystemTimeToFileTime', 2, (a, b) => {
    const d = Date.UTC(u16[a >> 1], u16[(a + 2) >> 1] - 1, u16[(a + 6) >> 1], u16[(a + 8) >> 1], u16[(a + 10) >> 1], u16[(a + 12) >> 1], u16[(a + 14) >> 1]);
    writeFileTime(b, d);
    return 1;
  });
  m.api(K + 'GetTimeZoneInformation', 1, (p) => { u8.fill(0, p, p + 172); return 0; });

  // --- locale -------------------------------------------------------------------
  m.api(K + 'GetACP', 0, () => 1252);
  m.api(K + 'GetOEMCP', 0, () => 437);
  m.api(K + 'GetCPInfo', 2, (cp, p) => { u8.fill(0, p, p + 18); u32[p >> 2] = 1; u8[p + 4] = 0x3F; return 1; });
  m.api(K + 'IsValidCodePage', 1, () => 1);
  m.api(K + 'IsValidLocale', 2, () => 1);
  m.api(K + 'GetUserDefaultLCID', 0, () => 0x0409);
  m.api(K + 'GetThreadLocale', 0, () => 0x0409);
  const LOCALE = { 0x0E: '.', 0x0F: ',', 0x10: '3;0', 0x1D: '/', 0x1E: ':', 0x1F: 'M/d/yy', 0x20: 'dddd, MMMM dd, yyyy', 0x1003: 'h:mm:ss tt', 0x28: 'AM', 0x29: 'PM', 0x1004: '1252', 0x0B: '437', 0x01: '0409', 0x1001: 'English', 0x1002: 'United States', 0x03: 'ENU' };
  m.api(K + 'GetLocaleInfoA', 4, (lc, t, p, n) => {
    const s = LOCALE[t & 0xFFFF] || '';
    if (!n) return s.length + 1;
    m.writeCStr(p, s, n);
    return Math.min(s.length + 1, n);
  });
  m.api(K + 'GetLocaleInfoW', 4, (lc, t, p, n) => {
    const s = LOCALE[t & 0xFFFF] || '';
    if (!n) return s.length + 1;
    for (let k = 0; k < Math.min(s.length, n - 1); k++) m.view.setUint16(p + k * 2, s.charCodeAt(k), true);
    m.view.setUint16(p + Math.min(s.length, n - 1) * 2, 0, true);
    return Math.min(s.length + 1, n);
  });
  m.api(K + 'MultiByteToWideChar', 6, (cp, fl, src, cb, dst, cw) => {
    let n = cb;
    if (n === 0xFFFFFFFF) { n = 0; while (u8[src + n]) n++; n++; }
    if (!cw) return n;
    n = Math.min(n, cw);
    for (let k = 0; k < n; k++) m.view.setUint16(dst + k * 2, u8[src + k], true);
    return n;
  });
  m.api(K + 'WideCharToMultiByte', 8, (cp, fl, src, cw, dst, cb) => {
    let n = cw;
    if (n === 0xFFFFFFFF) { n = 0; while (m.view.getUint16(src + n * 2, true)) n++; n++; }
    if (!cb) return n;
    n = Math.min(n, cb);
    for (let k = 0; k < n; k++) {
      const c = m.view.getUint16(src + k * 2, true);
      u8[dst + k] = c < 256 ? c : 0x3F;
    }
    return n;
  });
  const ctype1 = (c) => {
    let f = 0;
    if (c >= 0x41 && c <= 0x5A) f |= 0x81 | 0x100;
    if (c >= 0x61 && c <= 0x7A) f |= 0x82 | 0x100;
    if (c >= 0x30 && c <= 0x39) f |= 0x84;
    if (c === 0x20 || (c >= 9 && c <= 13)) f |= 0x08;
    if (c === 0x20) f |= 0x40;
    if (c < 0x20 || c === 0x7F) f |= 0x20;
    if ((c >= 0x21 && c <= 0x2F) || (c >= 0x3A && c <= 0x40) || (c >= 0x5B && c <= 0x60) || (c >= 0x7B && c <= 0x7E)) f |= 0x10;
    if ((c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66)) f |= 0x80;
    if (c >= 0xC0 && c <= 0xDE && c !== 0xD7) f |= 0x101;
    if (c >= 0xDF && c <= 0xFF && c !== 0xF7) f |= 0x102;
    return f;
  };
  const strTypeA = (t, src, n, out) => {
    if (n === 0xFFFFFFFF) n = 0x7FFFFFFF;
    for (let k = 0; k < n; k++) {
      const c = u8[src + k];
      m.view.setUint16(out + k * 2, ctype1(c), true);
      if (!c && n === 0x7FFFFFFF) break;
    }
    return 1;
  };
  m.api(K + 'GetStringTypeA', 5, (lc, t, src, n, out) => strTypeA(t, src, n, out));
  m.api(K + 'GetStringTypeExA', 5, (lc, t, src, n, out) => strTypeA(t, src, n, out));
  m.api(K + 'GetStringTypeW', 4, (t, src, n, out) => {
    if (n === 0xFFFFFFFF) n = 0x7FFFFFFF;
    for (let k = 0; k < n; k++) {
      const c = m.view.getUint16(src + k * 2, true);
      m.view.setUint16(out + k * 2, ctype1(c), true);
      if (!c && n === 0x7FFFFFFF) break;
    }
    return 1;
  });
  const lcmapChar = (c, fl) => {
    if (fl & 0x200 && ((c >= 0x61 && c <= 0x7A) || (c >= 0xE0 && c <= 0xFE && c !== 0xF7))) return c - 32;
    if (fl & 0x100 && ((c >= 0x41 && c <= 0x5A) || (c >= 0xC0 && c <= 0xDE && c !== 0xD7))) return c + 32;
    return c;
  };
  m.api(K + 'LCMapStringA', 6, (lc, fl, src, n, dst, cb) => {
    if (n === 0xFFFFFFFF) { n = 0; while (u8[src + n]) n++; n++; }
    if (!cb) return n;
    n = Math.min(n, cb);
    for (let k = 0; k < n; k++) u8[dst + k] = lcmapChar(u8[src + k], fl);
    return n;
  });
  m.api(K + 'LCMapStringW', 6, (lc, fl, src, n, dst, cb) => {
    if (n === 0xFFFFFFFF) { n = 0; while (m.view.getUint16(src + n * 2, true)) n++; n++; }
    if (!cb) return n;
    n = Math.min(n, cb);
    for (let k = 0; k < n; k++) m.view.setUint16(dst + k * 2, lcmapChar(m.view.getUint16(src + k * 2, true), fl), true);
    return n;
  });
  const latin1At = (p, n) => { let s = ''; for (let k = 0; k < n; k++) s += String.fromCharCode(u8[p + k]); return s; };
  host.latin1At = latin1At;
  m.api(K + 'CompareStringA', 6, (lc, fl, a, na, b, nb) => {
    const sa = na === 0xFFFFFFFF ? m.cstr(a) : latin1At(a, na);
    const sb = nb === 0xFFFFFFFF ? m.cstr(b) : latin1At(b, nb);
    const x = fl & 1 ? sa.toLowerCase() : sa;
    const y = fl & 1 ? sb.toLowerCase() : sb;
    return x < y ? 1 : x > y ? 3 : 2;
  });
  m.api(K + 'CompareStringW', 6, (lc, flags, a, na, b, nb) => {
    const text = (p, n) => {
      let s = '';
      for (let k = 0; n === 0xFFFFFFFF || k < n; k++) {
        const c = m.view.getUint16(p + k * 2, true);
        if (n === 0xFFFFFFFF && !c) break;
        s += String.fromCharCode(c);
      }
      return flags & 1 ? s.toUpperCase() : s;
    };
    const x = text(a, na), y = text(b, nb);
    return x < y ? 1 : x > y ? 3 : 2;
  });
  m.api(K + 'lstrlenA', 1, (p) => { if (!p) return 0; let n = 0; while (u8[p + n]) n++; return n; });
  m.api(K + 'lstrcpyA', 2, (d, s) => { let k = 0; do { u8[d + k] = u8[s + k]; } while (u8[s + k++]); return d; });
  m.api(K + 'lstrcpynA', 3, (d, s, n) => {
    if (!n) return d;
    let k = 0;
    while (k < n - 1 && u8[s + k]) { u8[d + k] = u8[s + k]; k++; }
    u8[d + k] = 0;
    return d;
  });
  m.api(K + 'lstrcatA', 2, (d, s) => { let e = d; while (u8[e]) e++; let k = 0; do { u8[e + k] = u8[s + k]; } while (u8[s + k++]); return d; });
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  m.api(K + 'lstrcmpA', 2, (a, b) => cmp(m.cstr(a), m.cstr(b)));
  m.api(K + 'lstrcmpiA', 2, (a, b) => cmp(m.cstr(a).toLowerCase(), m.cstr(b).toLowerCase()));
  m.api(K + 'FormatMessageA', 7, (fl, src, id, lang, buf, n) => {
    const s = 'Error ' + id;
    if (fl & 0x100) { const p = heap.alloc(s.length + 1); m.writeCStr(p, s); u32[buf >> 2] = p; } else m.writeCStr(buf, s, n);
    return s.length;
  });

}
