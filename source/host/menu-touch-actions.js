import {TouchAction as A, levelTouchActions} from './touch-actions.js';

// These are the retail motor states dispatched by GAM's input loop at 0x403c30.
// A transition has no controls until the receiving menu starts reading input.
export function touchActionsForFrame(m, frame) {
  const word = address => m.u32[address >>> 2];
  const navigate = A.stick | A.use;
  switch (frame.state) {
    case 9:
      if (frame.scene !== 'bkgd') return levelTouchActions(m, frame);
      if (!m.u8[0x5e3280] || !word(0x5e2280)) return 0;
      // The title menu's Previous action dismisses its confirmation overlay.
      return navigate | (word(0x5e3214) || word(0x5e32c0) ? A.escape : 0);
    case 0x14:
      if (!frame.editing) return navigate | A.escape;
      // When the notebook already contains a profile, Up/Down can also switch
      // directly out of the editor and select another slot.
      return A.keyboard | A.use | A.escape | (word(0x5e1cd8) ? A.stick : 0);
    case 0x29: {
      // Selecting a destination runs an inner Yes/No menu with its own inputs.
      if (m.u8[0x5e17f0]) return navigate;
      // InventoryExit closes the book. Its current page supplies the adjacent
      // pages and the destination string tested by InventorySelect (0x40e590).
      const page = word(0x5e1854);
      if (!page || word(0x5e17a8) || m.i32[0x5e17a0 >>> 2] !== -1 || word(0x5e1830)) return 0;
      // The book's page scripts can independently disable any of those inputs.
      const enabled = slot => word(slot) && m.u8[word(slot) + 24];
      const canTurn = (enabled(0x71c2b8) && word(page + 0xe4)) ||
        (enabled(0x71c2bc) && word(page + 0xe0));
      const canSelect = enabled(0x71c2ac) && m.u8[page + 0x94];
      return (enabled(0x71c2a8) ? A.book : 0) | (canTurn ? A.stick : 0) | (canSelect ? A.select : 0);
    }
    case 0xb:
    case 0x23:
      return navigate | A.escape;
    case 0x10:
    case 0x11:
      return word(0x5e4074) && !m.u8[0x5e3278] ? navigate : navigate | A.escape;
    case 0x26:
      return m.u8[0x5e3280] ? navigate : navigate | A.escape;
    case 0x1a:
    case 0x2c:
      return A.stick | A.escape;
    default:
      return 0;
  }
}
