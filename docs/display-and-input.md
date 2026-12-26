# DirectDraw, Direct3D and DirectInput

The original retail `Alex_D3D.exe` uses DirectDraw4 surfaces, a Direct3D3 HAL and a Device3. Its GLI engine transforms and clips world geometry before submitting 32-byte transformed vertices. The browser maps the original COM vtables to WebGL 2 and forwards mouse and keyboard state through DirectInput. The ABI, six draw sites, capability structures and guest input formats are listed in the [binary reference](../evidence/analysis/directx.md). The implementation lives in [directx.js](../source/host/directx.js) and [d3d.js](../source/render/d3d.js).

Native texture objects retain their original format, pitch, color key, palette and attached mip surfaces. A Direct3D texture load copies each level and the GPU uses the MAG, MIN and MIP filters and address modes selected by the native program. RGBA5551/4444 conversion interprets the original DirectDraw channel masks. The native 565 path uploads packed pixels. Texture versions invalidate converted copies on a write. Opaque native frame clears, DirectDraw background blits, transformed triangles and native text are composed in submission order. Releasing a diagnostic device context only commits pixels actually written by TextOutA.

## Viewport and previews

Guest screen surfaces retain their original dimensions and pitch. The host chooses one physical backing size from CSS dimensions, DPR and display settings. RGBA8 and DEPTH_COMPONENT24 renderbuffer sample counts must both include the requested level. A resolve blit presents the resulting image to the retained WebGL front buffer. The runtime rebuilds these resources when the size or effective sample count changes.

In playable areas, a resize changes the input field of view of the original mode-103 camera when the GLI projection and clipping planes are calculated, at 0x470fa9. The original value is restored after the instruction at 0x470fac. The scene fills the viewport using a uniform scale. At 0x471350 and 0x4716b0 the original sprite routines keep HUD elements within a centered 4:3 area. Pointer coordinates map back into the same authored rectangle. The title menu uses the same native projection and keeps its signs and localized labels aligned. It opens the view up to 32:9, where the edge of the original farm terrain approaches the camera frame. Beyond that width the scene is centered. The renderer extends the original cloud texture behind the title scenery. The new-game notebook fits the complete page and fills the margins with grass sampled from its original bitmap. Painted pages retain their centered artwork and extend the background into extra space. Prerecorded video keeps its authored framing.

The story intro draws a centered 640 × 360 picture within its 640 × 480 DirectDraw surface. In landscape the compositor fits that entire picture to the viewport. At 4:3 the original mattes remain visible. At 16:9 the story fills the screen. In portrait the native camera shows additional scenery above and below the shot while retaining its full width. Only the story mattes, dream vignette and fades move to the new picture edges. The lettering and controls keep their original proportions. Rotating back restores the landscape framing. [Build-time translation](../tools/recomp/alex_display.py) · [Original camera and save analysis](../evidence/analysis/display.md)

On a portrait touchscreen, tapping Play requests fullscreen for the entire page so the Skip and display controls remain available during the logo and story. The prerecorded logo retains its aspect ratio. The fullscreen button still works in either orientation. If the browser denies the request, playback continues in the available viewport.

When native code locks the rendered surface, the GPU copies the centered 4:3 image into a target the size of the original DirectDraw surface, flips the scanlines and returns them in the requested guest pixel format. The original scaler at 0x46e910 then sees the same bounded input width at any browser output size. The original save-slot caller at 0x409147 requests a 79 × 61 image. Its callee at 0x4103c0 adds a two-pixel border dimension, converts the result to RGB565 and writes two 32-bit dimensions followed by 81 × 63 little-endian pixel words. The separate extras writer at 0x4450b0 requests a 256 × 192 RGB preview.

## Checks

From the project directory, `node tools/checks/directx.mjs` initializes native DirectInput and DirectDraw through the translated executable. It checks both the Direct3D3 device and Device2 alias, enumerates supported formats, sends a transformed triangle through the guest Device3 vtable and samples its pixels with MSAA off and with MSAA enabled. A representative mode-103 camera record from the original lake exercises a round trip through the native projection code and its culling planes. [Recorded result](../evidence/browser/directx.json)

In an English browser session at the lake, the same native camera address remained active across 640 × 480, 800 × 360 and 440 × 660. The coordinate center remained (320, 240). Selecting 125% scale and 4× MSAA at 440 × 660 produced a 550 × 825 framebuffer. At 800 × 360 the same settings produced 1000 × 450. [Settings and measured output sizes](../evidence/browser/display/display.json) · [Wide viewport](../evidence/browser/display/wide.png) · [Portrait viewport](../evidence/browser/display/narrow.png) · [Settings panel](../evidence/browser/display/settings-panel.png)


The resized session completed the Oscar and ball sequence, closed the farm book and used an arrow when the original verification actor requested movement. Its native save produced an 81 × 63 thumbnail containing 1,300 distinct RGB565 colors. The centered image shows Alex facing the pond, dock, trees and fence. Reloading the browser showed the chooser again. The notebook displayed the saved slot, and selecting it reopened the lake in motor state 9. [Captured frame](../evidence/browser/display/gameplay-pre-save.png) · [Decoded save image](../evidence/browser/display/native-save-thumbnail.png) · [Thumbnail dimensions and hash](../evidence/browser/display/save-thumbnail.json) · [Original notebook showing the save](../evidence/browser/display/save-slot-preview.png) · [Reload trace](../evidence/browser/display/reopened-slot.json)

## Touch and controller input

`node tools/checks/mobile-input.mjs` runs the French launcher and original game in desktop Chromium with an 800 × 360 CSS viewport, DPR 2 and touch emulation. In the v1.0.0 input trace, trusted browser touch events selected Français, opened Jouer and held the localized skip control to 26%. Releasing it reset the progress while the movie continued. A second full hold reached the menu. The touch action opened the original notebook, and text insertion through the focused mobile keyboard field put `rémi` into the native name buffer. The keyboard's OS-level visual appearance was untested. [Input trace](../evidence/browser/mobile-input/checks.json) · [Touch hold](../evidence/browser/mobile-input/partial-hold.png) · [Named notebook](../evidence/browser/mobile-input/notebook.png)

A page-scoped standard Gamepad API fixture supplied axis and button changes. The worker exposes a neutral joystick to the retail executable at startup because retail enumeration happens once. The test connected the simulated pad after the main menu loaded. The engine's translated 80-byte DirectInput polling call returned to 0x49b813 with a pressed button and an axis value of 49,151. Disconnecting returned the button to zero and the axis to its midpoint of 32,768. In the v1.0.0 reference run, holding X/Square after reconnecting skipped the French introduction. The original lake resumed with no held face, Enter or Space input. This check used a simulated controller and touch device. [Native poll and transition trace](../evidence/browser/mobile-input/checks.json)

In v1.0.1, a single trusted touch skipped the startup logo before its first frame in the French mobile check. Pressing controller X/Square skipped the introduction. Keeping it down through the lake transition consumed the original press, and releasing and pressing again skipped the lakeside conversation. The worker recorded no held face, Enter or Space input at the transition. [First-view touch and controller results](../evidence/browser/instant-skip/v1.0.1.json)

## Mobile input and rendering in v1.0.7

The touch pad follows each finger as it moves between directions. Fingers and physical keys hold independent controls. Tap edges that fall between game updates stay available for the next original DirectInput keyboard poll. Opening settings or losing focus clears captured input. The mobile name field mirrors the original notebook, including the game's character and width limits. Replacing or pasting text uses the original editing routines before the game accepts the name.

The browser normally runs the engine in a dedicated worker. On browsers that provide WebGL 2 only on the page, the game opens a fresh same-origin frame and draws to the visible canvas there. Both paths use the same compiled engine, renderer, edition packs and IndexedDB saves. Closing the language session discards its worker or frame.

[Mobile regression results](../evidence/browser/bugfixes/v1.0.7.json) · [Touch check](../tools/checks/mobile-touch.mjs) · [Phone layout check](../tools/checks/mobile-layout.mjs) · [Audio interruption check](../tools/checks/mobile-audio.mjs) · [Page rendering check](../tools/checks/window-graphics.mjs)

## Round mobile stick in v1.0.8

The fixed base sits in the lower left. Dragging its knob past the central 12% of the radius drives the original DirectInput joystick. Alex's engine tests each X and Y axis against half its range. The touch input crosses those thresholds for gentle pushes in the same directions that a full push would select. Walking, backing up, turning and navigating the notebook use the game's own controls. Holding the stick near the rim or dragging beyond it keeps the knob within the base.

A single finger owns the stick until it lifts or loses capture. A second finger can press an action, and physical controller buttons remain available. Releasing the stick restores any physical controller input. A scene change, rotation, opening settings or losing focus also centers it. [In-game screenshot](../evidence/browser/bugfixes/v1.0.8-stick.webp) · [Touch measurements](../evidence/browser/bugfixes/v1.0.8.json)

## Contextual mobile buttons in v1.0.9

**Skip** appears during a spoken line alongside the current actions. Tap it, press E, or click the right stick (R3). F2 takes over for E while typing a name. X/Square also skips cinematics, menu speech outside name entry and farm-book explanations when Select is unavailable. X/Square still deletes a letter during name entry and selects destinations on travel pages. Release the control before skipping another line. A travel question remains open after its voice stops.

The title screen offers the stick and OK. The notebook adds Back, shows the keyboard during name entry and hides the stick while naming the first profile. The pause menu restores navigation and OK. The toolbar remains reachable independently. During a cinematic, Skip is the only game action.

The browser reads the current native menu state and observes the original script interpreter's button tests. Input names identify the same actions across editions even when the record offsets differ. The six guided Oscar prompts each show one control. The farm book checks its page links, its running script and the enabled inputs before revealing controls. A touch that loses its action releases its held key or stick, and queued taps for that action expire.

The book closes by repeatedly checking completion of the exit sound at `0x40dab0`. The destination confirmation also polls inside the input handler. Both loops bypass the regular frame wait. The scheduler now yields before the frame thread acquires the status mutex so the other native threads and browser input can run.

Run the checks against a served build with `node tools/checks/mobile-layout.mjs`, `node tools/checks/mobile-input.mjs` and `node tools/checks/mobile-touch.mjs`. The commands `node tools/checks/mobile-activity.mjs Labyrinth` and `node tools/checks/mobile-activity.mjs Course` use isolated starting maps to check movement in the maze and the inactive race start. [Results](../evidence/browser/bugfixes/v1.0.9.json)

## Farm book controller input in v1.0.10

The book checked Close before Select, and both actions used A/Cross. On entering the book, the host checks the live `InventorySelect` binding and changes its controller button to X/Square, the same button used for Space during play. A/Cross still opens and closes the book. The keyboard bindings and the game's travel restrictions stay in place.

At the early lake checkpoint, the first book tutorial allows browsing. Close the book, wait for movement to resume and open it again. After listening to or skipping the second explanation, turn to a destination with the left stick and press X/Square. Move left to choose Yes and press Y/Triangle or RB/R1 to travel.

Run `node tools/checks/controller-book.mjs` against a served build. Use `ALEX_LOCALE=nl` to repeat the English check in Dutch. The check loads the lake save in an isolated browser profile, then uses a simulated standard controller to test both tutorials, cancel a trip, travel to the Labyrinth and walk after arrival. [Controller results](../evidence/browser/bugfixes/v1.0.10.json)

## Controller, touch and full-screen effects in v1.0.11

Standard D-pad directions replace the corresponding joystick axes while held. The controller keyboard sends edits through the same notebook input path as the touch keyboard. Its keys come from the character list for the running edition. The language chooser, toolbar and display dialog consume their own controller presses before gameplay sees them.

Several activities use keyboard-only checks. In a playable area the DirectInput keyboard poll also reports Space for X/Square, Enter for Y/Triangle or RB/R1, Escape for B/Circle and left Ctrl for RT/R2. This leaves real keyboard and touch state independent. The touch overlay now observes press and release checks, including brake and steering tests in the horse race. It shows Take for the separate Ctrl check and OK or Use for an enabled construction confirmation. Some construction scripts confirm automatically. The cow-gate script has a Ctrl check, but its reachability in normal play remains unverified.

Screen-wide fades and wipes use the current framebuffer dimensions even when the game submits them in several triangles. Ordinary HUD geometry retains its scale. A full DirectDraw page uses the original artwork at a uniform scale, with a softened continuation of its edges in the margins. The save notebook keeps its grass surround. DirectDraw loading pages no longer inherit the story camera's crop. Save previews and pointer coordinates still use the original page layout.

[Measured results](../evidence/browser/bugfixes/v1.0.11.json) · [Controller and loading-page check](../tools/checks/controller-name.mjs) · [Activity input checks](../tools/checks/touch-action-coverage.mjs) · [Viewport checks](../tools/checks/viewport-effects.mjs)

## Late-game controls in v1.0.12

At a construction sign, use Select to open the difficulty choice, then confirm. Press Select near a part to pick it up and again near the matching wall or roof to place it. On a controller these actions use X/Square and confirmation uses Y/Triangle or RB/R1. In the horse race, steer left or right and pull back to brake. Release to accelerate. B/Circle or touch Back leaves the attempt and returns to the difficulty choice. Press Back again to leave the activity.

The native difficulty selector reads Escape separately from its joystick confirmation. The browser supplies that key from B/Circle and consumes the press through release so returning to movement cannot also open Pause. Both the pause and difficulty screens still render the live world behind the menu. The browser keeps the expanded camera there and fits the original menu graphics separately.

### Repeating the checks

Run the local server and set `ALEX_URL` if it uses a different address from `http://127.0.0.1:4197/playmobil_alex/`. Each run uses a fresh English profile in Chromium. The [shared setup](../tools/checks/late-gameplay.mjs) changes the initial map in that browser's private storage. The cow check also marks the barn built at entry. Neither setup alters the player's saves. The tests read the running game's positions, selections and results and drive the controls through the browser's Gamepad API or touch events.

| Check | Command |
| --- | --- |
| Barn, stable and chicken coop with both inputs | `node tools/checks/late-construction.mjs` |
| Build the whole chicken coop | `node tools/checks/late-construction.mjs env_poulailler controller --finish` |
| Race controls, braking, replay and exit | `node tools/checks/late-race.mjs controller` |
| Race to a result and return to the stables | `node tools/checks/late-race.mjs controller --finish` |
| Feed a cow and return to the farm | `node tools/checks/late-other.mjs controller` |

Replace `controller` with `touch` for the corresponding touchscreen check. The first command runs both. Screenshots stay in the local `work/` directory. [Measured results](../evidence/browser/bugfixes/v1.0.12.json)

The full construction run covered all five chicken-coop parts through the award book. The other sites covered pickup, transport, placement and exit, with a rejected part and retry at the barn. The cow gate opened automatically on the built-barn route. That route never asked for the separate Take action. The checks did not cover a full story playthrough, every difficulty, or physical phones and gamepads.
