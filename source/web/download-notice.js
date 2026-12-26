import {ATTEMPTS,waitTime} from '../host/downloads.js';

// Tells the player that the server keeps the game waiting, and offers another
// try after the last attempt. The game stands still at that very read.
export class DownloadNotice {
  constructor(parent, texts) {
    this.texts = texts;
    this.box = document.createElement('div');
    this.box.id = 'download';
    this.box.hidden = true;
    this.message = document.createElement('span');
    this.message.setAttribute('role', 'status');
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'primary';
    this.button.onclick = () => {
      const retry = this.retry;
      this.show(null);
      document.querySelector('#stage canvas')?.focus();
      retry?.();
    };
    this.box.append(this.message, this.button);
    parent.append(this.box);
  }
  get visible() { return !this.box.hidden; }
  show(notice, retry) {
    const text = this.texts();
    const ask = notice?.state === 'retry';
    this.retry = ask ? retry : null;
    this.box.hidden = !notice;
    this.button.hidden = !ask;
    this.button.textContent = text.retry;
    if (!notice) return;
    this.message.textContent = ask
      ? text.loadFailed + ' ' + notice.file + (notice.status ? ' (HTTP ' + notice.status + ')' : '')
      : text.waiting + ' ' + notice.seconds + ' s';
    if (ask) this.button.focus();
  }
  /** A / Cross presses the button. Keeps that press away from the game. */
  pad(buttons) {
    const pressed = buttons[0] && !this.held;
    this.held = buttons[0];
    if (pressed && this.retry) { this.owns = true; this.button.click(); }
    if (!buttons[0]) this.owns = false;
    return Boolean(this.owns);
  }
}

/** Repeats a load that the page starts and that reports no HTTP status. */
export class Reload {
  constructor(notice, attempts = ATTEMPTS) { Object.assign(this, {notice, attempts, failures:0}); }
  reset() { this.failures = 0; }
  cancel() {
    if (this.timer !== undefined) this.notice.show(null);
    clearTimeout(this.timer);
    this.timer = undefined;
    this.reset();
  }
  again(file, load, giveUp) {
    if (++this.failures >= this.attempts) {
      this.reset();
      if (giveUp) giveUp();
      else this.notice.show({state:'retry', file}, load);
      return;
    }
    const ms = waitTime(null, this.failures - 1);
    this.notice.show({state:'wait', seconds:ms / 1000});
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.notice.show(null);
      load();
    }, ms);
  }
}

// Answers for a worker that is blocked in a read. See host/downloads.js.
export function createSignals() {
  const make = () => URL.createObjectURL(new Blob(['1']));
  const urls = {stop:make(), retry:Array.from({length:16}, make)};
  return {
    urls,
    retry: index => URL.revokeObjectURL(urls.retry[index]),
    stop: () => URL.revokeObjectURL(urls.stop),
    close: () => [urls.stop, ...urls.retry].forEach(url => URL.revokeObjectURL(url)),
  };
}
