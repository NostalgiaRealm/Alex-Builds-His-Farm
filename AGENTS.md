# Alex Builds His Farm

This Playmobil game runs at `/playmobil_alex/` from four retail CDs. One browser launcher presents six languages. Each selection loads its original data and speech, and saves are scoped to that language. The build recompiles the retail Windows engine and sound DLLs to WebAssembly. Their original game loop, OpenSpace scripts and audio mixer run during play.

## Public source builds and independent hosting

For each release, verify a fresh clone of the public GitHub tag can build a playable browser export and personal Windows, Linux and macOS packages using its documented public inputs. Keep the GitLab mirror equivalent. Include the required runtime assets, dependency locks, packaging configuration and restoration steps. Check large inputs by hash. Document any missing public inputs or unverified platforms. Keep personal packaging independent of maintainer credentials, signing and upload steps.

Document how to serve the complete browser export on a separate website. Record the output directory, base path and required MIME types, HTTPS, ranges, headers and cache settings. Test the export from a separate origin with a clean profile through a real gameplay action with sound and save/reopen where supported. Verify the same files are served without depending on the maintainer’s site or original CD. Link the build commands, hosting steps and evidence from README.md and the release notes. [Shared porting rule](/home/rick/Documents/Work/Ports/preferences/source-builds-and-self-hosting.md)

## Standing rules for port changes

Fix every bug you find in the port, including defects inherited from the original game. Correct behavior takes priority over reproducing a native bug. Cover visual glitches, audio, video and synchronization problems, input, gameplay, saves, crashes, deadlocks and softlocks. Preserve intended mechanics and keep the original files unchanged.

Record every difference you find between the original and the port in the parity report, even outside planned tests. Describe both behaviors, the affected edition and platform, the player impact and the reason if known. Include intentional changes, additions, omissions, fixes to original bugs and unresolved discrepancies. Link existing evidence, flag uncertain comparisons and update the status after fixes and retests. For each bug, include reproduction steps, the intended outcome and the verified fix. Add a regression check and replay the failing path through the next milestone, including save and reload where applicable. Verify that play can continue. Keep unresolved defects open even when the original has the same problem.

### Testing scope

[The shared testing rule](/home/rick/Documents/Work/Ports/preferences/functional-parity.md) (Rick, 2026-12-20) decides how much testing this port needs and overrides older requests for full functional parity, including the case groups in [the parity report](docs/functional-parity.md). A change or release is done when no known crash, hang, softlock or progression blocker is open and these pass:

- **Shared layers:** the [focused checks](tools/checks/) below for loading and pack reads, rendering, audio, input, saves and settings.
- **Representative activity:** the lakeside tutorial (`envir_maison_lac`) in one language from a fresh profile with real inputs: intro, Oscar on the board, ball thrown, farm book. Save through Pause → Main Menu, relaunch and check progress and settings.
- **Smoke test:** the other five languages to the lake with their own speech and save slot, and farm-book travel to the other locations where cheap.
- **Configurations:** Playwright Chromium, Firefox and WebKit; Android Chrome (touch, both orientations, resize during play); fullscreen and resize; the cogwheel at representative scale stops and each MSAA level. Desktop packages only if the release has them.
- **Website releases:** the upgrade below and the local request-limit test. **Memory and speed:** heap headroom at the heaviest transition and the slow Android CPU check on the lake.

Not required: every construction stage, activity, race outcome, ending or edition played through, a case per group, long campaign jobs. Deeper testing only when Rick asks. README and release notes state plainly what was tested; never claim full parity.

### In-game settings for 3D play

- Put all applicable gameplay and graphics settings added by the port in one in-game cogwheel menu. Press **F9** to hide or show the cogwheel once per press. Ignore key repeat and consume the key so gameplay gets no stray action. A hidden cogwheel must stop intercepting input. Let players open settings and restore the cogwheel with touch or a controller without a keyboard.
- Offer Auto/native and preset rendering resolutions, a **0.25× to 5× render-scale slider in 0.25× steps** (20 stops including 0.75×), and independent **MSAA Off, 2×, 4× and 8×**. At the default 1×, use the viewport size times device pixel ratio for Auto, or the selected preset at the current aspect ratio. Scale both internal 3D dimensions. Render above native and downsample to the viewport while keeping the HUD, text and input coordinates aligned.
- Apply and remember choices without losing progress. Show the effective resolution, scale and sample count. Explain unsupported combinations and keep a working configuration if allocation fails. Test a representative set of stops, each MSAA level, F9 visibility, touch and controller access, live resize, rotation, fullscreen and relaunch.

### Website upgrades for returning players and open tabs

Before publication, rehearse the upgrade from the previous release on the same HTTPS origin and release URLs. Simulate an update locally for a first release. Use separate disposable persistent browser profiles with real HTTP and disk caching. Protect real saves. Test three paths on staging and again across the authorized live switch. Prepare the returning profiles and open tabs before switching. Keep local-only tasks on staging.

1. Launch the new build in a clean profile as a control.
2. Play the old build, create a guest where supported, change settings, earn progress and save. Partially cache media through gameplay. Close the browser before the switch and reopen the same profile and URL afterwards.
3. Repeat the setup in another profile. Leave the old tab and its workers running through the switch. Continue without reloading. Clearing or disabling caches, injecting saves or mocking responses alone cannot prove an upgrade.

Enter previously unvisited content, read new ranges of partially cached archives where applicable, play media, advance, save, exit and restart on the new version. Verify settings and progress. Leave the farm book open, travel to an unvisited location, trigger speech and complete a task. Check the selected language and its separate save after reopening.

In staging, change validators on byte-identical media. Record `Range`, `If-Range`, `ETag`, `Last-Modified`, status, `Content-Range` and actual transferred bytes. Verify exact `206` ranges and lengths on range hosts. Handle legitimate full `200` responses safely without mixing versions. Fail stale or mixed code or media, worker crashes, stalls, lost state and unnecessary full downloads even when play continues.

Use versioned URLs or equivalent and retain assets needed by old tabs. Preserve validators only for verified byte-identical media on independent staging copies when needed. Never reuse validators for changed bytes. Record reproducible per-version evidence, gaps, fixes and retests in `docs/functional-parity.md`. Distinguish staged results from live verification.

## Follow a change from source to browser

| Area | Where to work |
|---|---|
| Disc identity, language or a missing original file | In a fresh clone, use the [retail file manifest](tools/source-inputs/retail-files.json.gz) and [tools/prepare-source.py](tools/prepare-source.py) to match the four ISOs to their installation profiles. In the full research checkout, `original-game-decompiled/LLM_GUIDE.md` explains how to follow a path or hash through the installation maps in `original-game-decompiled/media/`. |
| Native gameplay, scripts or a mistranslated instruction | [docs/recompiler.md](docs/recompiler.md) describes the engine entry points and address maps. [tools/recomp/build.py](tools/recomp/build.py) drives translation. `original-game-decompiled/native/` and `original-game-decompiled/openspace/` hold the native and script evidence. |
| Windows services, files, saves or sound | Start at [source/host/runtime.js](source/host/runtime.js). `vfs.js` resolves edition data, `audio.js` connects the native mixer to the browser, and `cutscenes.js` handles cinematic transitions. [dialogue.js](source/host/dialogue.js) handles speech during play and [book-dialogue.js](source/host/book-dialogue.js) follows the farm book's command list. [docs/host-boundaries.md](docs/host-boundaries.md) maps host functions back to the original calls. |
| Rendering, input or language selection | [source/render/d3d.js](source/render/d3d.js) implements the Direct3D renderer. [source/web/main.js](source/web/main.js) manages the page and chooser, [worker.js](source/web/worker.js) runs the game, and `controller.js`, `locale.js` and `skip-input.js` handle controls, interface text and skip input. |
| Asset packaging and distribution | [tools/build.py](tools/build.py) runs the build and [tools/pack-assets.py](tools/pack-assets.py) packs the edition data. Regenerate `dist/` from these sources. The [source release guide](docs/source-release.md) covers byte-range serving and the native Wasm and Asyncify variants. The full research checkout also has the deployment notes in `docs/hosting.md`. |

## Build, run and check

Follow [docs/source-release.md](docs/source-release.md) on a fresh checkout. It includes the four ISO hashes, preparation command and dependencies (Python 3.11+, Capstone, Pillow, Node/npm, 7-Zip, Binaryen and FFmpeg). In this research checkout, once the prepared media and analysis inputs are in place, run from the project root:

```sh
npm run build
npm run serve
```

Open [the local game](http://127.0.0.1:4197/playmobil_alex/). For browser checks install the locked dependencies with `npm ci` and make Playwright Chromium available. With the local server running, `node tools/checks/language-audio.mjs` exercises the spoken menu after switching languages. Use the other [focused checks](tools/checks/) for the behavior you change. [docs/focused-checks.md](docs/focused-checks.md) identifies the original and browser evidence for the lakeside interaction, and [docs/mobile-performance.md](docs/mobile-performance.md) records the performance setup. For changes to touch controls or skip behavior, check [display and input](docs/display-and-input.md) and [cinematic completion](docs/cinematic-completion.md) for the controls that actually shipped.

For Android Chrome measurements, use the [device setup and repeatable runs](docs/mobile-performance.md) with a disposable loopback origin. Run `node tools/checks/renderer-stream.mjs` for the WebGL batcher and `node tools/checks/vfs-ranges.mjs` for the asset cache. Neither test needs the game server.

With the local server running, use `node tools/checks/skip-feedback.mjs` for cancellation, retries and the loading indicator. Run `node tools/checks/performance/skip-load.mjs` to compare the original menu and lake reads with the predicted pages for all six languages. After repacking assets, run that command with `--write-ranges` to regenerate [load-ranges.js](source/host/load-ranges.js), refresh the staged files with `python3 tools/build.py --stage-only` and rerun the check without the flag. The standalone `node tools/checks/vfs-preload.mjs` and `node tools/checks/clock-calibration.mjs` cover background reads and the startup clock probe.

To check speech skipping, run `node tools/checks/mobile-input.mjs`, `node tools/checks/controller-book.mjs --skip-dialogue` and `node tools/checks/late-race.mjs touch --finish --skip-dialogue`. The latter two also support natural playback by omitting `--skip-dialogue`.

For location changes, run `node tools/checks/travel.mjs` to check the destination tables and cancellation. With the game server running, `node tools/checks/performance/travel.mjs` measures eight farm-book trips. Add `--android` with the [Android setup](docs/mobile-performance.md) and a fresh loopback port to exercise Chrome on a connected test device. After regenerating the menu and lake ranges, run `node tools/checks/performance/travel-ranges.mjs --write-ranges` to refresh [travel-ranges.js](source/host/travel-ranges.js) for the new packs. Stage the build again and run that check without the flag to verify all 72 location and language combinations.

## Game-port prompts

Always include the heap checks in docs/request.txt when writing or updating a porting prompt. Determine whether the current heap can accommodate the game through its ending and whether repeated play causes live allocations to keep accumulating. Investigate and fix any leak or capacity shortfall where possible. Rerun the same checks and report measured headroom, growth over time and any remaining limits.

Keep this guide current when changing entry points, commands, language handling or file layout.
