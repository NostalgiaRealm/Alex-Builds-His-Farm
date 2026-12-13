// COM boundaries recovered from the regular Alex D3D executable.
// See original-game-decompiled/reference/directx.md for callers and formats.
import { D3DRenderer } from "../render/d3d.js";

const OK = 0,
  NO_INTERFACE = 0x80004002,
  INVALID = 0x80070057,
  NOT_FOUND = 0x887600ff;
const id = {
  dd: 0x6c14db80,
  dd4: 0x9c59509a,
  surface: 0x6c14db81,
  surface4: 0x0b2b8630,
  d3d: 0x3bba0080,
  d3d3: 0xbb223240,
  device2: 0x93281501,
  device3: 0xb0ab3b60,
  texture2: 0x93281502,
  diDevice2: 0x5944e682,
};
const rgb565 = [0x40, 16, 0xf800, 0x07e0, 0x001f, 0],
  rgb555 = [0x40, 16, 0x7c00, 0x03e0, 0x001f, 0];
const rgb32 = [0x40, 32, 0xff0000, 0xff00, 0xff, 0];
const textureFormats = [
  rgb565,
  rgb555,
  [0x41, 16, 0x7c00, 0x03e0, 0x001f, 0x8000],
  [0x41, 16, 0x0f00, 0x00f0, 0x000f, 0xf000],
  rgb32,
  [0x41, 32, 0xff0000, 0xff00, 0xff, 0xff000000],
];
const depthFormats = [
  [0x400, 16, 0, 0xffff, 0, 0],
  [0x400, 24, 0, 0xffffff, 0, 0],
  [0x400, 32, 0, 0xffffffff, 0, 0],
];
const noop = () => OK;

export function installDirectX(m, h) {
  const { u8, u32, i32, f32 } = m,
    heap = h.heap;
  const renderer = (h.graphics = new D3DRenderer(h.canvas, h));
  const local = (n) => m.lowAlloc(n),
    read = (p) => u32[p >>> 2],
    put = (p, n) => {
      if (p) u32[p >>> 2] = n;
      return OK;
    };
  const getObject = (p) => m.objects.get(p),
    freeLists = new Map();
  function object(iface, fields = {}) {
    const self = Object.assign(fields, { iface });
    const free = freeLists.get(iface);
    if (free?.length) {
      self.addr = free.pop();
      self.refs = 1;
      m.objects.set(self.addr, self);
    } else m.newObject(iface, self);
    return self;
  }
  function release(self) {
    if (!self || !self.refs) return 0;
    if (--self.refs || self.permanent) return self.refs;
    self.dispose?.();
    m.objects.delete(self.addr);
    if (!freeLists.has(self.iface)) freeLists.set(self.iface, []);
    freeLists.get(self.iface).push(self.addr);
    return 0;
  }
  const ref = (self) => ++self.refs;
  const out = (self, p) => {
    if (!self || !p) return INVALID;
    return put(p, self.addr);
  };
  const retained = (self, p) => {
    if (!self) return NOT_FOUND;
    ref(self);
    return out(self, p);
  };
  function query(self, riid, p) {
    const k = read(riid);
    const target = k === 0 ? self : self.query?.(k);
    if (self.uploadSlot && p === self.uploadSlot + 8 &&
        read(m.esp) === 0x495017 && target === self.texture && target)
      uploads.add(self);
    if (target) return retained(target, p);
    put(p, 0);
    return NO_INTERFACE;
  }
  function define(name, count, methods) {
    const table = Array(count).fill(null);
    const base = {
      0: ["QueryInterface", 2, query],
      1: ["AddRef", 0, ref],
      2: ["Release", 0, release],
    };
    for (const [slot, method] of Object.entries({ ...base, ...methods }))
      table[slot] = method;
    m.defineInterface(name, table);
  }
  function text(s) {
    const p = local(s.length + 1);
    m.writeCStr(p, s);
    return p;
  }
  function format(p, fmt) {
    u32.set([32, fmt[0], 0, ...fmt.slice(1)], p >>> 2);
  }
  function readFormat(p) {
    const a = p >>> 2;
    return [u32[a + 1], ...u32.slice(a + 3, a + 8)];
  }
  const memFmt = local(32),
    memDesc = local(124),
    memHAL = local(252),
    memHEL = local(252);
  const adapterName = text("WebGL2"),
    adapterDesc = text("Direct3D HAL");
  const halGuid = local(16);
  u32.set([0x84e63de0, 0x11cf46aa, 0x00006f81, 0x6e1520c0], halGuid >>> 2);
  let mode = { width: 640, height: 480, format: rgb565 },
    primary = null,
    deviceTarget = null;
  function desc(p, s, withPixels = false, ptr = s.ptr) {
    const size = read(p) === 108 ? 108 : 124;
    u8.fill(0, p, p + size);
    u32.set(
      [
        size,
        0x100f | (withPixels ? 0x800 : 0),
        s.height,
        s.width,
        s.pitch ?? s.width * (s.format[1] >>> 3),
      ],
      p >>> 2,
    );
    put(p + 36, withPixels ? ptr : 0);
    format(p + 72, s.format);
    put(p + 104, s.caps || 0);
  }
  function rect(p, s) {
    return p
      ? Array.from(i32.subarray(p >>> 2, (p >>> 2) + 4))
      : [0, 0, s.width, s.height];
  }
  const isScene = (s) =>
    s && (s === deviceTarget || s === primary || s === primary?.back);
  function memory(s) {
    if (!s.ptr) {
      s.ptr = heap.alloc(s.pitch * s.height, true);
      s.owned = true;
    }
    return s.ptr;
  }
  function setPixel(s, x, y, v) {
    const n = s.format[1] >>> 3,
      p = memory(s) + y * s.pitch + x * n;
    for (let i = 0; i < n; i++) u8[p + i] = v >>> (8 * i);
  }
  function readPixel(s, x, y) {
    const n = s.format[1] >>> 3,
      p = s.ptr + y * s.pitch + x * n;
    if (n === 4) return m.view.getUint32(p, true);
    if (n === 2) return m.view.getUint16(p, true);
    if (n === 3) return (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16)) >>> 0;
    return u8[p];
  }
  function components(fmt) {
    return fmt.slice(2).map((mask) => {
      const shift = mask ? 31 - Math.clz32((mask & -mask) >>> 0) : 0;
      return [shift, mask >>> shift];
    });
  }
  function packRGB(c, parts) {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const [shift, max] = parts[i];
      value |= Math.round((c[i] * max) / 255) << shift;
    }
    return value >>> 0;
  }
  function unpackRGB(v, fmt) {
    return components(fmt).map(([shift, max], i) =>
      max ? Math.round((((v >>> shift) & max) * 255) / max) : i === 3 ? 255 : 0,
    );
  }
  function packedColor(v, fmt) {
    const [r, g, b, a] = unpackRGB(v, fmt);
    return ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
  }
  function readScene(s) {
    const rgba = renderer.readPixels(s.width, s.height);
    if (!rgba) return;
    const start = memory(s);
    if (
      s.format[1] === 16 &&
      s.format[2] === 0xf800 &&
      (s.pitch & 1) === 0 &&
      (start & 1) === 0
    ) {
      let i = 0;
      for (let y = 0; y < s.height; y++) {
        let dest = (start + y * s.pitch) >>> 1;
        for (let x = 0; x < s.width; x++, dest++, i += 4)
          m.u16[dest] =
            ((rgba[i] >>> 3) << 11) |
            ((rgba[i + 1] >>> 2) << 5) |
            (rgba[i + 2] >>> 3);
      }
    } else {
      const c = components(s.format);
      let k = 0;
      for (let y = 0; y < s.height; y++)
        for (let x = 0; x < s.width; x++, k += 4)
          setPixel(s, x, y, packRGB(rgba.subarray(k, k + 4), c));
    }
    s.version++;
  }
  // Menu uploads use two persistent output slots per texture. With texture
  // swapping off, GLI clears them on a scene change without releasing the
  // pair. Keep object identities so a recycled COM address cannot match.
  const uploads = new Set();
  h.collectTextureUploads = () => {
    for (const surface of uploads) {
      const slot = surface.uploadSlot;
      if (read(slot) || read(slot + 8)) continue;
      uploads.delete(surface);
      release(surface.texture);
      release(surface);
    }
  };
  function makeSurface(w, hgt, fmt, caps, ptr = 0, pitch = 0) {
    const s = object("IDirectDrawSurface4", {
      width: w,
      height: hgt,
      format: fmt,
      caps,
      ptr,
      pitch: pitch || (w * (fmt[1] >>> 3) + 3) & ~3,
      owned: false,
      version: 0,
      attached: [],
    });
    s.query = (k) => {
      if (k === id.surface || k === id.surface4) return s;
      if (k === id.texture2) {
        if (!s.texture) {
          ref(s);
          s.texture = object("IDirect3DTexture2", {
            surface: s,
            refs: 0,
            dispose() {
              if (s.uploadSlot) uploads.delete(s);
              s.texture = null;
              release(s);
            },
          });
          s.texture.refs = 0;
        }
        return s.texture;
      }
    };
    s.dispose = () => {
      renderer.discardSurface(s);
      if (s.owned && s.ptr) heap.release(s.ptr);
      for (const a of s.attached) release(a);
      if (s === primary) primary = null;
      if (s === deviceTarget) deviceTarget = null;
    };
    return s;
  }
  function createSurface(self, p, pOut) {
    const flags = read(p + 4),
      caps = read(p + 104),
      w = flags & 4 ? read(p + 12) : mode.width,
      hgt = flags & 2 ? read(p + 8) : mode.height;
    const fmt = flags & 0x1000 ? readFormat(p + 72) : mode.format;
    if (!w || !hgt || w > 8192 || hgt > 8192 || !fmt[1]) return INVALID;
    const s = makeSurface(
      w,
      hgt,
      fmt,
      caps,
      flags & 0x800 ? read(p + 36) : 0,
      flags & 8 ? read(p + 16) : 0,
    );
    if (read(m.esp) === 0x494fa1) s.uploadSlot = pOut;
    if (flags & 0x20000 && caps & 0x400000) {
      const levels = Math.min(
        read(p + 24),
        1 + Math.floor(Math.log2(Math.max(w, hgt))),
      );
      let cursor = s;
      for (let level = 1; level < levels; level++) {
        const next = makeSurface(
          Math.max(1, cursor.width >>> 1),
          Math.max(1, cursor.height >>> 1),
          fmt,
          caps,
        );
        next.mipRoot = s;
        cursor.mip = next;
        cursor.attached.push(next);
        cursor = next;
      }
    }
    if (caps & 0x200) {
      primary = s;
      if (flags & 0x20 && read(p + 20)) {
        s.back = makeSurface(w, hgt, fmt, 0x4 | (caps & ~0x200));
        s.attached.push(s.back);
      }
    }
    return out(s, pOut);
  }
  function cpuBlit(dst, d, src, s, keyed, fill = null) {
    const [x, y, r, b] = d,
      [l, t, right, bottom] = s;
    if (r <= x || b <= y || right <= l || bottom <= t) return;
    memory(dst);
    if (src) memory(src);
    const n = dst.format[1] >>> 3,
      same = src && src.format.every((v, i) => v === dst.format[i]);
    const clipped = [
      Math.max(0, x),
      Math.max(0, y),
      Math.min(dst.width, r),
      Math.min(dst.height, b),
    ];
    const copy =
      same &&
      !keyed &&
      r - x === right - l &&
      b - y === bottom - t &&
      l >= 0 &&
      t >= 0 &&
      right <= src.width &&
      bottom <= src.height;
    if (
      copy &&
      clipped[0] === 0 &&
      clipped[1] === 0 &&
      clipped[2] === dst.width &&
      clipped[3] === dst.height &&
      x === 0 &&
      y === 0 &&
      l === 0 &&
      t === 0 &&
      dst.pitch === src.pitch &&
      dst.width === src.width &&
      dst.height === src.height
    ) {
      u8.copyWithin(dst.ptr, src.ptr, src.ptr + src.pitch * src.height);
      dst.version++;
      return;
    }
    const parts = components(dst.format);
    for (let dy = clipped[1]; dy < clipped[3]; dy++) {
      const sy = t + Math.floor(((dy - y) * (bottom - t)) / (b - y));
      if (copy) {
        const sp = src.ptr + sy * src.pitch + (l + clipped[0] - x) * n,
          dp = dst.ptr + dy * dst.pitch + clipped[0] * n;
        u8.copyWithin(dp, sp, sp + (clipped[2] - clipped[0]) * n);
        continue;
      }
      for (let dx = clipped[0]; dx < clipped[2]; dx++) {
        let v = fill;
        if (src) {
          const sx = l + Math.floor(((dx - x) * (right - l)) / (r - x));
          if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) continue;
          v = readPixel(src, sx, sy);
          if (keyed && src.key && v >= src.key[0] && v <= src.key[1]) continue;
          if (!same) v = packRGB(unpackRGB(v, src.format), parts);
        }
        setPixel(dst, dx, dy, v);
      }
    }
    dst.version++;
  }
  function blit(dst, dr, src, sr, flags, fx) {
    if (flags & 0x02000000) {
      const value = fx ? read(fx + 80) : 0;
      renderer.clear(2, 0, value / (2 ** dst.format[1] - 1), dr);
      return OK;
    }
    if (flags & 0x400) {
      const c = fx ? read(fx + 80) : 0;
      if (isScene(dst)) {
        renderer.clear(1, packedColor(c, dst.format), 0, dr);
        dst.gpu = true;
      } else cpuBlit(dst, dr, null, dr, false, c);
    } else if (src) {
      const key = !!(flags & 0x8000);
      if (isScene(dst)) {
        if (!src.gpu) {
          memory(src);
          if (!src.owned) src.version++;
          renderer.paint(src, u8, dr, sr, key);
        }
        dst.gpu = true;
      } else {
        if (src.gpu) readScene(src);
        cpuBlit(dst, dr, src, sr, key);
      }
    }
    if (dst === primary) renderer.present();
    return OK;
  }
  let activeDC;
  let dcCanvas;
  renderer.textOut = (x, y, message) => {
    if (!activeDC || !message) return;
    dcCanvas ??=
      typeof OffscreenCanvas === "function"
        ? new OffscreenCanvas(1, 1)
        : document.createElement("canvas");
    const ctx = dcCanvas.getContext("2d", { willReadFrequently: true });
    ctx.font = "12px sans-serif";
    const width = Math.max(1, Math.ceil(ctx.measureText(message).width));
    dcCanvas.width = width;
    dcCanvas.height = 16;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, 16);
    ctx.font = "12px sans-serif";
    ctx.textBaseline = "top";
    ctx.fillStyle = "#fff";
    ctx.fillText(message, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, 16).data;
    if (isScene(activeDC)) {
      const textSurface = {
        ptr: 0,
        width,
        height: 16,
        pitch: width * 4,
        format: [0x41, 32, 255, 65280, 16711680, 4278190080],
        version: 0,
      };
      renderer.paint(
        textSurface,
        pixels,
        [x, y, x + width, y + 16],
        [0, 0, width, 16],
      );
      renderer.discardSurface(textSurface);
      activeDC.gpu = true;
    } else {
      const parts = components(activeDC.format);
      for (let row = 0; row < 16; row++)
        for (let col = 0; col < width; col++) {
          if (
            x + col < 0 ||
            y + row < 0 ||
            x + col >= activeDC.width ||
            y + row >= activeDC.height
          )
            continue;
          const i = (row * width + col) * 4;
          setPixel(
            activeDC,
            x + col,
            y + row,
            packRGB(pixels.subarray(i, i + 4), parts),
          );
        }
      activeDC.version++;
    }
  };
  define("IDirectDrawSurface4", 45, {
    3: [
      "AddAttachedSurface",
      1,
      (s, p) => {
        const a = getObject(p);
        if (!a) return INVALID;
        ref(a);
        s.attached.push(a);
        return OK;
      },
    ],
    5: [
      "Blt",
      5,
      (s, d, src, sr, flags, fx) => {
        const from = getObject(src);
        return blit(
          s,
          rect(d, s),
          from,
          from ? rect(sr, from) : null,
          flags,
          fx,
        );
      },
    ],
    7: [
      "BltFast",
      5,
      (s, x, y, src, sr, flags) => {
        const from = getObject(src);
        if (!from) return INVALID;
        const a = rect(sr, from);
        return blit(
          s,
          [x, y, x + a[2] - a[0], y + a[3] - a[1]],
          from,
          a,
          flags & 1 ? 0x8000 : 0,
          0,
        );
      },
    ],
    8: [
      "DeleteAttachedSurface",
      2,
      (s, f, p) => {
        const i = s.attached.indexOf(getObject(p));
        if (i < 0) return NOT_FOUND;
        release(s.attached.splice(i, 1)[0]);
        return OK;
      },
    ],
    9: [
      "EnumAttachedSurfaces",
      2,
      (s, ctx, cb) => {
        for (const t of s.attached) {
          put(memDesc, 124);
          desc(memDesc, t);
          if (!m.call(cb, [t.addr, memDesc, ctx])) break;
        }
        return OK;
      },
    ],
    11: [
      "Flip",
      2,
      (s, to) => {
        const back = getObject(to) || s.back;
        if (back?.ptr && !back.gpu)
          renderer.paint(back, u8, rect(0, s), rect(0, back));
        s.gpu = true;
        renderer.present();
        return OK;
      },
    ],
    12: [
      "GetAttachedSurface",
      2,
      (s, c, p) => {
        const caps = read(c);
        return retained(
          s.attached.find((a) => (a.caps & caps) === caps),
          p,
        );
      },
    ],
    13: ["GetBltStatus", 1, noop],
    14: ["GetCaps", 1, (s, p) => put(p, s.caps)],
    16: [
      "GetColorKey",
      2,
      (s, flags, p) => {
        if (!s.key) return NOT_FOUND;
        u32.set(s.key, p >>> 2);
        return OK;
      },
    ],
    17: [
      "GetDC",
      1,
      (s, p) => {
        activeDC = s;
        h.surfaceDCs ??= new Map();
        h.surfaceDCs.set(s.addr, s);
        return put(p, s.addr);
      },
    ],
    18: ["GetFlipStatus", 1, noop],
    20: ["GetPalette", 1, (s, p) => retained(s.palette, p)],
    21: [
      "GetPixelFormat",
      1,
      (s, p) => {
        format(p, s.format);
        return OK;
      },
    ],
    22: [
      "GetSurfaceDesc",
      1,
      (s, p) => {
        desc(p, s);
        return OK;
      },
    ],
    24: ["IsLost", 0, noop],
    25: [
      "Lock",
      4,
      (s, r, p, flags) => {
        memory(s);
        if (s.gpu && !(flags & 0x20)) {
          // The loader paints its page (0x4f4d60), then updates the progress
          // strip (0x4f4fb0) through repeated full back-buffer locks. Keep
          // editing that RGB565 page instead of reading it back from WebGL.
          const motor = u8[0x71c340];
          const loading = motor === 1 || motor === 3 || motor === 5;
          if (!loading || r || flags !== 1 || s !== primary?.back || renderer.cpuPage !== s)
            readScene(s);
        }
        const rr = rect(r, s);
        s.lock = { rect: rr, readonly: !!(flags & 0x10) };
        desc(p, s, true, s.ptr + rr[1] * s.pitch + rr[0] * (s.format[1] >>> 3));
        return OK;
      },
    ],
    26: [
      "ReleaseDC",
      1,
      (s) => {
        // FUN_00491b70 acquires a DC even for an empty diagnostics string.
        // TextOut handles a changed rectangle. Re-uploading an untouched CPU copy
        // here would erase every 3D triangle submitted since the last surface lock.
        h.surfaceDCs?.delete(s.addr);
        if (activeDC === s) activeDC = null;
        return OK;
      },
    ],
    27: ["Restore", 0, noop],
    28: [
      "SetClipper",
      1,
      (s, p) => {
        s.clipper = getObject(p);
        return OK;
      },
    ],
    29: [
      "SetColorKey",
      2,
      (s, f, p) => {
        s.key = p ? [read(p), read(p + 4)] : null;
        s.version++;
        return OK;
      },
    ],
    31: [
      "SetPalette",
      1,
      (s, p) => {
        s.palette = getObject(p);
        s.version++;
        return OK;
      },
    ],
    32: [
      "Unlock",
      1,
      (s) => {
        const lock = s.lock;
        s.lock = null;
        if (lock && !lock.readonly) {
          s.version++;
          if (s.mipRoot) s.mipRoot.version++;
          if (isScene(s)) {
            renderer.paint(s, u8, lock.rect, lock.rect);
            s.gpu = true;
            if (s === primary) renderer.present();
          }
        }
        return OK;
      },
    ],
    36: ["GetDDInterface", 1, (s, p) => retained(dd4, p)],
    37: ["PageLock", 1, noop],
    38: ["PageUnlock", 1, noop],
    43: ["GetUniquenessValue", 1, (s, p) => put(p, s.version)],
    44: [
      "ChangeUniquenessValue",
      0,
      (s) => {
        s.version++;
        return OK;
      },
    ],
  });
  define("IDirectDrawClipper", 9, {
    7: ["SetClipList", 2, noop],
    8: ["SetHWnd", 2, noop],
  });
  define("IDirectDrawPalette", 7, {
    4: [
      "GetEntries",
      4,
      (s, f, start, n, p) => {
        u8.set(s.entries.subarray(start * 4, (start + n) * 4), p);
        return OK;
      },
    ],
    6: [
      "SetEntries",
      4,
      (s, f, start, n, p) => {
        s.entries.set(u8.subarray(p, p + n * 4), start * 4);
        for (const surf of m.objects.values())
          if (surf.palette === s) surf.version++;
        return OK;
      },
    ],
  });
  const createClipper = (self, f, p) => out(object("IDirectDrawClipper"), p);
  const ddMethods = {
    4: ["CreateClipper", 3, createClipper],
    5: [
      "CreatePalette",
      4,
      (s, f, entries, p) =>
        out(
          object("IDirectDrawPalette", {
            entries: u8.slice(entries, entries + 1024),
          }),
          p,
        ),
    ],
    6: ["CreateSurface", 3, createSurface],
    8: [
      "EnumDisplayModes",
      4,
      (s, flags, filter, ctx, cb) => {
        for (const [w, hgt] of [
          [640, 480],
          [800, 600],
          [1024, 768],
        ])
          for (const fmt of [rgb565, rgb32]) {
            put(memDesc, 124);
            desc(memDesc, { width: w, height: hgt, format: fmt });
            if (!m.call(cb, [memDesc, ctx])) return OK;
          }
        return OK;
      },
    ],
    10: ["FlipToGDISurface", 0, noop],
    11: [
      "GetCaps",
      2,
      (s, hal, hel) => {
        for (const p of [hal, hel])
          if (p) {
            const n = Math.min(380, read(p));
            u8.fill(0, p + 4, p + n);
            if (n >= 12) {
              put(p + 4, 0x00808241);
              put(p + 8, 0x200);
            }
            if (n >= 68) {
              put(p + 60, 64 << 20);
              put(p + 64, 60 << 20);
            }
            if (n >= 368) put(p + 0x16c, 0x00421050);
          }
        return OK;
      },
    ],
    12: [
      "GetDisplayMode",
      1,
      (s, p) => {
        desc(p, mode);
        return OK;
      },
    ],
    15: ["GetMonitorFrequency", 1, (s, p) => put(p, 60)],
    17: ["GetVerticalBlankStatus", 1, (s, p) => put(p, 1)],
    19: ["RestoreDisplayMode", 0, noop],
    20: ["SetCooperativeLevel", 2, noop],
    22: ["WaitForVerticalBlank", 2, noop],
    23: [
      "GetAvailableVidMem",
      3,
      (s, caps, total, free) => {
        put(total, 64 << 20);
        return put(free, 60 << 20);
      },
    ],
    25: ["RestoreAllSurfaces", 0, noop],
    26: ["TestCooperativeLevel", 0, noop],
    27: [
      "GetDeviceIdentifier",
      2,
      (s, p) => {
        u8.fill(0, p, p + 1064);
        m.writeCStr(p, "webgl2");
        m.writeCStr(p + 512, "WebGL2 Direct3D HAL");
        return OK;
      },
    ],
  };
  const setMode = (s, w, hgt, bits) => {
    mode = { width: w, height: hgt, format: bits === 32 ? rgb32 : rgb565 };
    h.gameWidth = w;
    h.gameHeight = hgt;
    renderer.setMode(w, hgt);
    return OK;
  };
  define("IDirectDraw4", 28, {
    ...ddMethods,
    21: ["SetDisplayMode", 5, setMode],
  });
  define("IDirectDraw", 28, {
    ...ddMethods,
    21: ["SetDisplayMode", 3, setMode],
  });
  const ddQuery = (k) =>
    ({ [id.dd]: dd, [id.dd4]: dd4, [id.d3d]: d3d1, [id.d3d3]: d3d3 })[k];
  const dd = object("IDirectDraw", { permanent: true, query: ddQuery }),
    dd4 = object("IDirectDraw4", { permanent: true, query: ddQuery });
  m.api("DDRAW.DLL!DirectDrawEnumerateA", 2, (cb, ctx) => {
    m.call(cb, [0, adapterDesc, adapterName, ctx]);
    return OK;
  });
  m.api("DDRAW.DLL!DirectDrawCreate", 3, (guid, p) => retained(dd, p));
  function caps(p, hw) {
    if (!p) return;
    const size = Math.min(252, read(p) || 252);
    u8.fill(0, p, p + size);
    put(p, size);
    if (!hw || size < 172) return;
    put(p + 4, 0x7ff);
    put(p + 8, 2);
    put(p + 12, 0x1000 | 0x80 | 0x40);
    put(p + 16, 8);
    put(p + 24, 1);
    put(p + 28, 16);
    for (const start of [44, 100]) {
      // D3DPRIMCAPS. Point and linear filters, perspective textures and alpha/depth compare.
      u32.set(
        [
          56, 0x70, 0x81, 0xff, 0x7ff, 0x7ff, 0xff, 0xc529a, 0x0d, 0x03000303,
          0xff, 0x7, 0, 0,
        ],
        (p + start) >>> 2,
      );
    }
    put(p + 156, 0x500);
    put(p + 160, 0x500);
    put(p + 168, 65535);
    if (size >= 204) {
      put(p + 172, 1);
      put(p + 176, 1);
      put(p + 180, 2048);
      put(p + 184, 2048);
    }
    if (size >= 252) {
      put(p + 244, 0x1fffff);
      m.view.setUint16(p + 248, 1, true);
      m.view.setUint16(p + 250, 1, true);
    }
  }
  function enumerateFormats(formats, cb, ctx) {
    for (const fmt of formats) {
      format(memFmt, fmt);
      if (!m.call(cb, [memFmt, ctx])) break;
    }
    return OK;
  }
  function uploadViewport(s, p) {
    const data = {
      x: read(p + 4),
      y: read(p + 8),
      w: read(p + 12),
      h: read(p + 16),
    };
    s.data = data;
    s.bytes = u8.slice(p, p + read(p));
    if (s === viewport) renderer.setViewport(data);
    return OK;
  }
  let viewport = null;
  // GLI rebuilds a viewport twice per resize (0x46c8e0) and zeroes the
  // whole record first. Track its +0xc0 slot outside the record so we can
  // drop just the overwritten creator reference, even after that memset.
  const nativeViewports = new Map();
  function detachViewport(view) {
    if (view?.slot && nativeViewports.get(view.slot) === view)
      nativeViewports.delete(view.slot);
    if (viewport === view) viewport = null;
    return OK;
  }
  function createViewport(s, p) {
    if (!p) return INVALID;
    // Only the native constructor owns a persistent output slot. Other COM
    // callers may reuse a temporary output pointer for unrelated objects.
    const slot = read(m.esp) === 0x470268 ? p : 0;
    if (slot) release(nativeViewports.get(slot));
    const view = object("IDirect3DViewport3", {
      slot,
      dispose() {
        detachViewport(this);
      },
    });
    if (slot) nativeViewports.set(slot, view);
    return out(view, p);
  }
  function clearViewport(s, count, rects, flags, packed, depth) {
    if (count && rects) {
      for (let j = 0; j < count; j++)
        renderer.clear(flags, packed, depth, rect(rects + j * 16, s));
    } else renderer.clear(flags, packed, depth);
    if (deviceTarget) deviceTarget.gpu = true;
    return OK;
  }
  define("IDirect3DViewport3", 21, {
    4: [
      "GetViewport",
      1,
      (s, p) => {
        if (s.bytes) u8.set(s.bytes, p);
        return OK;
      },
    ],
    5: ["SetViewport", 1, uploadViewport],
    8: [
      "SetBackground",
      1,
      (s, p) => {
        s.material = getObject(p);
        return OK;
      },
    ],
    9: [
      "GetBackground",
      2,
      (s, p, valid) => {
        put(valid, !!s.material);
        return put(p, s.material?.addr || 0);
      },
    ],
    12: [
      "Clear",
      3,
      (s, n, rects, flags) =>
        clearViewport(s, n, rects, flags, s.material?.color || 0, 0),
    ],
    16: [
      "GetViewport2",
      1,
      (s, p) => {
        if (s.bytes) u8.set(s.bytes, p);
        return OK;
      },
    ],
    17: ["SetViewport2", 1, uploadViewport],
    18: ["SetBackgroundDepth2", 1, noop],
    20: [
      "Clear2",
      6,
      (s, n, r, flags, c, z) => {
        const a = new Uint32Array([z]);
        return clearViewport(s, n, r, flags, c, new Float32Array(a.buffer)[0]);
      },
    ],
  });
  define("IDirect3DMaterial3", 6, {
    3: [
      "SetMaterial",
      1,
      (s, p) => {
        s.bytes = u8.slice(p, p + 80);
        const f = f32.subarray((p >>> 2) + 1, (p >>> 2) + 5);
        s.color =
          ((Math.round(f[3] * 255) << 24) |
            (Math.round(f[0] * 255) << 16) |
            (Math.round(f[1] * 255) << 8) |
            Math.round(f[2] * 255)) >>>
          0;
        return OK;
      },
    ],
    4: [
      "GetMaterial",
      1,
      (s, p) => {
        if (s.bytes) u8.set(s.bytes, p);
        return OK;
      },
    ],
    5: ["GetHandle", 2, (s, dev, p) => out(s, p)],
  });
  define("IDirect3DTexture2", 6, {
    3: ["GetHandle", 2, (s, dev, p) => out(s, p)],
    4: [
      "PaletteChanged",
      2,
      (s) => {
        s.surface.version++;
        return OK;
      },
    ],
    5: [
      "Load",
      1,
      (s, p) => {
        let src = getObject(p)?.surface,
          dst = s.surface;
        if (!src) return INVALID;
        // A texture is often loaded repeatedly from the same resident system-memory
        // surface. A native Lock, Blt, palette change or write invalidates its version.
        if (
          src.owned && dst.owned &&
          dst.copySource === src &&
          dst.copySourceVersion === src.version &&
          dst.copyVersion === dst.version
        )
          return OK;
        const to = dst,
          from = src;
        while (src && dst) {
          cpuBlit(dst, rect(0, dst), src, rect(0, src), false);
          src = src.mip;
          dst = dst.mip;
        }
        to.copySource = from;
        to.copySourceVersion = from.version;
        to.copyVersion = to.version;
        return OK;
      },
    ],
  });
  function drawPrimitive(s, prim, fvf, p, n) {
    renderer.draw(u8, prim, fvf, p, n);
    if (deviceTarget) deviceTarget.gpu = true;
    return OK;
  }
  const playableMaps = new Set([
    "1etage",
    "2etage",
    "barn_test",
    "course",
    "ecurie_int",
    "env_ecurie",
    "env_etable",
    "env_poulailler",
    "envir_maison_lac",
    "jardin",
    "labyrinth",
  ]);
  function skipHiddenWorld() {
    // GLI 0x46c310 gives its caller a draw flag through argument 4. Only
    // recognize the world pass at 0x44e229, never HUDs or loading pages.
    // Verify both return PCs, the viewport and the caller's stack local.
    const sp = m.esp;
    if (read(sp) !== 0x46c453 || read(sp + 0x98) !== 0x44e22e ||
        read(sp + 0xa4) !== 0x71ca24 || read(sp + 0xa8) !== sp + 0xb8 ||
        read(sp + 0xb8) !== 1) return;
    // Extra object and construction passes can change selection state.
    if (u8[0x5e3f84] || read(0x6e3f38)) return;
    // The native AI, camera and dynamics have already run. Let the original
    // draw gate at 0x44e274 omit the sector traversal and projection for
    // this invisible tick, retaining the animation and particle updates.
    put(sp + 0xb8, 0);
    m.withNativeContext(() => {
      m.call(0x4ac680, []);
      const particles = read(0x71eda8);
      if (particles) m.call(0x41ea10, [particles]);
    });
  }
  // Loading pages can arrive entirely through DirectDraw, before BeginScene.
  renderer.currentMotor = () => m.u8[0x71c340];
  const updateProjection = () => {
    const scene = m.cstr(0x71c341).toLowerCase();
    // The difficulty selector continues drawing the live 3D scene. The
    // notebook uses the same scene name but only draws a fixed-size page.
    const motor = m.u8[0x71c340];
    const activeScene = motor === 9;
    const menuScene = scene === "bkgd";
    const menu = activeScene && menuScene;
    const intro = activeScene && scene === "env_intro";
    const width = renderer.width || mode.width, height = renderer.height || mode.height;
    // In portrait, open the live story camera vertically. The original
    // horizontal field of view and every actor in the shot stay in frame.
    const world = menu || (intro && width < height) ||
      ((activeScene || motor === 0x10 || motor === 0x11) && playableMaps.has(scene));
    const worldWidth = renderer.worldWidth(width, height, menu);
    const aspect = worldWidth / height;
    const original = mode.width / mode.height;
    const scale = world ? Math.max(aspect / original, original / aspect) : 1;
    if (renderer.world === world && renderer.worldScale === scale &&
        renderer.intro === intro && renderer.menuScene === menuScene && renderer.motor === motor) return;
    const previous = renderer.worldScale;
    const previousIntro = renderer.intro;
    const leavingMenuPage = renderer.menuScene && (!menuScene || renderer.motor !== motor);
    renderer.intro = intro;
    renderer.menu = menu;
    renderer.menuScene = menuScene;
    renderer.motor = motor;
    renderer.world = world;
    renderer.worldScale = scale;
    renderer.layoutDirty = renderer.stateDirty = true;
    f32[0x1ff00 >>> 2] = scale;
    // The guest keeps its fixed-size DirectDraw buffers and projection center.
    // GLI rebuilds its perspective transform AND its native culling planes for
    // the expanded camera. The unmodified 2D screen space stays safe to lock.
    const camera = read(0x5f439c),
      device = read(0x758f80);
    if (
      previous !== undefined &&
      previous !== scale &&
      camera &&
      device &&
      read(device + 0x4fc) &&
      read(camera + 8) === 103
    ) {
      m.call(0x470ae0, [0, 0, camera]);
    }
    // Clear retained DirectDraw pixels outside a newly fitted scene.
    if (menu && worldWidth < width) {
      renderer.clearMargins(renderer.frameBox(width, height, true));
    } else if (!world && (previous > 1 || previousIntro !== intro || leavingMenuPage)) {
      renderer.clearMargins();
    }
  };
  f32[0x1ff00 >>> 2] = 1;
  const deviceMethods = {
    3: [
      "GetCaps",
      2,
      (s, hal, hel) => {
        caps(hal, true);
        caps(hel, false);
        return OK;
      },
    ],
    5: ["AddViewport", 1, noop],
    6: ["DeleteViewport", 1, (s, p) => detachViewport(getObject(p))],
    8: [
      "EnumTextureFormats",
      2,
      (s, cb, ctx) => enumerateFormats(textureFormats, cb, ctx),
    ],
    9: [
      "BeginScene",
      0,
      () => {
        renderer.ensureSize();
        updateProjection();
        if (h.cutscenes?.steppingStory) skipHiddenWorld();
        return OK;
      },
    ],
    10: ["EndScene", 0, noop],
    11: ["GetDirect3D", 1, (s, p) => retained(d3d3, p)],
    12: [
      "SetCurrentViewport",
      1,
      (s, p) => {
        viewport = getObject(p);
        renderer.setViewport(viewport?.data);
        return OK;
      },
    ],
    13: ["GetCurrentViewport", 1, (s, p) => retained(viewport, p)],
    14: [
      "SetRenderTarget",
      2,
      (s, p) => {
        deviceTarget = getObject(p);
        return OK;
      },
    ],
    15: ["GetRenderTarget", 1, (s, p) => retained(deviceTarget, p)],
    21: ["GetRenderState", 2, (s, k, p) => put(p, renderer.states[k])],
    22: [
      "SetRenderState",
      2,
      (s, k, v) => {
        renderer.setState(k, v);
        return OK;
      },
    ],
    28: ["DrawPrimitive", 5, drawPrimitive],
    38: [
      "SetTexture",
      2,
      (s, stage, p) => {
        if (!stage) renderer.setTexture(getObject(p)?.surface);
        return OK;
      },
    ],
    39: [
      "GetTextureStageState",
      3,
      (s, stage, k, p) => put(p, stage ? 0 : renderer.stage[k]),
    ],
    40: [
      "SetTextureStageState",
      3,
      (s, stage, k, v) => {
        renderer.setStage(stage, k, v);
        return OK;
      },
    ],
    41: ["ValidateDevice", 1, (s, p) => put(p, 1)],
  };
  define("IDirect3DDevice3", 42, deviceMethods);
  define("IDirect3DDevice2", 34, {
    3: deviceMethods[3],
    29: [
      "DrawPrimitive",
      5,
      (s, prim, type, p, n, flags) =>
        type === 3 ? drawPrimitive(s, prim, 0x1c4, p, n, flags) : INVALID,
    ],
  });
  const device2 = object("IDirect3DDevice2", { permanent: true }),
    device3 = object("IDirect3DDevice3", { permanent: true });
  device2.query = device3.query = (k) =>
    k === id.device2 ? device2 : k === id.device3 ? device3 : null;
  define("IDirect3D", 9, {});
  define("IDirect3D3", 12, {
    3: [
      "EnumDevices",
      2,
      (s, cb, ctx) => {
        put(memHAL, 252);
        put(memHEL, 252);
        caps(memHAL, true);
        caps(memHEL, false);
        m.call(cb, [halGuid, adapterDesc, adapterName, memHAL, memHEL, ctx]);
        return OK;
      },
    ],
    5: ["CreateMaterial", 2, (s, p) => out(object("IDirect3DMaterial3"), p)],
    6: ["CreateViewport", 2, createViewport],
    8: [
      "CreateDevice",
      4,
      (s, guid, surface, p) => {
        deviceTarget = getObject(surface);
        return retained(device3, p);
      },
    ],
    10: [
      "EnumZBufferFormats",
      3,
      (s, guid, cb, ctx) => enumerateFormats(depthFormats, cb, ctx),
    ],
    11: ["EvictManagedTextures", 0, noop],
  });
  const d3d1 = object("IDirect3D", { permanent: true, query: ddQuery }),
    d3d3 = object("IDirect3D3", { permanent: true, query: ddQuery });

  // DIDATAFORMAT and scancodes are supplied by the native device enumerator.
  const instance = local(580),
    objInstance = local(316),
    inputDevices = new Map();
  const deviceTypes = {
    keyboard: [0x6f1d2b61, 0x403, "Keyboard"],
    mouse: [0x6f1d2b60, 0x202, "Mouse"],
    joystick: [0x6f1d2b70, 0x404, "Game controller"],
  };
  function writeInstance(p, kind) {
    const [guid, type, name] = deviceTypes[kind];
    u8.fill(0, p, p + 580);
    put(p, 580);
    u32.set([guid, 0x11cfd5a0, 0x4544c7bf, 0x00005453], (p + 4) >>> 2);
    u8.copyWithin(p + 20, p + 4, p + 20);
    put(p + 36, type);
    m.writeCStr(p + 40, name, 260);
    m.writeCStr(p + 300, name, 260);
    return p;
  }
  const gamepad = () => h.gamepad || globalThis.navigator?.getGamepads?.()?.[0];
  // A difficulty cancellation can return to free movement while B is still
  // down. Consume that press here so it cannot also open the pause menu.
  let difficultyBack = false;
  function state(s, n, p) {
    u8.fill(0, p, p + n);
    const pad = gamepad();
    const held = i => pad?.buttons?.[i] === true || pad?.buttons?.[i]?.pressed;
    const motor = u8[0x71c340];
    if (!held(1)) difficultyBack = false;
    else if (motor === 0x11 && playableMaps.has(h.lastFrame?.scene)) difficultyBack = true;
    if (s.kind === "keyboard") {
      const keys = h.keys || [];
      for (let j = 0; j < Math.min(n, keys.length); j++)
        if (keys[j]) u8[p + j] = 128;
      // A quick touchscreen tap can begin and end between native polls.
      // Deliver each transition in order, then resume the current held state.
      if (h.touchKeyEdges) for (const [scan, edges] of h.touchKeyEdges) {
        if (scan >= n) continue;
        u8[p + scan] = edges.shift();
        if (!edges.length) h.touchKeyEdges.delete(scan);
      }
      // Some activity scripts poll only the keyboard half of their action.
      // Merge into this poll, never into h.keys, so releasing a controller
      // cannot release a physical key or leave a stale key in the next menu.
      const frame = h.lastFrame;
      if ((motor === 9 || motor === 0x11) && frame?.state === motor &&
          playableMaps.has(frame.scene) && !h.cinematic && h.cutscenes?.speed === 1) {
        if (n > 1 && held(1) && (!difficultyBack || motor === 0x11)) u8[p + 1] = 128; // Button_Escape
        // The difficulty selector already accepts joystick confirmation.
        // Only Back needs the keyboard binding here.
        if (motor === 0x11) return OK;
        if (n > 28 && (held(3) || held(5))) u8[p + 28] = 128; // CST_ValidationButton
        if (n > 29 && held(7)) u8[p + 29] = 128; // Button_Take
        if (n > 57 && held(2)) u8[p + 57] = 128; // CST_SelectionButton
      }
    } else if (s.kind === "mouse") {
      const mouse = h.mouse || {};
      if (n >= 12) {
        put(p, mouse.dx || 0);
        put(p + 4, mouse.dy || 0);
        put(p + 8, mouse.wheel || 0);
        mouse.dx = mouse.dy = mouse.wheel = 0;
      }
      for (let j = 0; j < Math.min(4, n - 12); j++)
        u8[p + 12 + j] = mouse.buttons & (1 << j) ? 128 : 0;
    } else {
      if (!pad) return OK;
      const stick = h.pendingStick;
      h.pendingStick = null;
      for (let j = 0; j < Math.min(8, n >>> 2); j++) {
        const [low, high] = s.range?.[j * 4] || [0, 65535],
          v = stick?.[j] ?? pad.axes?.[j] ?? 0;
        put(p + j * 4, Math.round(low + ((v + 1) * (high - low)) / 2));
      }
      for (let j = 0; j < 4 && 32 + j * 4 < n; j++)
        put(p + 32 + j * 4, 0xffffffff);
      for (let j = 0; j < Math.min(32, n - 48); j++)
        u8[p + 48 + j] = held(j) && !(j === 1 && difficultyBack) ? 128 : 0;
    }
    return OK;
  }
  function enumObjects(s, cb, ctx, flags) {
    const format = s.dataFormat;
    if (!format) return OK;
    for (let i = 0; i < format.count; i++) {
      const addr = format.objects + i * 16,
        offset = read(addr + 4),
        type = read(addr + 8);
      if (flags && !(flags & type & 255)) continue;
      u8.fill(0, objInstance, objInstance + 316);
      put(objInstance, 316);
      const guid = read(addr);
      if (guid) u8.copyWithin(objInstance + 4, guid, guid + 16);
      put(objInstance + 20, offset);
      put(objInstance + 24, type);
      m.writeCStr(objInstance + 32, "Input " + i);
      if (!m.call(cb, [objInstance, ctx])) break;
    }
    return OK;
  }
  define("IDirectInputDeviceA", 27, {
    3: [
      "GetCapabilities",
      1,
      (s, p) => {
        const n = read(p);
        u8.fill(0, p + 4, p + n);
        put(p + 4, 1);
        put(p + 8, deviceTypes[s.kind][1]);
        put(p + 12, s.kind === "mouse" ? 3 : s.kind === "joystick" ? 4 : 0);
        put(p + 16, s.kind === "mouse" ? 4 : s.kind === "joystick" ? 16 : 104);
        return OK;
      },
    ],
    4: ["EnumObjects", 3, enumObjects],
    5: [
      "GetProperty",
      2,
      (s, k, p) => {
        if (k === 4) {
          const [lo, hi] = s.range?.[read(p + 8)] || [0, 65535];
          put(p + 16, lo);
          put(p + 20, hi);
        } else put(p + 16, s.props?.[k] || 0);
        return OK;
      },
    ],
    6: [
      "SetProperty",
      2,
      (s, k, p) => {
        s.props ??= {};
        s.props[k] = read(p + 16);
        if (k === 4) {
          s.range ??= {};
          s.range[read(p + 8)] = [i32[(p + 16) >>> 2], i32[(p + 20) >>> 2]];
        }
        return OK;
      },
    ],
    7: [
      "Acquire",
      0,
      (s) => {
        s.acquired = true;
        return OK;
      },
    ],
    8: [
      "Unacquire",
      0,
      (s) => {
        s.acquired = false;
        return OK;
      },
    ],
    9: ["GetDeviceState", 2, state],
    10: ["GetDeviceData", 4, (s, size, p, num) => put(num, 0)],
    11: [
      "SetDataFormat",
      1,
      (s, p) => {
        s.dataFormat = {
          bytes: read(p + 12),
          count: read(p + 16),
          objects: read(p + 20),
        };
        return OK;
      },
    ],
    12: ["SetEventNotification", 1, noop],
    13: ["SetCooperativeLevel", 2, noop],
    15: [
      "GetDeviceInfo",
      1,
      (s, p) => {
        const n = Math.min(580, read(p));
        writeInstance(instance, s.kind);
        u8.copyWithin(p, instance, instance + n);
        return put(p, n);
      },
    ],
    25: ["Poll", 0, noop],
  });
  define("IDirectInputA", 8, {
    3: [
      "CreateDevice",
      3,
      (s, g, p) => {
        const kind = Object.keys(deviceTypes).find(
          (k) => deviceTypes[k][0] === read(g),
        );
        if (!kind) return NOT_FOUND;
        let dev = inputDevices.get(kind);
        if (!dev) {
          dev = object("IDirectInputDeviceA", {
            kind,
            permanent: true,
            query: (k) => (k === id.diDevice2 ? dev : null),
          });
          inputDevices.set(kind, dev);
        }
        return retained(dev, p);
      },
    ],
    4: [
      "EnumDevices",
      4,
      (s, type, cb, ctx) => {
        for (const kind of ["mouse", "keyboard", "joystick"]) {
          if (
            (type && (deviceTypes[kind][1] & 255) !== type) ||
            (kind === "joystick" && !gamepad())
          )
            continue;
          if (!m.call(cb, [writeInstance(instance, kind), ctx])) break;
        }
        return OK;
      },
    ],
  });
  const input = object("IDirectInputA", { permanent: true });
  m.api("DINPUT.DLL!DirectInputCreateA", 4, (inst, version, p) =>
    retained(input, p),
  );
  return renderer;
}
