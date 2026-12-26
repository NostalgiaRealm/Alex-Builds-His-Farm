// Track physical presses across scene changes so the release of a skip stays
// out of gameplay and a held control cannot skip the following scene.
export class CutsceneSkipInput {
  constructor(onSkip) {
    this.onSkip = onSkip;
    this.held = new Map();
  }

  owns(source) {
    return this.held.get(source) === true;
  }

  update(source, down, token, repeat = false) {
    if (!down) {
      const owned = this.owns(source);
      this.held.delete(source);
      return owned;
    }
    if (this.held.has(source)) return this.owns(source);
    const owned = Boolean(token);
    const activate = owned && !repeat && this.held.size === 0;
    this.held.set(source, owned);
    if (activate) this.onSkip(token);
    return owned;
  }

  click(token) {
    if (token && this.held.size === 0) this.onSkip(token);
  }

  blur() {
    // Key and pointer releases can go to another window. The pad is polled,
    // so its actual release remains observable when the game regains focus.
    for (const source of this.held.keys()) {
      if (source !== 'pad' && source !== 'padR3') this.held.delete(source);
    }
  }
}
