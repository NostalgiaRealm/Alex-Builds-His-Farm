// The translated engine performs synchronous Win32 and CRT I/O. Run the
// browser instance in a worker when worker WebGL 2 is available. CD and
// installed paths have separate roots.
const GAME = 'C:\\UbiSoft\\Alex';
const PAGE = 128 * 1024;
const CACHE_BYTES = 48 * 1024 * 1024;
const ascii = bytes => Array.from(bytes, n => String.fromCharCode(n)).join('');
const bytesOf = text => Uint8Array.from(text, s => s.charCodeAt(0));
const lower = name => name.toLowerCase();
const parentOf = path => path.slice(0, Math.max(3, path.lastIndexOf('\\')));

function dosPath(raw, cwd, driveCwds) {
  let path = String(raw).replaceAll('/', '\\');
  let drive = cwd.slice(0, 2);
  if (/^[A-Za-z]:/.test(path)) {
    drive = path[0].toUpperCase() + ':';
    path = path.slice(2);
  }
  const base = driveCwds.get(drive) || drive + '\\';
  const parts = path.startsWith('\\') ? [] : base.slice(3).split('\\').filter(Boolean);
  for (const part of path.split('\\')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return drive + '\\' + parts.join('\\');
}

function wildcard(pattern) {
  if (pattern === '*.*') pattern = '*';
  const source = Array.from(pattern, c => {
    if (c === '*') return '.*';
    if (c === '?') return '.';
    return /[.\\+^${}()|\[\]]/.test(c) ? '\\' + c : c;
  }).join('');
  return new RegExp('^' + source + '$', 'i');
}

function browserRange(url, offset, length) {
  const request = new XMLHttpRequest();
  request.open('GET', url, false);
  const inWindow = typeof document !== 'undefined';
  // Window contexts only allow the text response type for synchronous XHR.
  // x-user-defined preserves each original octet in the low eight bits.
  if (inWindow) request.overrideMimeType('text/plain; charset=x-user-defined');
  else request.responseType = 'arraybuffer';
  request.setRequestHeader('Range', 'bytes=' + offset + '-' + (offset + length - 1));
  request.send();
  if (request.status !== 206 && request.status !== 200) {
    throw new Error('Cannot read ' + url + ' (HTTP ' + request.status + ')');
  }
  let data;
  if (inWindow) {
    const text = request.responseText;
    data = new Uint8Array(text.length);
    for (let i=0; i<data.length; i++) data[i]=text.charCodeAt(i);
  } else data = new Uint8Array(request.response);
  return request.status === 206 ? data : data.slice(offset, offset + length);
}

export class GameVFS {
  constructor(index, { baseURL, rangeReader = browserRange, storage = null } = {}) {
    this.locale = index.locale;
    this.index = index;
    this.baseURL = baseURL;
    this.rangeReader = rangeReader;
    this.storage = storage;
    this.cwd = GAME;
    this.driveCwds = new Map([['C:', GAME], ['D:', 'D:\\']]);
    this.files = new Map();
    this.cache = new Map();
    this.cacheBytes = 0;
    this.dirty = new Map();
    this.pending = null;
    this.storageError = null;
    this.directory('C:\\');
    this.directory('D:\\');
    for (const path of index.directories) this.directory(this.resolve(path));
    for (const [path, size, offset] of index.files) {
      const name = this.resolve(path);
      this.directory(parentOf(name));
      this.files.set(lower(name), { name, size, offset, directory: false, readOnly: name.startsWith('D:'), mtime: 946684800 });
    }
  }

  resolve(path) { return dosPath(path, this.cwd, this.driveCwds); }
  stat(path) { return this.files.get(lower(this.resolve(path))) || null; }
  exists(path) { return this.stat(path) !== null; }
  directory(path) {
    const k = lower(path);
    if (this.files.has(k)) return;
    if (path.length > 3) this.directory(parentOf(path));
    this.files.set(k, { name: path, directory: true, readOnly: path.startsWith('D:'), size: 0, mtime: 946684800 });
  }
  chdir(path) {
    const f = this.stat(path);
    if (!f?.directory) return false;
    this.cwd = f.name;
    this.driveCwds.set(this.cwd.slice(0, 2), this.cwd);
    return true;
  }
  list(pattern) {
    if (pattern == null) return Array.from(this.files.values(), f => f.name);
    const path = this.resolve(pattern);
    const dir = lower(parentOf(path));
    const regex = wildcard(path.slice(path.lastIndexOf('\\') + 1));
    return Array.from(this.files.values()).filter(f => f.name.length > 3 &&
      lower(parentOf(f.name)) === dir && regex.test(f.name.slice(f.name.lastIndexOf('\\') + 1))).map(f => f.name);
  }

  readPage(absolute) {
    const page = Math.floor(absolute / PAGE) * PAGE;
    let data = this.cache.get(page);
    if (data) {
      this.cache.delete(page);
      this.cache.set(page, data);
      return data;
    }
    const chunk = Math.floor(page / this.index.chunkBytes);
    const offset = page % this.index.chunkBytes;
    const length = Math.min(PAGE, this.index.packSize - page);
    const url = new URL(this.index.chunks[chunk], this.baseURL).href;
    data = this.rangeReader(url, offset, length);
    if (!(data instanceof Uint8Array) || length !== data.length) throw new Error('Incomplete asset range at ' + url + '#' + offset);
    this.cache.set(page, data);
    this.cacheBytes += data.length;
    while (this.cacheBytes > CACHE_BYTES) {
      const oldest = this.cache.keys().next().value;
      this.cacheBytes -= this.cache.get(oldest).length;
      this.cache.delete(oldest);
    }
    return data;
  }

  readRange(path, position, length) {
    const file = this.stat(path);
    if (!file || file.directory || position < 0 || length < 0) return null;
    const count = Math.max(0, Math.min(file.size-position, length));
    if (count === 0) return new Uint8Array();
    this.onRead?.(file.name, position, count);
    if (file.data) return file.data.subarray(position, position + count);
    if (file.offset < 0) throw new Error('No runtime payload for ' + file.name);
    const out = new Uint8Array(count);
    let at = 0;
    while (at < count) {
      const absolute = file.offset + position + at;
      const data = this.readPage(absolute);
      const begin = absolute % PAGE;
      const n = Math.min(count - at, data.length - begin);
      out.set(data.subarray(begin, begin + n), at);
      at += n;
    }
    return out;
  }
  read(path) { const f = this.stat(path); return f ? this.readRange(path, 0, f.size) : null; }

  persist(key, record) {
    if (!this.storage) return;
    this.dirty.set(key, record);
    this.queueCommit();
  }
  queueCommit() {
    if (!this.pending) {
      // The original save writer truncates and rewrites its slot and preview
      // within a guest turn. Persist their final bytes in one transaction.
      this.storageError = null;
      this.pending = Promise.resolve().then(async () => {
        try {
          while (this.dirty.size) {
            const batch = new Map(this.dirty);
            if (this.storage.putMany) await this.storage.putMany(batch);
            else for (const [key, record] of batch) await this.storage.put(key, record);
            for (const [key, record] of batch) {
              if (this.dirty.get(key) === record) this.dirty.delete(key);
            }
          }
        } catch (error) {
          this.storageError = error || new Error('Save transaction failed');
        } finally {
          this.pending = null;
        }
      });
    }
    return this.pending;
  }
  async flush() {
    while (this.dirty.size) {
      await this.queueCommit();
      if (this.storageError) throw this.storageError;
    }
  }
  async close() {
    await this.flush();
    this.storage?.close?.();
    this.cache.clear();
    this.cacheBytes = 0;
  }
  write(path, bytes) {
    const name = this.resolve(path);
    if (!name.startsWith('C:') || this.stat(name)?.directory || !this.stat(parentOf(name))?.directory) return false;
    const data = bytes.slice();
    const record = { name, data, size: data.length, directory: false, readOnly: false, mtime: Math.floor(Date.now()/1000) };
    this.files.set(lower(name), record);
    this.persist(lower(name), record);
    return true;
  }
  remove(path) {
    const f = this.stat(path);
    if (!f || f.directory || f.readOnly) return false;
    this.files.delete(lower(f.name));
    this.persist(lower(f.name), { deleted: true });
    return true;
  }
  mkdir(path) {
    const p = this.resolve(path);
    if (!p.startsWith('C:') || this.stat(p) || !this.stat(parentOf(p))?.directory) return false;
    this.directory(p);
    this.persist(lower(p), this.stat(p));
    return true;
  }
  rmdir(path) {
    const f = this.stat(path);
    if (!f?.directory || f.name.length <= 3 || f.readOnly || this.list(f.name+'\\*').length) return false;
    this.files.delete(lower(f.name));
    this.persist(lower(f.name), { deleted: true });
    return true;
  }
  iniRows(path) {
    const data = this.read(path);
    const lines = data ? ascii(data).replace(/\0.*$/s,'').split(/\r?\n/) : [];
    let section = '';
    return lines.map(line => {
      const header = /^\s*\[([^\]]+)\]/.exec(line);
      if (header) { section = header[1].trim(); return { line, section, header: true }; }
      const m = /^\s*([^;=][^=]*?)\s*=\s*(.*?)\s*$/.exec(line);
      return m ? { line, section, key: m[1].trim(), value: m[2] } : { line, section };
    });
  }
  iniGet(path, section, key) {
    const rows = this.iniRows(path);
    if (section == null) return rows.filter(r=>r.header).map(r=>r.section);
    const block = rows.filter(r => lower(r.section) === lower(section));
    if (key == null) return block.filter(r=>r.key).map(r=>r.key);
    const r = block.find(r => r.key && lower(r.key) === lower(key));
    if (!r) return null;
    return /^(['"]).*\1$/.test(r.value) ? r.value.slice(1,-1) : r.value;
  }
  iniSet(path, section, key, value) {
    if (section == null) return true;
    const rows = this.iniRows(path);
    const same = r => lower(r.section) === lower(section);
    if (key == null) return this.write(path, bytesOf(rows.filter(r=>!same(r)).map(r=>r.line).join('\r\n')));
    const existing = rows.findIndex(r=>same(r) && r.key && lower(r.key)===lower(key));
    if (existing >= 0) {
      if (value==null) rows.splice(existing,1);
      else rows[existing].line = rows[existing].key + '=' + value;
    } else if (value != null) {
      let at = rows.findLastIndex(same);
      if (at < 0) { rows.push({line:'['+section+']'}); at=rows.length-1; }
      rows.splice(at+1, 0, {line:key+'='+value});
    }
    return this.write(path, bytesOf(rows.map(r=>r.line).join('\r\n')));
  }
}

async function browserStorage(locale) {
  if (!globalThis.indexedDB) return null;
  const db = await new Promise((ok,fail) => {
    const req = indexedDB.open('playmobil_alex/saves/'+locale,1);
    req.onupgradeneeded=()=>req.result.createObjectStore('files');
    req.onsuccess=()=>ok(req.result);
    req.onerror=()=>fail(req.error);
  });
  return {
    load:()=>new Promise((ok,fail)=>{
      const rows=[];
      const tx=db.transaction('files','readonly');
      const req=tx.objectStore('files').openCursor();
      req.onsuccess=()=>{const c=req.result;if(c){ rows.push([c.key,c.value]); c.continue(); }};
      tx.oncomplete=()=>ok(rows);tx.onerror=()=>fail(tx.error);tx.onabort=()=>fail(tx.error);
    }),
    putMany:records=>new Promise((ok,fail)=>{
      const tx=db.transaction('files','readwrite');
      tx.oncomplete=()=>ok();
      tx.onabort=()=>fail(tx.error || new Error('Save transaction was aborted'));
      const store=tx.objectStore('files');
      try {
        for (const [key,value] of records) store.put(value,key);
      } catch (error) {
        tx.abort();
        fail(error);
      }
    }),
    close:()=>db.close()
  };
}

export async function createVFS(locale, options = {}) {
  const baseURL = new URL(options.baseURL || 'assets/', globalThis.location?.href || 'file:///').href;
  const index = options.index || await (async () => {
    const res = await fetch(new URL('editions/'+encodeURIComponent(locale)+'.json',baseURL));
    if (!res.ok) throw new Error('Edition manifest HTTP '+res.status);
    return res.json();
  })();
  if (index.locale !== locale || index.version !== 1) throw new Error('Edition manifest mismatch for '+locale);
  const storage = options.storage === undefined ? await browserStorage(locale) : options.storage;
  const vfs = new GameVFS(index,{...options,baseURL,storage});
  if (storage) for (const [key,value] of await storage.load()) {
    if (value.deleted) vfs.files.delete(key);
    else vfs.files.set(key,value);
  }
  return vfs;
}
