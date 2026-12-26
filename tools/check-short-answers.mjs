#!/usr/bin/env node
// Downloads that end early. A local server cuts the first or the first three answers in half: 'end' closes them
// normally with the right Content-Range, as Chromium does when it joins a cached piece with a refused one, and lets the
// browser keep them; 'drop' breaks the connection. The port's own download functions must wait, ask again and return
// the right bytes, without asking the player.
//   node tools/check-short-answers.mjs [chromium|firefox|webkit]      PLAYWRIGHT_DIR: a node_modules with Playwright
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = [process.env.PLAYWRIGHT_DIR, ROOT + '/../A2 Racer 4/node_modules', ROOT + '/../../A2 Racer 4/node_modules', ROOT + '/node_modules'].find((d) => d && fs.existsSync(d + '/playwright'));
const pw = createRequire((from || ROOT) + '/x.js')('playwright');
const data = crypto.createHash('shake256', { outputLength: 262144 }).update('cut').digest(), gz = zlib.gzipSync(data), sha = crypto.createHash('sha256').update(data).digest('hex');
/** Runs in a worker of the page: one download with the port's own code. */
function worker() {
  self.document ??= { baseURI: location.origin + '/' };
  const q = new URL(location.href).searchParams, name = q.get('test'), size = 262144, A = 1000, N = 100000;
  const file = q.get('file') || 'data.bin';
  const dataUrl = (f = file) => `${location.origin}/cut/${q.get('id')}/${q.get('k')}/${q.get('mode')}/${f}`;
  const manual = () => { postMessage({ manual: true }); };
  const p = (s) => '/r/' + s.split('/').map(encodeURIComponent).join('/');
  const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const D = { AL: 'source/host/vfs.js' };
  const inner = async (k, names) => import(p(D[k]) + '?export=' + names);
  const W = [0, size], R = [A, A + N];
  const T = {
    'Alex on the Farm|sync range': [R, async () => (await inner('AL', 'browserRange')).browserRange(dataUrl(), A, N, size)],
  };
  if (name === 'list') postMessage({ list: Object.keys(T) });
  else (async () => {
    const [[from, to], fn] = T[name], t0 = performance.now();
    try {
      const b = await fn(), whole = new Uint8Array(await (await fetch('/plain')).arrayBuffer()).subarray(from, to);
      const good = b.length === whole.length && b.every((x, i) => x === whole[i]);
      postMessage({ result: good ? 'right bytes' : (b.length === whole.length ? `WRONG BYTES, no error (${b.reduce((c, x, i) => c + (x !== whole[i]), 0)} of ${whole.length})` : `ACCEPTED ${b.length} of ${whole.length} bytes`), ms: Math.round(performance.now() - t0) });
    } catch (e) { postMessage({ result: 'ERROR ' + String(e && e.message || e).slice(0, 110), ms: Math.round(performance.now() - t0) }); }
  })();
}
const WORKER = `(${worker})()`;
const counts = new Map(), js = { 'Content-Type': 'text/javascript' };
const srv = http.createServer((q, s) => {
  s.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); s.setHeader('Cross-Origin-Embedder-Policy', 'require-corp'); s.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  const u = new URL(q.url, 'http://x'), P = decodeURIComponent(u.pathname);
  if (P === '/') { s.setHeader('Content-Type', 'text/html'); return s.end('<!doctype html><title>t</title>'); }
  if (P === '/w.js') { s.writeHead(200, js); return s.end(WORKER); }
  if (P === '/plain') return s.end(data);
  const local = (f) => { const r = path.resolve(ROOT, f); if (!r.startsWith(ROOT + '/') || !fs.existsSync(r)) { s.writeHead(404); s.end(); return null; } return fs.readFileSync(r, 'utf8'); };
  if (P.startsWith('/r/')) { const t = local(P.slice(3)); if (t === null) return; s.writeHead(200, js); const e = u.searchParams.get('export'); return s.end(t + (e ? `\nexport { ${e} };\n` : '')); }
  if (P.startsWith('/fn/')) { const t = local(u.searchParams.get('f')); if (t === null) return; const a = t.indexOf(`function ${P.slice(4)}(`); return s.end(t.slice(a, t.indexOf('\n}\n', a) + 3)); }
  const m = /^\/cut\/([^/]+)\/(\d+)\/(end|drop)\/(.+)$/.exec(P); if (!m) { s.writeHead(404); return s.end(); }
  const body = m[4].endsWith('.gz') ? gz : data, n = (counts.get(m[1]) || 0) + 1; counts.set(m[1], n);
  const r = /^bytes=(\d+)-(\d+)$/.exec(q.headers.range || ''), a = r ? +r[1] : 0, b = r ? Math.min(+r[2], body.length - 1) + 1 : body.length, part = body.subarray(a, b), h = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', 'Accept-Ranges': 'bytes', ETag: `"${sha}"` };
  // as a real host: a browser that kept a short body and only asks whether it changed is told it did not
  if (q.headers['if-none-match'] === h.ETag) { s.writeHead(304, h); return s.end(); }
  if (r) h['Content-Range'] = `bytes ${a}-${b - 1}/${body.length}`;
  if (n > +m[2]) { s.writeHead(r ? 206 : 200, { ...h, 'Content-Length': part.length }); return s.end(part); }
  const half = part.subarray(0, part.length >> 1);
  if (m[3] === 'end') { s.writeHead(r ? 206 : 200, h); return s.end(half); }
  s.writeHead(r ? 206 : 200, { ...h, 'Content-Length': part.length }); s.write(half, () => setTimeout(() => s.socket.destroy(), 60));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
const br = await pw[process.argv[2] || 'chromium'].launch(), ctx = await br.newContext(), run = async (query, limit = 40000) => {
  const pg = await ctx.newPage(); await pg.goto(base + '/');
  const out = await pg.evaluate(([src, limit]) => new Promise((ok) => { const t0 = performance.now(); const w = new Worker(src, { type: 'module' }); const end = (x) => { w.terminate(); ok(x); }; setTimeout(() => end({ result: 'no answer in time', ms: limit }), limit); w.onerror = (e) => end({ result: 'WORKER ' + e.message }); w.onmessage = (e) => end(e.data.manual ? { result: 'ASKS PLAYER', ms: Math.round(performance.now() - t0) } : e.data); }), ['/w.js?' + new URLSearchParams(query), limit]);
  await pg.close(); return out; };
const { list } = await run({ test: 'list' }); let id = 0; const cases = [];
for (const t of list) for (const [k, mode] of [[0, 'end'], [1, 'end'], [3, 'end'], [1, 'drop'], [3, 'drop']]) cases.push({ t, k, mode, id: 'c' + id++ });
const lanes = 24, queue = [...cases]; await Promise.all(Array.from({ length: lanes }, async () => { for (let c; (c = queue.shift());) { c.out = await run({ test: c.t, id: c.id, k: c.k, mode: c.mode, sha }); c.n = counts.get(c.id) || 0; } }));
for (const t of list) { console.log('\n' + t); for (const c of cases.filter((x) => x.t === t)) console.log(`   ${c.k ? c.k + 'x ' + c.mode : 'control'}`.padEnd(13), `${c.out.result}  [${c.out.ms} ms, ${c.n} requests]`); }
const bad = cases.filter((c) => c.out.result !== 'right bytes').length; console.log(bad ? `\nFAIL: ${bad} of ${cases.length}` : `\nok: ${cases.length} downloads`); process.exitCode = bad ? 1 : 0; await br.close(); srv.close(); srv.closeAllConnections?.();
