// Portable hold control adapted from RedCat Spookkasteel's CutsceneSkipHold.
// Only the worker decides which original scene/video is eligible and how it ends.
export const SKIP_HOLD_MS = 2000;

export class CutsceneSkipHold {
  constructor() {
    this.token = null; this.enabled = false; this.elapsed = 0; this.last = null;
    this.held = new Set(); this.owned = new Set(); this.blocked = false; this.consumed = false;
  }
  get active() { return this.enabled && this.token !== null; }
  get progress() { return this.elapsed / SKIP_HOLD_MS; }
  setScene(token) {
    token = token ?? null;
    if (Object.is(token, this.token)) return;
    this.cancel(); this.token = token;
  }
  setEnabled(enabled) {
    enabled = !!enabled;
    if (this.enabled && !enabled) this.cancel();
    this.enabled = enabled;
  }
  setHeld(source, down, { claim = this.active, now = null } = {}) {
    const owned = this.owned.has(source);
    if (down) {
      const first = this.held.size === 0;
      this.held.add(source);
      if (claim) this.owned.add(source);
      else { this.blocked = true; this.elapsed = 0; this.last = null; }
      if (first && claim && !this.blocked && !this.consumed) this.last = Number.isFinite(now) ? now : null;
      return claim || owned;
    }
    this.held.delete(source); this.owned.delete(source);
    if (!this.held.size) { this.elapsed = 0; this.last = null; this.blocked = false; this.consumed = false; }
    return owned;
  }
  cancel() {
    this.elapsed = 0; this.last = null;
    // Do not let a held key/button carry through a pause or a new scene token.
    this.blocked = this.held.size > 0;
  }
  tick(now) {
    if (!this.active || !this.held.size || this.blocked || this.consumed || !Number.isFinite(now)) {
      this.last = null; return null;
    }
    const elapsed = this.last === null ? 0 : Math.max(0, now - this.last);
    this.last = now; this.elapsed = Math.min(SKIP_HOLD_MS, this.elapsed + elapsed);
    if (this.elapsed >= SKIP_HOLD_MS) { this.consumed = true; return this.token; }
    return null;
  }
  state() {
    return { token: this.token, active: this.active, progress: this.progress, elapsedMs: this.elapsed,
      blocked: this.blocked, latched: this.consumed, held: [...this.held], owned: [...this.owned] };
  }
}

