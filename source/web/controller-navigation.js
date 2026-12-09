// Browser controls live outside DirectInput. Consume the activating press until
// release, including a stick that is still tilted when a dialog closes.
export class ControllerNavigation {
  constructor() {
    this.reset();
    for (const event of ['pointerdown', 'keydown'])
      document.addEventListener(event, () => this.reset(), true);
  }
  reset() {
    this.highlight(null);
    this.toolbar = false;
    this.previous = [];
    this.direction = 0;
    this.waitForRelease = false;
  }
  highlight(el) {
    this.item?.classList.remove('pad-focus');
    this.item = el;
    if (el) {
      el.classList.add('pad-focus');
      el.focus({preventScroll:true});
      el.scrollIntoView({block:'nearest'});
    }
  }
  update(axes, buttons) {
    const byId = id => document.getElementById(id);
    const previous = this.previous;
    this.previous = buttons.slice();
    const pressed = i => buttons[i] && !previous[i];
    const x = Math.abs(axes[0]) > .55 ? Math.sign(axes[0]) : 0;
    const y = Math.abs(axes[1]) > .55 ? Math.sign(axes[1]) : 0;
    const dir = x || 2*y, now = performance.now();
    const step = dir && (dir !== this.direction || now >= this.repeatAt);
    if (step) this.repeatAt = now + (dir === this.direction ? 165 : 400);
    this.direction = dir;
    if (this.waitForRelease) {
      if (dir || buttons.some(Boolean)) return true;
      this.waitForRelease = false;
    }
    const choose = pressed(0) || pressed(3) || pressed(5) || pressed(9);
    const back = pressed(1) || pressed(8);
    const move = (items, delta, start = 0) => {
      const current = items.indexOf(this.item);
      this.highlight(items[current < 0 ? start : (current + delta + items.length) % items.length]);
    };
    if (!byId('chooser').hidden) {
      this.toolbar = false;
      if (step) {
        const options = [...document.querySelectorAll('#options input')];
        const i = options.findIndex(item => item.checked);
        const j = x ? i ^ 1 : (i + 2*y + options.length) % options.length;
        options[j].click();
        this.highlight(options[j]);
      }
      if (choose) {
        this.highlight(null);
        this.waitForRelease = true;
        byId('play').click();
      }
      return true;
    }
    if (byId('panel').open) {
      this.toolbar = false;
      const fields = [...document.querySelectorAll('#panel select:enabled,#panel button:enabled')];
      if (!fields.includes(this.item)) this.highlight(fields[0]);
      const el = this.item;
      if (back) byId('cancel').click();
      else if (step && y && !x) move(fields,y);
      else if (el.tagName === 'SELECT') {
        if (choose) move(fields,1);
        else if (step && x) {
          const values = [...el.options].filter(option => !option.disabled);
          const index = values.findIndex(option => option.selected);
          el.value = values[(index + x + values.length) % values.length].value;
        }
      } else if (choose) el.click();
      else if (step && x) this.highlight(el.id === 'cancel' ? byId('apply') : byId('cancel'));
      if (!byId('panel').open) {
        this.highlight(null);
        this.waitForRelease = true;
      }
      return true;
    }
    if (!this.toolbar && pressed(8)) {
      this.toolbar = true;
      this.highlight(byId('settings'));
    } else if (this.toolbar) {
      if (back || choose) {
        const el = this.item;
        this.highlight(null);
        this.toolbar = false;
        this.waitForRelease = true;
        if (choose && !back) el.click();
        else byId('stage').querySelector('canvas')?.focus();
      } else if (step) move([...document.querySelectorAll('#toolbar button:enabled:not([hidden])')],x || y);
    } else return false;
    return true;
  }
}
