# Mobile performance

## Farm travel, 13 December 2026

The [touch test](../tools/checks/performance/travel.mjs) opens the English lakeside save, completes the guided book and travels to the maze, chicken coop, cowshed and stable, then visits the same locations on the way back to the lake. Each of the eight timings starts on the final confirmation tap and ends at the first active presentation in the destination. The test waits for Alex's movement rule to resume before starting the next trip. The original book animation, arrival scripts and dialogue can add time outside this interval.

Each build ran once per network condition on a fresh loopback origin in Chrome 158.0.8127.125 on the Android 16 x86-64 emulator with host RX 6700 XT graphics. Both used the same WebAssembly module and a 411 × 834 CSS portrait viewport at DPR 2.625. The delayed server held each asset pack range response for an extra 35 ms with no bandwidth cap. These measurements do not model a particular phone or cellular connection.

| Android touch route | v1.0.14 mean | Updated mean | Blocking reads over eight trips |
| --- | ---: | ---: | ---: |
| [Local server](../evidence/performance/farm-travel/loopback.json) | 656 ms | 254 ms | 383 → 0 |
| [35 ms added per range](../evidence/performance/farm-travel/delayed.json) | 2,335 ms | 273 ms | 383 → 0 |

With the delay, reopening the save took 1.75 s, down from 6.92 s, measured separately. Requests now start in parallel when Yes is selected or when the engine commits a map change. A trip can still wait for outstanding downloads. Across the complete delayed session, including startup and book use, the browser fetched 357 ranges totaling 133 MiB, down from 645 ranges totaling 139.6 MiB.

An [isolated desktop rendering check](../evidence/performance/farm-travel/rendering.json) preserved all 299 progress updates across six trips and reduced GPU readbacks from 317 to 12. The [repeated travel check](../evidence/performance/farm-travel/heap.json) found no growth in live heap bytes, native object count, texture records, file records, viewports or allocator high-water mark on the final matched lake and maze visits. The 256 MiB Wasm memory and 48 MiB asset cache limits are unchanged. [How the loader works](host-boundaries.md#loading-a-farm-location)

The [public controller check](../evidence/performance/farm-travel/live.json) used a fresh desktop Chrome session with a simulated standard gamepad. It canceled the first travel prompt, selected the maze again, confirmed travel and moved Alex after arrival.

To repeat, use the [Android setup](#repeat-on-an-android-test-device) with a fresh loopback port and run `node tools/checks/performance/travel.mjs --android`. Set `ALEX_URL` to that loopback game URL and `ALEX_CHECK_OUT` to a separate directory for each run. Omit `--android` for desktop Chrome with touch emulation. The local [location check](../tools/checks/performance/travel-ranges.mjs) uses a separate temporary profile for each of 12 destinations in six languages to verify the pages requested by the native loader.

## Mobile skip timings, 13 December 2026

The [before and after runs](../evidence/performance/skip-speed/android.json) used portrait touch input in Chrome 158.0.8127.125 on the Android 16 x86-64 emulator with host RX 6700 XT graphics. Each run used a fresh loopback origin. Times are the means of two runs per build without artificial network delay, measured from the worker receiving the open or skip command to its first active frame in the destination. They exclude input delivery, worker creation and display latency. Blocking reads count synchronous pack requests within that interval. Other reads can happen in the background.

| Transition | Before | Updated | Blocking reads before → updated |
| --- | ---: | ---: | ---: |
| Logo to menu | 1,966 ms | 507 ms | 148 → 1 |
| 3D introduction to lake | 785 ms | 405 ms | 156 → 1 |
| Family conversation to Oscar prompt | 1,374 ms | 335 ms | 5 → 0 |

With 35 ms added to every pack range response, both pairs of runs reduced blocking reads for the intro from 156 to one. The first pair experienced heavy host contention, including a slower logo transition on the updated build. In the repeat pair the intro transition took 6.53 s before and 0.66 s after. Slow connections can still delay a skip if the next scene has yet to finish downloading. The emulator results do not predict performance on a specific ARM phone.

To check the loading paths, run `npm run serve` and then `node tools/checks/performance/skip-load.mjs` in another terminal. It selects a language, skips the logo after 250 ms of playback, enters a new name, then taps Skip about 350 ms after the button appears in each of the next two scenes. It checks the asset pages read, the 48 MiB cache bound and the return to normal speed for [all six languages](../evidence/performance/skip-speed/languages.json). This desktop Chrome check times the tap through the worker's completion message with request interception enabled. Its timings use a different clock interval from the Android measurements.

The [public HTTPS check](../evidence/performance/skip-speed/live.json) used a fresh portrait touch session in desktop Chrome. It exercised the Dutch skips and Oscar interaction, then switched to English and verified menu audio buffers. [Skip behavior and placement checks](cinematic-completion.md#mobile-skip-and-loading-behavior)

## Android Chrome, 13 December 2026

Chrome 158.0.8127.125 ran the English lakeside save in an Android 16 x86-64 emulator with a host RX 6700 XT. These are native game presentations recorded in the worker, measured on the same seven touch-stick movements. Both runs used Auto at 100%, 411 × 834 CSS pixels, DPR 2.625, a 1079 × 2189 framebuffer, MSAA Off and the same Wasm image. No CPU throttle was applied to the emulator. These measurements do not predict the graphics throughput or thermal behavior of a physical ARM phone.

| Lakeside walk | Duration | FPS | Minimum frames in 1 s | p50 / p95 / p99 intervals | Requests to load the lake |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Previous build](../evidence/performance/android-chrome/before.json) | 12.76 s | 48.66 | 48 | 20.6 / 21.4 / 21.8 ms | 450 |
| [Updated build](../evidence/performance/android-chrome/walk.json) | 12.67 s | 59.85 | 57 | 16.6 / 17.4 / 17.7 ms | 316 |

Chrome spent about 4.1 ms in a nested timer when the game had less than 1 ms left to wait. The live 3D loop now yields a browser task in that case and for the native frame limiter's `Sleep(0)`. Positive native sleeps still use timers. The pause menu and notebook retain their previous polling cadence. The two runs delivered 282,480 and 280,060 PCM frames respectively, about 22,100 per second. Both resumed from pause.

The renderer copies consecutive triangle lists under matching state into a reusable 64 KiB buffer. In a separate two-second sample after walking, 13,742 native submissions took 8,030 WebGL draws. The two most common texture modulation modes bypass the general combiner. The [renderer check](../tools/checks/renderer-stream.mjs) compares the pixels with individual draw calls and generic modulation, including a retained frame and save readback. The game keeps its front buffer through skips. Asset reads combine adjacent missing pages within one pack, up to 1 MiB per request. Both lake runs transferred 58,982,400 bytes. The cache limit remains 48 MiB.

The [portrait story check](../evidence/performance/android-chrome/intro.json) measures the picture above, within and below the former cinematic bars and checks presentation after skipping to the lake. Attaching the debugger before tapping Play can keep Chrome's address bar visible even when the document reports fullscreen. In a [separate Android launch](../evidence/performance/android-chrome/fullscreen.json), tapping Play before attaching the debugger yielded a 411 × 914 viewport and a 1079 × 2399 framebuffer. The original logo keeps its aspect ratio.

### Desktop 8× check of the deployed code

The final local build ran the two standard English sequences in Chrome 159.0.8154.58 with the usual 8× page and worker CPU limits, 800 × 360 CSS viewport, DPR 2, Auto at 100%, 1600 × 720 framebuffer and MSAA Off. The WebAssembly digest matches the [public copy](../evidence/public/hosted.json). The minimum counts presentations in every complete sliding one-second window.

| Sequence | Duration | FPS | Minimum frames in 1 s | p50 / p95 / p99 intervals |
| --- | ---: | ---: | ---: | ---: |
| [Walking and turning](../evidence/performance/android-chrome/throttle-walk.json) | 27.41 s | 52.57 | 41 | 17.8 / 26.0 / 30.4 ms |
| Space after walking | 3.32 s | 57.31 | 56 | 17.2 / 21.3 / 24.6 ms |
| [Approach Oscar](../evidence/performance/android-chrome/throttle-tutorial.json) | 8.19 s | 49.91 | 43 | 21.0 / 26.1 / 30.4 ms |
| Select Oscar | 3.41 s | 50.76 | 48 | 19.7 / 25.9 / 29.5 ms |

These runs cleared the 30 FPS target. Earlier development runs varied with concurrent machine workloads. One throttled walk averaged 28.34 FPS with a low of 15 in one second. The Linux test controller suspends and resumes the worker many times per frame. The final measurements used the default scheduler and unchanged throttle settings. [Walk timestamps](../evidence/performance/android-chrome/throttle-walk-frames.json) · [Tutorial timestamps](../evidence/performance/android-chrome/throttle-tutorial-frames.json)

### Repeat on an Android test device

Run `npm run serve` and use a connected debugging device with Chrome. Set `ANDROID_SERIAL` if more than one device is connected. Use two unused loopback ports for the save fixture and the new game. The check opens its own Chrome tab, writes only to the loopback game origin and closes that tab. Keep the emulator or phone in portrait with Chrome in the foreground. Use an unused debugging port for the forward and set `ALEX_CDP` to its HTTP address if changing it.

```sh
adb forward --no-rebind tcp:9222 localabstract:chrome_devtools_remote
adb reverse --no-rebind tcp:4344 tcp:4197
adb reverse --no-rebind tcp:4345 tcp:4197
ALEX_URL=http://127.0.0.1:4344/playmobil_alex/ node tools/checks/performance/android.mjs
ALEX_URL=http://127.0.0.1:4345/playmobil_alex/ node tools/checks/performance/android.mjs --intro
adb reverse --remove tcp:4344
adb reverse --remove tcp:4345
adb forward --remove tcp:9222
```

The [device check](../tools/checks/performance/android.mjs) writes the report, screenshots and unrounded frame timestamps to `work/android/walk/` or `work/android/intro/`. Use `ALEX_CHECK_OUT` to choose another directory. The [asset range check](../tools/checks/vfs-ranges.mjs) covers cache hits, eviction, short responses and chunk boundaries.

## Earlier desktop CPU throttle measurements

The English lakeside activity ran at **44.76 FPS** during 27.393 seconds of player-controlled walking and turning. Each complete one-second window contained at least 35 presentations. During the original Oscar tutorial, the approach averaged **33.85 FPS**, with at least 30 presentations in each full one-second window. Both checks ran the recompiled game in Chrome on 9 December 2026.

| English lakeside sequence | Frames | Duration | FPS | Minimum frames in 1 s | p50 / p95 / p99 frame time |
| --- | ---: | ---: | ---: | ---: | --- |
| Walk and turn twice along the lakeside after restoring the native save | 1,226 | 27.393 s | 44.76 | 35 | 21.8 / 29.7 / 34.3 ms |
| Press Space after walking | 162 | 3.302 s | 49.07 | 48 | 20.4 / 23.4 / 25.5 ms |
| Approach Oscar during the first lakeside tutorial | 279 | 8.243 s | 33.85 | 30 | 29.2 / 40.6 / 56.6 ms |
| Select Oscar with Space when prompted | 144 | 3.398 s | 42.38 | 40 | 22.9 / 28.0 / 34.7 ms |

During the saved-game sequence the native player position changed from (54.68, 14.32, −6.78) to (65.17, −2.77, −3.56). During the tutorial it changed continuously from (54.86, 14.58, −6.88) to (42.04, 4.04, −1.77). The engine read the original English selection reminder `alxxxx06.mpu`, and the dog and ball appeared on the selection board after Space. No runtime errors were reported. [Restored-game capture](../evidence/performance/lake-walking-interact.png) · [Oscar selection capture](../evidence/performance/lake-oscar-oscar.png)

## Test conditions

Google Chrome 158.0.8127.107 ran on an AMD Ryzen 9 5950X with ANGLE, Mesa radeonsi and a Radeon RX 6700 XT. Playwright requested an 800×360 CSS viewport with DPR 2 and touch enabled. The native WebGL2 target measured 1600×720 at Auto, 100% render scale, with effective MSAA Off. The widescreen camera reported a horizontal projection scale of 1.6667. The JSPI Wasm image had SHA-256 `abdf7e2b9e8ef4636afcf800905e54e401cef65196f88ed7ffeae4e7cf210ade`.

Chrome DevTools Protocol applied an 8× CPU throttle to the page. Chrome rejected the same command on the dedicated worker, so a separate test controller limited CPU time for that worker. An isolated calibration measured slowdowns of 8.13× in JavaScript, 8.32× in Wasm and 8.11× in a short Wasm loop. Both timer tests retained their original elapsed wall time. These measurements emulate mobile CPU load on a desktop GPU. [Worker calibration](../evidence/performance/worker-throttle/calibration-500-rate8.json)

The test recorded a timestamp and native player position for every original presentation. Frame times use differences between adjacent timestamps. For each frame followed by a full second of data, the minimum-rate column counts the presentations in the next 1000 ms, excluding the starting frame. There were 1,178 such windows in the walk and 245 on the tutorial approach. The saved-game run warmed the same forward and turning inputs, measured two repeated circuits of the input sequence and then measured the Space action. The tutorial measurement starts when Alex walks toward Oscar and ends when Alex reaches him. Dialogue and menu waits are outside those intervals. [Walking results](../evidence/performance/lake-walking.json) · [Walking timestamps](../evidence/performance/lake-walking-frames.json) · [Tutorial results](../evidence/performance/lake-oscar.json) · [Tutorial timestamps](../evidence/performance/lake-oscar-frames.json)

## Repeat the checks

Build the project and run `npm run serve`. Use a separate terminal for the following commands. The saved-game fixture contains the six files created through the English game's normal play and save flow after the lakeside tutorial. The test restores those bytes into a fresh browser context, opens Play, selects the existing notebook slot and loads it through the original menu.

```sh
node tools/checks/performance/calibrate.mjs
ALEX_PROFILE=lake-walking ALEX_SCENE=lake ALEX_SAVE=evidence/performance/lake-save.en.json node tools/checks/profile-native.mjs
ALEX_PROFILE=lake-oscar ALEX_SCENE=lake ALEX_SKIP=1 node tools/checks/profile-native.mjs
```

The checks require Chrome, Playwright, a hardware graphics context, a C compiler and permission to suspend the owned Chrome worker thread. For CPU sampling, set `ALEX_THROTTLE=1` and choose a different `ALEX_PROFILE` output name. The sampled profiles guided register-bank transfer, native x87 expression and CRT math-call optimizations. The release includes the same original animation, geometry, camera and sound paths used by these runs. [Recompiler details](recompiler.md)

## Deployed build

A fresh Chrome 158 session ran the same warmed English walking and turning sequence from the published HTTPS build, including the final controller support. With the same CSS size, DPR, render scale, CPU limits and MSAA Off, it presented 1,336 frames in 27.384 seconds, averaging **48.79 FPS**. Each of the 1,287 complete sliding one-second windows contained at least 44 presentations. Frame times were 20.3 ms at the median, 23.9 ms at the 95th percentile and 26.1 ms at the 99th percentile. The tested Wasm digest matched the public HTTP response. [Published-build measurement](../evidence/performance/public-lake.json) · [Per-frame samples](../evidence/performance/public-lake-frames.json) · [HTTP verification](../evidence/public/hosted.json)

The published v1.0.7 build repeated the same saved lakeside walk with the updated touch input and notebook handling. At 800×360 CSS pixels, DPR 2 and 8× CPU throttle, it averaged 48.76 FPS over 27.38 seconds. Each complete one-second window contained at least 45 presentations. The Space interaction averaged 48.94 FPS. [Release measurements](../evidence/browser/bugfixes/v1.0.7.json)
