import { Machine } from "../../source/host/machine.js";
import { installKernel32 } from "../../source/host/kernel32.js";
import { installCRT } from "../../source/host/crt.js";
import { installDirectX } from "../../source/host/directx.js";

export async function checkDirectX() {
  const url = "/public/game/alex.";
  const [meta, wasm, map] = await Promise.all([
    fetch(url + "meta.json").then((r) => r.json()),
    fetch(url + "wasm").then((r) => r.arrayBuffer()),
    fetch(url + "codemap.bin").then((r) => r.arrayBuffer()),
  ]);
  const m = await new Machine(meta).instantiate(wasm, new Uint8Array(map));
  const canvas = new OffscreenCanvas(160, 120);
  const h = {
    canvas,
    width: 160,
    height: 120,
    keys: new Uint8Array(256),
    mouse: { dx: 0, dy: 0, wheel: 0, buttons: 0 },
    nowMs: () => 1000,
  };
  installKernel32(m, h);
  installCRT(m, h);
  const graphics = installDirectX(m, h);
  function expect(test, label) {
    if (!test) throw Error(label);
  }
  const calls = {};
  function native(pc, args = []) {
    return (calls[pc.toString(16)] = m.call(pc, args) >>> 0);
  }
  expect(native(0x49a790, [0x400000, 1]) === 1, "DirectInput initialization");
  expect(m.u32[0x6a4d58 >>> 2] === 2, "native keyboard and mouse enumeration");
  const owner = m.lowAlloc(4096);
  expect(native(0x46f2e0, [owner]) === 1, "DirectDraw startup");
  expect(native(0x46fdf0, [owner]) === 1, "native Direct3D3 interface query");
  expect(native(0x46fc20, [owner]) === 1, "native HAL enumeration");
  expect(native(0x46fcf0, [owner]) === 1, "native HAL selection");
  native(0x46f490, [owner]);
  expect(m.u32[0x758e14 >>> 2] === 6, "mode enumeration");
  const halCount = m.u32[0x75856c >>> 2];
  expect(halCount === 1, "HAL count");
  expect(native(0x46f9a0, [owner]) === 1, "native device and Device2 alias");
  native(0x493d80, [m.u32[0x5f4314 >>> 2]]);
  const formats = m.u32[0x7e786c >>> 2];
  expect(formats === 6, "texture format callback");
  const dx = m.objects.get(m.u32[0x5f4314 >>> 2]),
    ptr = m.lowAlloc(96),
    words = m.u32,
    f = m.f32;
  // This is an isolated Device3 draw and readback, not a gameplay snapshot.
  const rgb = 0xffff3000;
  [
    [0, 0],
    [640, 0],
    [0, 480],
  ].forEach(([x, y], i) => {
    const j = (ptr >>> 2) + 8 * i;
    f.set([x, y, 0.75, 1], j);
    words[j + 4] = rgb;
    words[j + 5] = 0;
    f.set([0, 0], j + 6);
  });
  const guestMethod = (object, slot, args) =>
    m.call(words[(words[object.addr >>> 2] >>> 2) + slot], [
      object.addr,
      ...args,
    ]);
  // Check keyboard-only activity actions through the same GetDeviceState
  // entry point used by the game. Keep real keyboard ownership independent.
  const keyboard = [...m.objects.values()].find(device => device.kind === "keyboard");
  const input = m.lowAlloc(256);
  const poll = () => {
    guestMethod(keyboard, 9, [256, input]);
    return [1,28,29,57].map(code => m.u8[input+code]).join();
  };
  const oldMotor = m.u8[0x71c340];
  h.lastFrame = {scene:"env_etable", state:9};
  h.cutscenes = {speed:1};
  m.u8[0x71c340] = 9;
  h.gamepad = {buttons:[]};
  for (const [button, result] of [[1,"128,0,0,0"],[3,"0,128,0,0"],[5,"0,128,0,0"],
      [7,"0,0,128,0"],[2,"0,0,0,128"]]) {
    h.gamepad.buttons[button] = true;
    expect(poll() === result, "controller action " + button);
    h.gamepad.buttons[button] = false;
    expect(poll() === "0,0,0,0", "released controller action " + button);
  }
  h.gamepad.buttons[7] = true;
  h.keys[57] = 128;
  expect(poll() === "0,0,128,128", "independent controller and keyboard");
  h.cinematic = "intro";
  expect(poll() === "0,0,0,128", "no activity alias in a cinematic");
  h.cinematic = null;
  m.u8[0x71c340] = 41;
  expect(poll() === "0,0,0,128", "no activity alias in the book");
  h.keys[57] = 0;
  h.lastFrame.state = m.u8[0x71c340] = 0x11;
  h.gamepad.buttons[1] = h.gamepad.buttons[2] = h.gamepad.buttons[3] = true;
  expect(poll() === "128,0,0,0", "only Back supplements difficulty controls");
  h.gamepad.buttons[2] = h.gamepad.buttons[3] = h.gamepad.buttons[7] = false;
  h.lastFrame.state = m.u8[0x71c340] = 9;
  expect(poll() === "0,0,0,0", "holding Back through cancellation cannot pause the farm");
  h.gamepad.buttons[1] = false;
  expect(poll() === "0,0,0,0", "difficulty Back released");
  h.gamepad.buttons[1] = true;
  expect(poll() === "128,0,0,0", "a fresh Back press works on the farm");
  m.u8[0x71c340] = oldMotor;
  h.gamepad = h.lastFrame = h.cutscenes = null;
  guestMethod(dx, 22, [23, 7]);
  guestMethod(dx, 22, [22, 1]);
  guestMethod(dx, 22, [14, 1]);
  guestMethod(dx, 22, [7, 1]);
  guestMethod(dx, 40, [0, 1, 2]);
  guestMethod(dx, 40, [0, 2, 0]);
  for (const sample of [0, graphics.supportedSamples.at(-1)]) {
    graphics.resize(160, 120, sample);
    graphics.clear(3, 0xff000000, 0);
    guestMethod(dx, 28, [4, 0x1c4, ptr, 3, 4]);
    graphics.present();
    const pixels = graphics.readPixels(160, 120);
    const sampleAt = (x, y) =>
      Array.from(pixels.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 4));
    expect(
      sampleAt(20, 20).join() === "255,48,0,255",
      "transformed triangle at " + sample + " samples " + sampleAt(20, 20),
    );
    expect(
      sampleAt(150, 100).join() === "0,0,0,255",
      "clear around transformed triangle",
    );
  }
  h.width = 240;
  h.height = 60;
  graphics.resize(240, 60, 0);
  expect(graphics.toGame(120, 30, 240, 60).x === 320, "resized pointer center");
  // Representative mode-103 camera and logical viewport fields from the
  // original lake session. These are GLI records, independent of WebGL state.
  const camera = m.lowAlloc(256),
    viewState = m.lowAlloc(256);
  const originalDevice = words[0x758f80 >>> 2];
  words[0x758f80 >>> 2] = owner;
  words[(owner + 0x4fc) >>> 2] = viewState;
  // The GLI resize path clears its entire record, then initializes the
  // viewport twice. Exercise the actual native constructor and destructor.
  const d3d = m.objects.get(words[0x5f4324 >>> 2]);
  words[(owner + 0x84) >>> 2] = dx.addr;
  guestMethod(d3d, 5, [owner + 0xa8, 0]);
  const other = m.lowAlloc(200), saved = m.lowAlloc(4);
  const viewCount = () =>
    [...m.objects.values()].filter(o => o.iface === "IDirect3DViewport3").length;
  const baseline = viewCount();
  function resetView(record, width) {
    m.u8.fill(0, record, record + 200);
    words.set([480, width], (record + 8) >>> 2);
    for (let pass = 0; pass < 2; pass++)
      expect(m.call(0x4701d0, [owner, record]) === 1, "native viewport setup");
    const view = m.objects.get(words[(record + 0xc0) >>> 2]);
    expect(view.data.w === width && view.data.h === 480, "viewport bounds");
    return view;
  }
  const secondary = resetView(other, 320);
  const first = resetView(viewState, 640);
  guestMethod(dx, 13, [saved]);
  expect(words[saved >>> 2] === first.addr, "retained current viewport");
  resetView(viewState, 800);
  expect(m.objects.get(first.addr) === first && first.data.w === 640,
    "retained viewport survives replacement");
  expect(guestMethod(first, 2, []) === 0, "last retained viewport release");
  const low = m.lowBump;
  for (let i = 0; i < 256; i++) resetView(viewState, i % 2 ? 640 : 800);
  expect(viewCount() === baseline + 2 && m.lowBump === low,
    "viewport rebuilds reuse handles and low memory");
  expect(m.objects.get(secondary.addr) === secondary, "independent viewport survives");
  guestMethod(dx, 13, [saved]);
  const held = m.objects.get(words[saved >>> 2]);
  expect(m.call(0x470380, [owner, viewState]) === 1, "detach current viewport");
  expect((guestMethod(dx, 13, [saved]) >>> 0) === 0x887600ff, "no stale current viewport");
  resetView(viewState, 800);
  expect(m.objects.get(held.addr) === held && held.refs === 1,
    "reusing a deleted record preserves a retained handle");
  guestMethod(held, 2, []);
  for (const record of [viewState, other])
    expect(m.call(0x470380, [owner, record]) === 1, "native viewport teardown");
  guestMethod(d3d, 6, [saved, 0]);
  const standalone = m.objects.get(words[saved >>> 2]);
  guestMethod(d3d, 6, [saved, 0]);
  const second = m.objects.get(words[saved >>> 2]);
  expect(standalone !== second && m.objects.get(standalone.addr) === standalone,
    "a scratch COM output pointer does not own the viewport");
  guestMethod(standalone, 2, []);
  guestMethod(second, 2, []);
  expect(viewCount() === baseline, "all viewport owners released");
  guestMethod(m.objects.get(words[(owner + 0xa8) >>> 2]), 2, []);
  words[(owner + 0xa8) >>> 2] = 0;
  words.set([480, 640, 16, 2], owner >>> 2);
  f[(owner + 16) >>> 2] = f[(owner + 20) >>> 2] = 0.0003125;
  words.set(
    [480, 640, 480, 640, 2, 0, 480, 0, 640, 0, 479, 0, 639],
    viewState >>> 2,
  );
  words[(camera + 8) >>> 2] = 103;
  f[(camera + 100) >>> 2] = 1.2;
  const angleBits = words[(camera + 100) >>> 2];
  const cameraPoses = [];
  for (const ratio of [1, 5 / 3, 1]) {
    f[0x1ff00 >>> 2] = ratio;
    m.call(0x470ae0, [0, 0, camera]);
    expect(
      words[(camera + 100) >>> 2] === angleBits,
      "authored field of view preserved",
    );
    cameraPoses.push({
      scale: ratio,
      focal: f[(camera + 0x74) >>> 2],
      vertical: f[(camera + 0x68) >>> 2],
      leftPlane: f[(camera + 0x98) >>> 2],
    });
  }
  expect(
    Math.abs(cameraPoses[1].focal / cameraPoses[0].focal - 0.6) < 1e-5,
    "wider camera changes native projection",
  );
  expect(
    cameraPoses[1].leftPlane !== cameraPoses[0].leftPlane,
    "native culling plane recomputed",
  );
  expect(
    cameraPoses[0].focal === cameraPoses[2].focal,
    "camera resize round trip",
  );
  words[0x758f80 >>> 2] = originalDevice;
  const dimensions = graphics.dimensions();
  // The native loader locks the entire RGB565 back buffer even for a small
  // transparent progress strip. Compare its updates with ordinary GPU locks.
  const dd = [...m.objects.values()].find(o => o.iface === "IDirectDraw4");
  const desc = m.lowAlloc(124);
  words.set([124, 0x21, 0, 0, 0, 1], desc >>> 2);
  words[(desc + 104) >>> 2] = 0x200;
  expect(guestMethod(dd, 6, [desc, saved, 0]) === 0, "primary surface");
  const front = m.objects.get(words[saved >>> 2]), back = front.back;
  const lock = flags => {
    expect(guestMethod(back, 25, [0, desc, flags, 0]) === 0, "page lock");
    const start = words[(desc + 36) >>> 2] >>> 1;
    return m.u16.subarray(start, start + 640 * 480);
  };
  const flip = () => {
    guestMethod(back, 32, [0]);
    guestMethod(front, 11, [0, 1]);
  };
  let readbacks = 0;
  const readPixels = graphics.readPixels.bind(graphics);
  graphics.readPixels = (...args) => { readbacks++; return readPixels(...args); };
  for (const [width, height] of [[960, 540], [640, 960]]) {
    h.width = width;
    h.height = height;
    graphics.resize(width, height, 0);
    function loadingPage(motor) {
      m.u8[0x71c340] = motor;
      const pixels = lock(0x20);
      for (let n = 0; n < pixels.length; n++) pixels[n] = (n * 67) ^ (n >>> 6);
      flip();
      readbacks = 0;
      for (let step = 0; step < 4; step++) {
        const page = lock(1);
        const at = 400 * 640 + 16 * step;
        page.fill(0x07e0, at, at + 16);
        flip();
      }
      return readPixels(640, 480).slice();
    }
    const reference = loadingPage(9);
    expect(readbacks === 4, "ordinary scene locks read the GPU");
    const result = loadingPage(5);
    expect(!readbacks, "loading progress reuses the CPU page");
    expect(result.every((v, i) => v === reference[i]), "progress pixels at " + width);
    graphics.clear(1, 0xffff0000);
    expect(lock(1)[0] === 0xf800 && readbacks === 1, "color clear invalidates the page");
    flip();
    guestMethod(dx, 28, [4, 0x1c4, ptr, 3, 4]);
    lock(1);
    expect(readbacks === 2, "drawing invalidates the page");
    flip();
    lock(0x11);
    expect(readbacks === 3, "read-only locks still use the GPU");
    guestMethod(back, 32, [0]);
    graphics.paint(back, m.u8, [16, 16, 32, 32], [0, 0, 16, 16]);
    lock(1);
    expect(readbacks === 4, "partial paint invalidates the page");
    flip();
    graphics.resize(++h.width, height, 0);
    lock(1);
    expect(readbacks === 5, "resize invalidates the page");
    flip();
  }
  guestMethod(front, 2, []);
  expect(graphics.cpuPage == null, "destroyed back buffer released");
  m.u8[0x71c340] = oldMotor;
  return {
    renderer: graphics.gl.getParameter(graphics.gl.RENDERER),
    calls,
    cameraPoses,
    viewportResets: 256,
    inputs: 2,
    controllerActivityButtons: [1,2,3,5,7],
    displayModes: 6,
    halCount,
    textureFormats: formats,
    triangleColor: [255, 48, 0, 255],
    ...dimensions,
  };
}
