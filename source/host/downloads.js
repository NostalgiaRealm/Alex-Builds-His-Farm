// Downloads that survive a web host with a request limit. The host answers
// 429 or 503 for a while. Every download of this session then waits together
// and asks again, instead of ending the game. Adapted from Grote Groene
// Muizen - Kolder Keuken (964d8338, source/web/fetch-gate.js).
//
// A 206 with the right Content-Range but too few bytes is a refusal too.
// Chromium can join a cached piece of a file with a network piece. When the
// host refuses the second piece, the joined answer simply ends early.
//
// Waits follow Retry-After (seconds or a date), else 1, 2, 4, 8, 16 and 30
// seconds, never more than 30. After ATTEMPTS refusals in a row the player is
// asked. The native call stays on the stack, so the game goes on where it was.
//
// The guest reads files synchronously and blocks this thread, so no message
// can arrive. Shared memory needs isolation headers this game does not ask
// for. The page therefore hands over blob: addresses and revokes one to
// answer. Reading a revoked address fails, without any network request.
const BUSY = new Set([429, 503]);
export const ATTEMPTS = 7;
const MAX_WAIT = 30000;
const POLL = 250;

export class Refused extends Error {
  constructor(url, status, detail = '', retryAfter = null) {
    super('Cannot read ' + url + ' (HTTP ' + status + ')' + (detail && ': ' + detail));
    this.file = String(url).split('?')[0].split('/').pop();
    this.status = status;
    this.retryAfter = retryAfter;
  }
}
/** The player left while the game was waiting. */
export class DownloadStopped extends Error {}

/**
 * The address for asking again after a short answer: a synchronous request cannot pass the cache in every browser
 * (WebKit and Firefox may hand back the short body they kept), another address does. Servers ignore the addition.
 */
export const askAgain = url => url + (url.includes('?') ? '&' : '?') + 'retry=' + Date.now().toString(36);

export function refuseBusy(url, status, retryAfter) {
  if (BUSY.has(status)) throw new Refused(url, status, '', retryAfter);
}
/** Returns data, unless a partial answer ended early. */
export function fullRange(url, status, data, length) {
  if (status === 206 && data.length < length)
    throw new Refused(url, status, 'Incomplete asset range, ' + data.length + ' of ' + length + ' bytes');
  return data;
}
export function waitTime(retryAfter, attempt, now = Date.now()) {
  const hint = retryAfter?.trim() || '';
  const asked = /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - now;
  return Math.min(MAX_WAIT, Math.max(1000 * 2 ** Math.min(attempt, 5), asked || 0));
}

const now = () => performance.now();
const inPage = () => typeof document !== 'undefined';
let cell;
function blockThread(ms) {
  try {
    cell ??= new Int32Array(new WebAssembly.Memory({initial:1, maximum:1, shared:true}).buffer);
    Atomics.wait(cell, 0, 0, ms);
  } catch {
    // A page may not block on Atomics.wait. Only browsers without worker
    // WebGL 2 run the game there.
    for (const end = now() + ms; now() < end;);
  }
}

let notify = () => {}, block = blockThread, signals = null;
let texts = {waiting:'Waiting for the server…', loadFailed:'Loading failed.', retry:'Try again'};
let resumeAt = 0, rounds = 0, last = null, waiting = false;
let asked = 0, answer = null, blockedMs = 0;

export function configureDownloads(options) {
  if (options.notify) notify = options.notify;
  if (options.block) block = options.block;
  if (options.texts) texts = options.texts;
  if (options.signals) signals ??= {...options.signals, next:0};
}
/** Time spent blocked here. The guest clock leaves it out. */
export const blockedTime = () => blockedMs;

function revoked(url) {
  const request = new XMLHttpRequest();
  try {
    request.open('GET', url, false);
    request.send();
    return request.status !== 200;
  } catch { return true; }
}
function tell(state) { waiting = true; notify(state); }
function good(sentAt) {
  if (sentAt < resumeAt) return; // Sent before the pause; says nothing about it.
  rounds = 0;
  if (answer) answerDownload(answer.id); // The host is back.
  if (waiting) { waiting = false; notify(null); }
}
// Several requests can be under way when the host starts refusing. Together
// they are one refusal.
function refused(error, sentAt) {
  last = error;
  if (sentAt >= resumeAt) resumeAt = now() + waitTime(error.retryAfter, rounds++);
  return rounds >= ATTEMPTS;
}
const waitNotice = ms => ({state:'wait', seconds:Math.ceil(ms/1000), file:last?.file, status:last?.status});
const askNotice = () => ({state:'retry', id:++asked, file:last.file, status:last.status});
function restart() { rounds = 0; resumeAt = 0; }

function pause() {
  const left = resumeAt - now();
  if (left <= 0) return;
  // A blocked page paints nothing. Only a dialog of the browser shows there,
  // so spare the player one for a short wait.
  if (!inPage()) tell(waitNotice(left));
  else if (left > 3000) globalThis.alert?.(texts.waiting + ' ' + Math.ceil(left/1000) + ' s');
  for (let ms = left; ms > 0; ms = resumeAt - now()) {
    block(Math.min(ms, POLL));
    if (signals && revoked(signals.stop)) throw new DownloadStopped('Download stopped');
  }
}
function askPlayer(error) {
  if (inPage()) {
    if (!globalThis.confirm?.(texts.loadFailed + ' ' + error.file + ' (HTTP ' + error.status + ')\n' + texts.retry + '?')) throw error;
    return restart();
  }
  if (!signals) throw error;
  const url = signals.retry[signals.next];
  // Every answer uses up an address. Without one left, keep trying slowly.
  if (!url) { rounds = ATTEMPTS - 1; return; }
  tell({...askNotice(), signal:signals.next});
  while (!revoked(url)) {
    block(POLL);
    if (revoked(signals.stop)) throw new DownloadStopped('Download stopped');
  }
  signals.next++;
  restart();
}

/** Repeats a synchronous request until the host serves it. */
export function retrySync(attempt) {
  const started = now();
  let stalled = false;
  try {
    for (;;) {
      if (resumeAt > now()) { stalled = true; pause(); }
      const sentAt = now();
      try {
        const value = attempt();
        good(sentAt);
        return value;
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        stalled = true;
        if (refused(error, sentAt)) askPlayer(error);
      }
    }
  } finally { if (stalled) blockedMs += now() - started; }
}

/** Continues an asynchronous download that asked the player. */
export function answerDownload(id) {
  if (answer?.id !== id) return;
  restart();
  answer.done();
  answer = null;
}
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    signal?.addEventListener('abort', stop, {once:true});
  });
}
/**
 * The same for a request that does not block. ask: false fails after the last
 * attempt, for a caller that starts over. quiet: work ahead that the player is
 * not waiting for. It says nothing, and the read that needs the data asks.
 */
export async function retryAsync(attempt, {signal, quiet = false, ask = !quiet} = {}) {
  for (;;) {
    signal?.throwIfAborted();
    if (answer && ask) await answer.wait;
    const left = resumeAt - now();
    if (left > 0) {
      if (!quiet) tell(waitNotice(left));
      await delay(left, signal);
      continue;
    }
    const sentAt = now();
    try {
      const value = await attempt();
      good(sentAt);
      return value;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      if (!refused(error, sentAt)) continue;
      if (!ask) throw error;
      let question = answer;
      if (!question) {
        const notice = askNotice();
        question = answer = {id:notice.id};
        question.wait = new Promise(resolve => {question.done = resolve;});
        tell(notice);
      }
      await question.wait;
    }
  }
}

// Not response.json(). WebKit reports broken JSON with another kind of error.
const readJSON = async response => JSON.parse(await response.text());

/**
 * Fetches a whole file and hands the response to read. A body that ends early
 * breaks off, does not parse or does not compile. It waits like a refusal and
 * is asked again past the browser's cache, which may have kept it. Without
 * read the file is JSON.
 */
export function fetchFile(url, read = readJSON, options) {
  let again = false;
  return retryAsync(async () => {
    let response;
    try { response = await fetch(url, again ? {cache:'reload'} : {}); }
    catch (error) { throw new Refused(url, 0, error.message); }
    refuseBusy(url, response.status, response.headers.get('Retry-After'));
    if (!response.ok) throw new Error('Cannot read ' + url + ' (HTTP ' + response.status + ')');
    try { return await read(response); }
    catch (error) {
      if (!(error instanceof TypeError || error instanceof SyntaxError || error instanceof WebAssembly.CompileError)) throw error;
      again = true;
      throw new Refused(url, response.status, 'Incomplete download');
    }
  }, options);
}
