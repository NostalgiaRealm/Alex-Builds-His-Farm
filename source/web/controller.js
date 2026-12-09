import {languages} from './locale.js';

// The game reads directions from the first two joystick axes. A standard
// browser pad reports its D-pad separately as buttons 12 through 15.
export function controllerAxes(raw, buttons, mapping) {
  const axes = Array.from(raw);
  if (mapping !== 'standard') return axes;
  if (buttons[14] || buttons[15]) axes[0] = Number(!!buttons[15]) - Number(!!buttons[14]);
  if (buttons[12] || buttons[13]) axes[1] = Number(!!buttons[13]) - Number(!!buttons[12]);
  return axes;
}

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 ';
const columns = 10;
const pageSize = 40;

// Send edits through the same name field as the touch keyboard. The game
// still validates every character, enforces the width limit and saves the name.
export class ControllerKeyboard {
  constructor(player, typing, setName) {
    this.typing = typing;
    this.setName = setName;
    this.panel = document.createElement('section');
    this.panel.id = 'pad-keyboard';
    this.panel.hidden = true;
    this.panel.innerHTML = '<output></output><div class="pad-keys"></div><div class="pad-legend"></div>';
    this.value = this.panel.querySelector('output');
    this.keys = this.panel.querySelector('.pad-keys');
    this.legend = this.panel.querySelector('.pad-legend');
    player.append(this.panel);
    this.reset();
    // Other input methods continue to work if the user puts the pad down.
    document.addEventListener('keydown', () => this.close());
    document.addEventListener('pointerdown', () => this.close(), true);
  }
  reset() {
    this.close();
    this.last = [];
    this.muted = false;
    this.lastAction = -Infinity;
  }
  close() {
    this.panel.hidden = true;
    this.expanded = false;
    this.direction = 0;
  }
  notebook(name, characters = letters) {
    if (name === null) {
      this.close();
      return;
    }
    const label = languages[document.documentElement.lang].keyboard;
    this.panel.setAttribute('aria-label', label);
    this.value.textContent = this.typing.value || '…';
    this.characters = characters;
    if (!this.expanded && performance.now() - this.lastAction < 1200) {
      this.panel.classList.add('hint');
      this.legend.textContent = 'A / ×   ·   ' + label;
      this.panel.hidden = false;
    }
  }
  draw() {
    const valid = Array.from(new Set(this.characters)).filter(c => c >= ' ');
    const base = (this.lower ? 'abcdefghijklmnopqrstuvwxyz' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') + '0123456789 ';
    const first = Array.from(base).filter(c => valid.includes(c));
    const extra = valid.filter(c => !letters.includes(c));
    this.pages = 1 + Math.ceil(extra.length / pageSize);
    this.current = this.page === 0 ? first : extra.slice((this.page - 1) * pageSize, this.page * pageSize);
    this.index = Math.min(this.index, this.current.length - 1);
    this.keys.replaceChildren(...this.current.map(c => {
      const key = document.createElement('span');
      key.textContent = c === ' ' ? '␣' : c;
      return key;
    }));
    this.keys.children[this.index]?.classList.add('selected');
    this.legend.textContent = 'A/× ✓　X/□ ⌫　LB/L1 ⇧　' +
      (this.pages > 1 ? 'RT/R2 ' + (this.page + 1) + '/' + this.pages + '　' : '') +
      'B/○ ↩　Y/△ OK';
    this.panel.classList.remove('hint');
    this.panel.hidden = false;
  }
  update(axes, buttons, name) {
    const now = performance.now();
    const previous = this.last;
    this.last = buttons.slice();
    const pressed = i => buttons[i] && !previous[i];
    const x = Math.abs(axes[0]) > .5 ? Math.sign(axes[0]) : 0;
    const y = Math.abs(axes[1]) > .5 ? Math.sign(axes[1]) : 0;
    const direction = x || y * columns;
    if (buttons.some((down, i) => down && !previous[i])) this.lastAction = now;
    if (this.muted && !buttons.some(Boolean) && !direction) this.muted = false;
    if (!this.expanded && !this.muted && name !== null &&
        (pressed(0) || pressed(2) || (!this.typing.value && (pressed(3) || pressed(5))))) {
      this.typing.blur();
      this.index = this.page = 0;
      this.lower = false;
      this.expanded = true;
      this.draw();
    } else if (this.expanded) {
      if (pressed(1)) {
        this.close();
      } else if (pressed(3) || pressed(5)) {
        if (this.typing.value.trim()) {
          this.setName(true);
          this.close();
        }
      } else if (pressed(4) || pressed(7)) {
        if (pressed(4)) {
          this.lower = !this.lower;
          this.page = 0;
        } else {
          this.page = (this.page + 1) % this.pages;
          this.index = 0;
        }
        this.draw();
      } else if (pressed(0) || pressed(2)) {
        const value = this.typing.value;
        const next = pressed(2) ? value.slice(0, -1) : value + (this.current[this.index] || '');
        this.typing.value = next.trimStart();
        this.value.textContent = this.typing.value || '…';
        this.setName();
      } else if (direction && (direction !== this.direction || now >= this.repeatAt)) {
        this.repeatAt = now + (direction === this.direction ? 115 : 370);
        const length = this.current.length;
        this.keys.children[this.index]?.classList.remove('selected');
        if (x) this.index = (this.index + x + length) % length;
        else {
          const rows = Math.ceil(length / columns);
          const row = (Math.floor(this.index / columns) + y + rows) % rows;
          this.index = Math.min(row * columns + this.index % columns, length - 1);
        }
        this.keys.children[this.index]?.classList.add('selected');
      }
    }
    this.direction = direction;
    // Keep a held submit, cancel or direction out of the next native menu.
    if (this.expanded) this.muted = true;
    if (this.muted) {
      axes.fill(0);
      buttons.fill(false);
    }
  }
}
