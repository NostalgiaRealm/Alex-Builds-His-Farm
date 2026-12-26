import fs from "node:fs/promises";
import { chromium } from "playwright";
import { expectTouchContext } from "./touch-context.mjs";
const out = process.env.ALEX_CHECK_OUT || "evidence/browser/mobile-input";
const base = new URL(process.env.ALEX_URL || "http://127.0.0.1:4197/playmobil_alex/");
if (!base.pathname.endsWith("/")) base.pathname += "/";
base.searchParams.set("debug","");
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
    window.skipRequests = [];
    window.dialogueRequests = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(message, ...rest) {
      if (message.kind === "dialogueSkip") window.dialogueRequests.push(message.token);
      if (message.kind === "skip")
        window.skipRequests.push({token:message.token, at:performance.now()});
      return post.call(this, message, ...rest);
    };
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
    contexts: {},
    errors: [],
  };
  async function context(name, expected) {
    result.contexts[name] = await expectTouchContext(page, name, expected);
  }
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
  const wait = async (f, timeout = 90000) =>
    page.waitForFunction(f, undefined, { timeout });
  await page.goto(base.href);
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
  await context("languageChooser", []);
  await snap("chooser");
  await page.locator("#play").tap();
  await page.locator("#skip").waitFor({state:"visible"});
  await context("startupMovie", ["skip"]);
  result.logoSecondsBeforeSkip=await page.locator("video").evaluate(video=>video.currentTime);
  result.label = await page.locator("#skip").textContent();
  expect(result.label.includes("Passer"), "Localized instant Skip");
  await page.locator("#skip").tap();
  await page.locator("video").waitFor({state:"hidden",timeout:1000});
  await wait(() =>
    alexDiagnostics.traces.some(
      (f) => f.scene === "bkgd" && f.state === 9 && f.native?.[4846080] > 30,
    ),
  );
  await context("title", ["stick","use"]);
  result.menu = await state();
  await snap("menu");
  const w = page.workers()[0];
  const settings = await page.locator("#settings").boundingBox();
  await page.mouse.move(400,180);await page.mouse.down();
  result.mouseDrag = {pressed:await w.evaluate(()=>alex.h.mouse.buttons)};
  await page.mouse.move(settings.x+settings.width/2,settings.y+settings.height/2,{steps:10});
  await page.mouse.up();
  result.mouseDrag.released = await w.evaluate(()=>alex.h.mouse.buttons);
  expect(result.mouseDrag.pressed===1 && result.mouseDrag.released===0,
    "Mouse drag stayed pressed after releasing over the toolbar");
  // Gameplay buttons are sampled by the translated engine. Let it see the
  // action for several native frames even on a software-rendered test machine.
  const touchUse = async () => {
    await press("#use");
    try {
      await w.evaluate(async () => {
        const start = alex.h.frameNumber;
        const deadline = performance.now() + 4000;
        while (alex.h.frameNumber - start < 3 && performance.now() < deadline)
          await new Promise(resolve => setTimeout(resolve, 25));
        if (alex.h.frameNumber - start < 3) throw Error("Native input polling stalled");
      });
    } finally { await release(); }
  };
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
    // Sample an off-center value inside the menu's dead zone so the test
    // leaves Jouer selected before the touchscreen opens the notebook.
    navigator.getGamepads()[0].axes[0] = 1 / 32;
  });
  await page.waitForTimeout(500);
  await page.evaluate(() => connectTestPad(false));
  await page.waitForTimeout(500);
  result.nativeControllerReads = await w.evaluate(() => padReads);
  expect(
    result.nativeControllerReads.some((r) => r.button === 128 && r.x > 32768) &&
      result.nativeControllerReads.at(-1)?.button === 0 &&
      result.nativeControllerReads.at(-1)?.x === 32768,
    "No native button press or release after disconnection: " +
      JSON.stringify(result.nativeControllerReads),
  );
  await page.evaluate(() => {
    testPad(7, false);
    connectTestPad(true);
    navigator.getGamepads()[0].axes[0] = 0;
  });
  await page.locator("#settings").tap();
  await context("displaySettings", []);
  await page.evaluate(()=>{testPad(7,true);navigator.getGamepads()[0].axes[0]=1/32;});
  await page.waitForTimeout(300);
  result.controllerWithSettings = await w.evaluate(()=>padReads.at(-1));
  expect(result.controllerWithSettings.button===0 && result.controllerWithSettings.x===32768,
    "Settings passed controller input to the native menu");
  await page.locator("#cancel").tap();
  await page.waitForTimeout(200);
  result.controllerAfterSettings = await w.evaluate(()=>padReads.at(-1));
  expect(result.controllerAfterSettings.button===0 && result.controllerAfterSettings.x>32768,
    "Controller resumed with the button held through the dialog");
  await page.evaluate(()=>{testPad(7,false);navigator.getGamepads()[0].axes[0]=0;});
  expect(await page.locator("#settings").evaluate(el=>el===document.activeElement),
    "Closing Settings did not return focus to its toolbar button");
  await page.keyboard.press("Enter");
  await page.locator("#panel").waitFor({state:"visible",timeout:2000});
  await page.keyboard.press("Escape");
  await page.locator("#panel").waitFor({state:"hidden",timeout:2000});
  await page.keyboard.press("Space");
  await page.locator("#panel").waitFor({state:"visible",timeout:2000});
  await page.locator("#cancel").tap();
  await touchUse();
  await wait(() => alexDiagnostics.traces.at(-1)?.editing === true, 12000);
  await context("nameEntry", ["keyboard","use","escape","skip"]);
  const dialogue = page.locator("#player:not(.cinematic) #skip");
  expect(await dialogue.getAttribute("aria-keyshortcuts")==="F2","The notebook must reserve E for typing");
  await page.keyboard.press("F2");
  await dialogue.waitFor({state:"hidden",timeout:2000});
  await context("afterNamePrompt", ["keyboard","use","escape"]);
  await page.keyboard.down("ArrowLeft");
  await page.locator("#keyboard").tap();
  await page.keyboard.up("ArrowLeft");
  result.leftKeyAfterFocusChange=await w.evaluate(()=>alex.h.keys[203]);
  expect(result.leftKeyAfterFocusChange===0,"Opening the name field swallowed the native key release");
  expect(
    await page
      .locator("#typing")
      .evaluate((el) => el === document.activeElement),
    "Mobile name field did not focus",
  );
  await cdp.send("Input.imeSetComposition",{text:"re",selectionStart:2,selectionEnd:2});
  await page.waitForTimeout(650);
  result.provisionalName = await w.evaluate(()=>alex.m.cstr(0x5e1c48));
  expect(result.provisionalName==="" && await page.locator("#typing").inputValue()==="re",
    "The notebook stored provisional keyboard composition");
  await cdp.send("Input.insertText", { text: "ré" });
  await wait(() => alexDiagnostics.traces.at(-1)?.name === "ré",10000);
  await cdp.send("Input.insertText", { text: "mi" });
  await wait(() => alexDiagnostics.traces.at(-1)?.name === "rémi", 10000);
  result.name = (await state()).frame.name;
  await snap("notebook");
  // Android IMEs can delete through a browser editing command with key 229,
  // without dispatching a key named Backspace. Keep the real caret at the end.
  result.mobileNameCaret=await page.locator("#typing").evaluate(el=>[el.value,el.selectionStart,el.selectionEnd]);
  expect(JSON.stringify(result.mobileNameCaret)===JSON.stringify(["rémi",4,4]),"Mobile editor lost the native name or caret");
  await cdp.send("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"Unidentified",windowsVirtualKeyCode:229,commands:["deleteBackward"]});
  await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Unidentified",windowsVirtualKeyCode:229});
  await wait(()=>alexDiagnostics.traces.at(-1)?.name==="rém",10000);
  result.mobileNameAfterDelete=await page.locator("#typing").inputValue();
  expect(result.mobileNameAfterDelete==="rém","Software Backspace failed to update the notebook");
  await page.locator("#typing").evaluate(el=>el.select());
  await cdp.send("Input.insertText",{text:"lucie"});
  await wait(()=>alexDiagnostics.traces.at(-1)?.name==="lucie",10000);
  result.mobileNameAfterReplacement=await page.locator("#typing").inputValue();
  await page.locator("#typing").evaluate(el=>el.select());
  await cdp.send("Input.insertText",{text:"nathalie"});
  await page.locator("#use").tap();
  await wait(() => alexDiagnostics.scene === "env_intro");
  result.acceptedName=await w.evaluate(()=>alex.m.cstr(0x5e1c48));
  expect(result.acceptedName==="nathalie#1","Use accepted a partial software-keyboard name");
  expect(await page.locator("#typing").evaluate(el=>el!==document.activeElement),
    "Leaving the notebook kept the software keyboard open");
  await wait(() => !document.querySelector("#skip").hidden);
  await context("intro", ["skip"]);
  const pressedAt = await page.evaluate(() => {
    testPad(2, true);
    return performance.now();
  });
  await wait(() => window.skipRequests.length > 0, 1000);
  result.controllerResponseMs = await page.evaluate(at =>
    Math.round(window.skipRequests[0].at-at), pressedAt);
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
  // Keep the same physical press through the transition. When the family
  // conversation becomes skippable it must still be waiting for another press.
  await wait(() => !document.querySelector("#skip").hidden);
  await context("familyConversation", ["skip"]);
  await page.waitForTimeout(220);
  expect(await page.evaluate(()=>window.skipRequests.length===1), "Gamepad skipped two scenes with one press");
  await page.evaluate(() => testPad(2, false));
  await page.waitForTimeout(100);
  await page.evaluate(() => testPad(2, true));
  await wait(() => window.skipRequests.length === 2, 1000);
  await page.evaluate(() => testPad(2, false));
  // The family sequence ends at the original Oscar selection. A short
  // touch on Select must reach that input wait and start his next line.
  async function waitForPrompt(pc) {
    await w.evaluate(async pc => {
      const word = p => alex.m.u32[p >>> 2];
      const base = word(word(0x7f8560 + 17 * 4) + 16), director = base + 0x17da0;
      const until = performance.now() + 20000;
      while (word(director + 4) !== base + pc || !alex.m.u8[director + 0x21]) {
        if (performance.now() > until) throw Error("The native lake tutorial missed prompt " + pc.toString(16));
        await new Promise(resolve => setTimeout(resolve, 16));
      }
    }, pc);
  }
  await waitForPrompt(0x13f28);
  await context("chooseOscar", ["select"]);
  await page.locator("#select").tap();
  await wait(() => alexDiagnostics.reads.some(read => read.path.toLowerCase().includes("alxxxx07.mpu")), 10000);
  result.oscarSelection = await page.evaluate(() =>
    alexDiagnostics.reads.find(read => read.path.toLowerCase().includes("alxxxx07.mpu")).path);
  // The retail tutorial alternates between selecting a partner or trick and
  // using it. Each fresh Skip advances only to the next original input wait.
  for (const [pc, button] of [[0x143b8,"use"],[0x1561c,"select"],[0x15a74,"select"],[0x15f1c,"use"]]) {
    await page.locator("#skip").tap({timeout:15000});
    await waitForPrompt(pc);
    await context("prompt" + pc.toString(16), [button]);
    if (pc === 0x143b8) {
      // The action becomes unavailable while this finger is still on it.
      await press("#use");
      try {
        await page.locator("#use").waitFor({state:"hidden",timeout:4000});
        expect(await w.evaluate(() => alex.h.keys[28]) === 0,
          "The hidden Use button kept the native key pressed");
      } finally { await release(); }
    } else await page.locator("#" + button).tap();
  }
  // The original book runs a guided tour during the lesson, then closes
  // automatically. The remaining dialogue ends at the movement prompt.
  await page.locator("#skip").tap({timeout:15000});
  await wait(() => alexDiagnostics.traces.at(-1)?.state === 41, 25000);
  await context("guidedBook", ["skip"]);
  await dialogue.tap({timeout:3000});
  await page.locator("#player.cinematic #skip").tap({timeout:10000});
  result.dialogueRequests = await page.evaluate(() => window.dialogueRequests);
  expect(result.dialogueRequests.some(t=>t.startsWith("book-")), "Missing guided book skip");
  await waitForPrompt(0x17b38);
  await context("learnToWalk", ["stick"]);
  result.skipRequests = await page.evaluate(() => window.skipRequests);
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
