# Alex Builds His Farm

This Playmobil game runs at `/playmobil_alex/` from four retail CDs. One browser launcher presents six languages. Each selection loads its original data and speech, and saves are scoped to that language. The build recompiles the retail Windows engine and sound DLLs to WebAssembly. Their original game loop, OpenSpace scripts and audio mixer run during play.

## Follow a change from source to browser

| Area | Where to work |
|---|---|
| Disc identity, language or a missing original file | In a fresh clone, use the [retail file manifest](tools/source-inputs/retail-files.json.gz) and [tools/prepare-source.py](tools/prepare-source.py) to match the four ISOs to their installation profiles. In the full research checkout, `original-game-decompiled/LLM_GUIDE.md` explains how to follow a path or hash through the installation maps in `original-game-decompiled/media/`. |
| Native gameplay, scripts or a mistranslated instruction | [docs/recompiler.md](docs/recompiler.md) describes the engine entry points and address maps. [tools/recomp/build.py](tools/recomp/build.py) drives translation. `original-game-decompiled/native/` and `original-game-decompiled/openspace/` hold the native and script evidence. |
| Windows services, files, saves or sound | Start at [source/host/runtime.js](source/host/runtime.js). `vfs.js` resolves edition data, `audio.js` connects the native mixer to the browser, and `cutscenes.js` handles cinematic transitions. [docs/host-boundaries.md](docs/host-boundaries.md) maps host functions back to the original calls. |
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

For location changes, run `node tools/checks/travel.mjs` to check the destination tables and cancellation. With the game server running, `node tools/checks/performance/travel.mjs` measures eight farm-book trips. Add `--android` with the [Android setup](docs/mobile-performance.md) and a fresh loopback port to exercise Chrome on a connected test device. After regenerating the menu and lake ranges, run `node tools/checks/performance/travel-ranges.mjs --write-ranges` to refresh [travel-ranges.js](source/host/travel-ranges.js) for the new packs. Stage the build again and run that check without the flag to verify all 72 location and language combinations.

## Game-port prompts

Always include the heap checks in docs/request.txt when writing or updating a porting prompt. Determine whether the current heap can accommodate the game through its ending and whether repeated play causes live allocations to keep accumulating. Investigate and fix any leak or capacity shortfall where possible. Rerun the same checks and report measured headroom, growth over time and any remaining limits.

Keep this guide current when changing entry points, commands, language handling or file layout.
