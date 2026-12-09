export const TouchAction = Object.freeze({stick:1, use:2, select:4, escape:8, book:16, shift:32, keyboard:64, take:128});
const {stick, use, select, escape, book, shift, take} = TouchAction;

// Fix.sna's EntryAction records move between editions (for example the
// Dutch inventory entry is 28 bytes earlier). Their original names agree.
const bindings = new Map([
  ['Button_Escape', escape], ['Button_Prendre', use], ['Button_Paf', select],
  // The cow gate checks Button_Take (Ctrl), separate from Prendre (Enter).
  ['Button_Take', take],
  ['Button_Left', stick], ['Button_Right', stick], ['Button_Up', stick], ['Button_Down', stick],
  ['Button_Walk', stick], ['Button_Run', stick | shift], ['KeyboardMoveOrder', stick],
  ['Button_SpeedUp', shift], ['TestInventoryMode', book],
  ['CST_SelectionButton', select], ['CST_ValidationButton', use],
]);
// IMaison_Ext's resume cursor after each call to the input verification actor.
const tutorial = new Map([[0x13f28, select], [0x143b8, use], [0x1561c, select],
  [0x15a74, select], [0x15f1c, use], [0x17b38, stick]]);
const readers = new WeakMap();
const blocks = 0x7f8560;

// A query such as "Space AND a target is selected" is still evaluated while
// the target is absent. Read the simple trailing guards shared by the retail
// world, horse and notebook scripts, including their packed (unaligned) DSGs.
function guardAllows(m, actor, node) {
  const word = p => m.u32[p >>> 2];
  const is = (p, type, value) => m.u8[p + 7] === type && word(p) === value;
  let sibling = node + 8;
  let parent = node - 16;
  while (is(parent, 1, 0) && m.u8[sibling + 6] === m.u8[parent + 6] + 1) {
    const validObject = is(sibling, 1, 0x40);
    if (!validObject && !is(sibling, 1, 3)) break;
    let operand = sibling + 8, owner = word(actor + 4);
    if (is(operand, 2, 12)) {
      operand += 8;
      if (is(operand, 0, 5)) owner = word(word(0x71c328) + 4);
      else if (m.u8[operand + 7] === 0x18) owner = word(operand);
      else break;
      operand += 8;
    }
    if (m.u8[operand + 7] !== 11 || !owner) break;
    const mind = word(word(owner + 16));
    const table = word(word(mind) + 8), values = word(word(mind + 12) + 8);
    const index = word(operand);
    if (!values || index >= m.u8[table + 12]) break;
    const def = word(table + 4) + index * 16, slot = values + word(def);
    if (!Number.isSafeInteger(slot) || slot + 4 > m.u8.length) break;
    const type = word(def + 4);
    if (validObject) {
      if (!m.view.getUint32(slot, true)) return false;
      sibling = operand + 8;
    } else {
      if (m.u8[operand + 15] !== 12 || ![0, 5, 6].includes(type)) break;
      const value = type === 0 ? m.u8[slot] : m.view.getUint32(slot, true);
      if (value !== word(operand + 8)) return false;
      sibling = operand + 16;
    }
    parent -= 8;
  }
  return true;
}

function watchButtons(m) {
  const word = p => m.u32[p >>> 2];
  const reader = {level:0, actor:0, bindings:new Map(), seen:new Map()};
  // Pressed, just pressed, released and just released. In the horse race,
  // braking and stopping can keep testing releases after steering stops.
  for (const slot of [0x5cec2c, 0x5cec64, 0x5cec9c, 0x5cecd4]) {
    const original = word(slot);
    const hook = m.makeThunk('Observe touch actions', 0, esp => {
      const actor = word(esp + 4), node = word(esp + 8), button = word(node);
      if (button && m.u8[0x71c340] === 9 && m.u8[node + 7] === 14 && m.u8[button + 24]) {
        if (!reader.bindings.has(button)) {
          reader.bindings.set(button, bindings.get(m.cstr(word(button + 8))) || 0);
        }
        const action = reader.bindings.get(button);
        // StdCam reads arrows even during locked scenes. Alex is the only
        // fixed actor whose button queries describe player actions.
        const alex = actor === reader.actor;
        const local = node >= reader.level && node < reader.levelEnd;
        if (action && (alex || local) && (action === stick || action === shift || guardAllows(m, actor, node))) {
          const tick = word(0x846a54);
          reader.seen.set(action, tick);
          if (alex && (action & stick)) reader.playerTick = tick;
        }
      }
      return m.withNativeContext(() => m.call(original, [actor, node, word(esp + 12)]));
    });
    m.u32[slot >>> 2] = hook;
  }
  readers.set(m, reader);
  return reader;
}

export function levelTouchActions(m, frame) {
  if (frame.scene === 'env_intro' || frame.scene === 'conclusion') return 0;
  const word = p => m.u32[p >>> 2];
  const ai = word(blocks + 17 * 4);
  if (!ai) return 0;
  const fixed = word(ai), level = word(ai + 16);
  if (!fixed || !level) return 0;
  const reader = readers.get(m) || watchButtons(m);
  if (reader.level !== level || reader.scene !== frame.scene) {
    reader.bindings.clear();
    reader.seen.clear();
    reader.playerTick = undefined;
    reader.scene = frame.scene;
  }
  reader.level = level;
  reader.levelEnd = word(ai + 24);
  reader.actor = word(0x71c328);
  const tick = word(0x846a54);
  let observed = 0;
  for (const [action, last] of reader.seen) {
    if ((tick - last >>> 0) <= 1) observed |= action;
  }
  if (frame.scene.toLowerCase() === 'envir_maison_lac' && m.u8[level + 0x17da0 + 0x21]) {
    const expected = tutorial.get(word(level + 0x17da0 + 4) - level);
    if (expected) return expected;
  }
  const rule = word(fixed + 0x99d4 + 8) - fixed;
  if (rule === 0x16b4) return 0; // Opening or closing the farm book.
  // The horse race deactivates Alex but keeps his riding rule. Only show
  // Run for a live movement script, including while standing still.
  // When a turn ends, Alex briefly stops polling his movement buttons while
  // the level still accepts the stick. Keep Run through that handoff so the
  // touch layer does not cancel the player's other thumb.
  const movementGrace = rule === 0x1780 && (observed & stick) ? 10 : 1;
  const canMove = (rule === 0x1678 || rule === 0x1780) && reader.playerTick !== undefined &&
    (tick - reader.playerTick >>> 0) <= movementGrace;
  // Motor input (0x403c30) opens the pause menu on MenuPrevious. A
  // minigame can independently consume its own Button_Escape above.
  const canPause = !m.u8[0x5e3280] && Boolean(word(0x5b65d4)) !== Boolean(word(0x5e13d0));
  return observed | (canMove ? stick | shift : 0) | (canPause ? escape : 0);
}
