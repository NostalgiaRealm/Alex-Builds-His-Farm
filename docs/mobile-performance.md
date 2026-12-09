# Mobile performance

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
