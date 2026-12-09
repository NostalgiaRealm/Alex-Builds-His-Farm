import fs from "node:fs/promises";
import { chromium } from "playwright";
const out = "evidence/browser/mobile-input";
const base = process.env.ALEX_URL || "http://127.0.0.1:4197/playmobil_alex/";
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: [
    "--autoplay-policy=no-user-gesture-required",
    "--ignore-gpu-blocklist",
    "--enable-gpu",
    "--use-angle=gl",
    "--ozone-platform=x11",
  ],
});
await fs.mkdir(out, { recursive: true });
try {
  const c = await browser.newContext({
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 800, height: 360 },
  });
  await c.addInitScript(() => {
    // This standard-mapping fixture affects only this page and never creates an OS input device.
    const pad = {
      id: "Page-scoped test controller",
      mapping: "standard",
      connected: true,
      index: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({
        pressed: false,
        touched: false,
        value: 0,
      })),
    };
    let connected = false;
    Object.defineProperty(navigator, "getGamepads", {
      value: () => [connected ? pad : null, null, null, null],
    });
    window.connectTestPad = (state) => {
      connected = state;
    };
    window.testPad = (index, down) =>
      Object.assign(pad.buttons[index], {
        value: down ? 1 : 0,
        pressed: down,
        touched: down,
      });
    window.inputEvents = [];
    for (const n of ["pointerdown", "pointerup", "lostpointercapture", "input"])
      document.addEventListener(
        n,
        (e) => {
          if (
            !["skip", "typing", "use", "select", "keyboard"].includes(
              e.target.id,
            )
          )
            return;
          window.inputEvents.push({
            type: e.type,
            target: e.target.id,
            source: e.pointerType || e.inputType,
            trusted: e.isTrusted,
            time: performance.now(),
          });
        },
        true,
      );
  });
  const page = await c.newPage(),
    cdp = await c.newCDPSession(page);
  const result = {
    browser: await browser.version(),
    touch: "Chromium CDP touch input on a mobile-emulated viewport",
    keyboard: "CDP Input.insertText through the focused mobile text input",
    controller: "Page-scoped navigator.getGamepads standard-mapping fixture",
    errors: [],
  };
  const expect = (cond, message) => {
    if (!cond) throw Error(message);
  };
  page.on("pageerror", (e) => result.errors.push(String(e)));
  const snap = (id) => page.screenshot({ path: out + "/" + id + ".png" });
  const state = () =>
    page.evaluate(() => ({
      scene: alexDiagnostics.scene,
      frame: alexDiagnostics.traces.at(-1),
      skip: !document.querySelector("#skip").hidden,
      progress:
        parseInt(
          document.querySelector("#skip").style.getPropertyValue("--held"),
        ) || 0,
    }));
  async function press(id) {
    const box = await page.locator(id).boundingBox();
    expect(box, id + " has no touch target");
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        {
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
          radiusX: 2,
          radiusY: 2,
          force: 1,
          id: 1,
        },
      ],
    });
  }
  async function release() {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  }
  const touch = async (id, holdMs = 150) => {
    await press(id);
    await page.waitForTimeout(holdMs);
    await release();
  };
  const wait = async (f, timeout = 90000) =>
    page.waitForFunction(f, undefined, { timeout });
  await page.goto(base + "?debug");
  await page.locator(".language").filter({ hasText: "Français" }).tap();
  result.chooser = await page.evaluate(() => ({
    locale: document.documentElement.lang,
    selected: document.querySelector("input:checked").value,
    play: document.querySelector("#play").textContent.trim(),
    coarse: matchMedia("(pointer:coarse)").matches,
  }));
  expect(
    result.chooser.selected === "fr" && result.chooser.coarse,
    "Touch choice did not select French",
  );
  await snap("chooser");
  await page.locator("#play").tap();
  await wait(() => document.querySelector("video").currentTime > 0.18);
  result.label = await page.locator("#skip").textContent();
  expect(result.label.includes("Maintenir pour passer"), "Localized Skip");
  await press("#skip");
  await page.waitForTimeout(520);
  result.partial = (await state()).progress;
  expect(
    result.partial >= 10 && result.partial < 80,
    "Partial touch hold " + result.partial,
  );
  await snap("partial-hold");
  await release();
  await page.waitForTimeout(110);
  result.released = await state();
  expect(
    result.released.progress === 0 &&
      result.released.skip &&
      !result.released.scene,
    "Touch release cancelled hold",
  );
  await press("#skip");
  await page.waitForTimeout(2150);
  await release();
  await wait(() =>
    alexDiagnostics.traces.some(
      (f) => f.scene === "bkgd" && f.state === 9 && f.native?.[4846080] > 30,
    ),
  );
  result.menu = await state();
  await snap("menu");
  const w = page.workers()[0];
  result.enumeratedGamepads = await w.evaluate(
    () =>
      [...alex.m.objects.values()].filter((o) => o.kind === "joystick").length,
  );
  expect(
    result.enumeratedGamepads === 1,
    "Early native enumeration missed hot-pluggable gamepad",
  );
  await w.evaluate(() => {
    const m = alex.m,
      id = m.thunkNames.indexOf("IDirectInputDeviceA::GetDeviceState"),
      previous = m.thunks[id];
    self.padReads = [];
    m.thunks[id] = function (esp, ...regs) {
      const value = previous(esp, ...regs);
      if (m.objects.get(m.u32[(esp + 4) >>> 2])?.kind === "joystick") {
        const data = m.u32[(esp + 12) >>> 2];
        const sample = {
          returnTo: m.u32[esp >>> 2].toString(16),
          button: m.u8[data + 48 + 7],
          x: m.view.getInt32(data, true),
          y: m.view.getInt32(data + 4, true),
        };
        if (
          padReads.at(-1)?.button !== sample.button ||
          padReads.at(-1)?.x !== sample.x
        )
          padReads.push(sample);
      }
      return value;
    };
  });
  await page.evaluate(() => {
    connectTestPad(true);
    testPad(7, true);
    navigator.getGamepads()[0].axes[0] = 0.5;
  });
  await page.waitForTimeout(500);
  await page.evaluate(() => connectTestPad(false));
  await page.waitForTimeout(500);
  result.nativeControllerReads = await w.evaluate(() => padReads);
  expect(
    result.nativeControllerReads.some((r) => r.button === 128) &&
      result.nativeControllerReads.at(-1)?.button === 0,
    "No native button press or release after disconnection: " +
      JSON.stringify(result.nativeControllerReads),
  );
  await page.evaluate(() => {
    testPad(7, false);
    connectTestPad(true);
    navigator.getGamepads()[0].axes[0] = 0;
  });
  await touch("#use");
  await wait(() => alexDiagnostics.traces.at(-1)?.editing === true, 12000);
  await page.locator("#keyboard").tap();
  expect(
    await page
      .locator("#typing")
      .evaluate((el) => el === document.activeElement),
    "Mobile name field did not focus",
  );
  await cdp.send("Input.insertText", { text: "rémi" });
  await wait(() => alexDiagnostics.traces.at(-1)?.name === "rémi", 10000);
  result.name = (await state()).frame.name;
  await snap("notebook");
  await touch("#use");
  await wait(() => alexDiagnostics.scene === "env_intro");
  await wait(() => !document.querySelector("#skip").hidden);
  await page.evaluate(() => testPad(2, true));
  await page.waitForTimeout(700);
  result.controllerPartial = (await state()).progress;
  expect(
    result.controllerPartial > 10 && result.controllerPartial < 85,
    "Controller X/Square progress",
  );
  await snap("controller-hold");
  await page.waitForTimeout(1600);
  await wait(() => alexDiagnostics.scene === "envir_maison_lac");
  result.latched = await state();
  result.inputDuringTransition = await w.evaluate(() => ({
    faceButton: !!alex.h.gamepad?.buttons?.[2],
    enter: alex.h.keys[28],
    space: alex.h.keys[57],
    scene: alex.h.lastFrame?.scene,
  }));
  expect(
    !result.inputDuringTransition.faceButton &&
      !result.inputDuringTransition.enter &&
      !result.inputDuringTransition.space,
    "Held skip leaked into play",
  );
  await page.evaluate(() => testPad(2, false));
  await page.waitForTimeout(800);
  expect((await state()).progress === 0, "New scene inherited held progress");
  result.events = await page.evaluate(() => window.inputEvents);
  expect(
    result.events
      .filter((e) => e.type === "pointerdown")
      .every((e) => e.source === "touch" && e.trusted),
    "Synthetic DOM pointer event",
  );
  result.errors.push(...(await page.evaluate(() => alexDiagnostics.errors)));
  expect(!result.errors.length, result.errors.join("\n"));
  await fs.writeFile(
    out + "/checks.json",
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(result.chooser, result.name, result.inputDuringTransition);
} finally {
  await browser.close();
}
