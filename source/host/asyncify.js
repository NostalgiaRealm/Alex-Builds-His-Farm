// Binaryen's Asyncify pass saves Wasm locals and return points into guest
// linear memory. Win32 registers and the guest thread stack belong to the
// existing scheduler. Each outstanding native entry has a separate save area.
export function makeAsyncify(machine, hostWait) {
  const wasm = machine.exports;
  const { CODE_MAP, MAP_LO, IMAGE_END, HEAP_BASE } = machine.layout;
  const frameBytes = 256 * 1024;
  let next = Math.ceil((CODE_MAP + 2 * (IMAGE_END - MAP_LO)) / 16) * 16;
  const free = [];
  let active = null;

  function allocFrame() {
    const reused = free.pop();
    if (reused !== undefined) return reused;
    const frame = next;
    if (frame + frameBytes > HEAP_BASE) throw new RangeError('Asyncify thread stack area is full');
    next += frameBytes;
    return frame;
  }

  function wait(...args) {
    if (wasm.asyncify_get_state() === 2) {
      wasm.asyncify_stop_rewind();
      const { result, error, rejected } = active;
      if (rejected) throw error;
      return result;
    }
    const value = hostWait(...args);
    if (!value || typeof value.then !== 'function') return value;
    if (!active) throw new Error('A synchronous native callback attempted to suspend');
    active.pending = value;
    wasm.asyncify_start_unwind(active.frame);
    return 0;
  }

  async function call(...args) {
    const frame = allocFrame();
    const context = { frame, pending: null, result: 0, rejected: false };
    const words = machine.u32;
    words[frame >>> 2] = frame + 8;
    words[(frame + 4) >>> 2] = frame + frameBytes;
    try {
      for (;;) {
        if (active) throw new Error('Concurrent native execution on the same thread');
        active = context;
        let result;
        try {
          result = wasm.__call(...args);
        } finally {
          active = null;
        }
        if (wasm.asyncify_get_state() !== 1) return result;
        wasm.asyncify_stop_unwind();
        if (words[frame >>> 2] > frame + frameBytes) throw new RangeError('Native continuation exceeds Asyncify stack');
        try {
          context.result = await context.pending;
          context.rejected = false;
        } catch (error) {
          context.error = error;
          context.rejected = true;
        }
        context.pending = null;
        wasm.asyncify_start_rewind(frame);
      }
    } finally {
      free.push(frame);
    }
  }

  return { wait, call };
}
