# Original and browser checks

## Language and audio

The four source editions provide six playable languages. For each one the original Windows executable ran in an isolated Wine installation. The same browser sequence opened the original menu, created a player, entered the lakeside tutorial and selected Oscar with Space. His picture appeared on the green board. The original game's second spoken cue for this action is `ALXXXX07.MPU` in `GameData/World/Sound/<language>/`. The installed path, source SHA-256, elapsed onset and two independently matched sections of the spoken line are recorded for each browser and original capture.

| Language | Installed directory | Original peak | Browser peak | Browser onset in capture | Evidence |
| --- | --- | ---: | ---: | ---: | --- |
| Nederlands | Dutch | 0.972 | 0.988 | 2.84 s | [Original](../evidence/original/nl-selection-match.json) · [Browser](../evidence/browser/nl/selection-match.json) · [Browser recording](../evidence/browser/nl/dog-on-board.webm) |
| English | English | 0.984 | 0.989 | 3.11 s | [Original](../evidence/original/locales/en/selection-match.json) · [Browser](../evidence/browser/en/selection-match.json) · [Browser recording](../evidence/browser/en/dog-on-board.webm) |
| Français | French | 0.756 | 0.993 | 3.21 s | [Original](../evidence/original/locales/fr/selection-match.json) · [Browser](../evidence/browser/fr/selection-match.json) · [Browser recording](../evidence/browser/fr/dog-on-board.webm) |
| Deutsch | German | 0.994 | 0.995 | 2.78 s | [Original](../evidence/original/locales/de/selection-match.json) · [Browser](../evidence/browser/de/selection-match.json) · [Browser recording](../evidence/browser/de/dog-on-board.webm) |
| Português (Brasil) | Brazil | 0.982 | 0.970 | 3.30 s | [Original](../evidence/original/locales/pt-BR/selection-match.json) · [Browser](../evidence/browser/pt-BR/selection-match.json) · [Browser recording](../evidence/browser/pt-BR/dog-on-board.webm) |
| Español | Spanish | 0.966 | 0.949 | 3.26 s | [Original](../evidence/original/locales/es/selection-match.json) · [Browser](../evidence/browser/es/selection-match.json) · [Browser recording](../evidence/browser/es/dog-on-board.webm) |

The native waveOut mixer also reproduced the original bank music and sound effects. The per-language `music-match.json` and `effects-match.json` identify the bank, original stream number, native sound name, capture position and correlated windows. `Plbrjp55.apm` from `Bnk_0.bnm` matched in all six captures. Source bank 17 supplies the music played during this activity. Some assets share short notes. Match interpretation uses agreement in time among waveform windows and the bank's original contents. The sixteen recovered German speech files were decoded and played individually. [Checks for the 16 recovered German speech files](../evidence/analysis/german-recovered.json)

The Dutch, multilingual and Spanish discs also carry `Bnk_200.bnm`, whose external `Jungle.WAV` is absent from those discs. The Brazilian disc has neither file. No recovered scene sound event selects bank 200. The `00380000` event in `env_etable` selects bank 56, which resolves in each playable edition. The separate Dutch portable package contains extra French and German bank tables without the matching speech directories. Its Dutch speech resolves through the package's English directory name. The six playable installations resolved every indexed scene sound event. [Retail file identities](../tools/source-inputs/retail-files.json.gz) · [Per-scene sound-event counts](../evidence/analysis/scene-inventory.json)

The four discs contain the same 320×240 Indeo startup logo. All 721 presentation times were retained, including 18 two-byte held pictures. The picture hashes before H.264 conversion agree with all 703 source pictures and all 18 holds. A recording taken from the browser's playing audio track matches both selected sections of the original PCM soundtrack. Natural completion entered `bkgd`. [Movie audio and frame evidence](../evidence/browser/movie/audio-match.json) · [FFmpeg's Indeo 5 frame types](https://ffmpeg.org/doxygen/trunk/indeo5_8c_source.html)

## Menu audio after a language switch

Run `node tools/checks/language-audio.mjs` to play the Dutch edition to the lake, return to the chooser, and hear the English and French menus in the same browser session. The check records the audio sent to the speakers and checks the localized menu greeting and music bank before a new game starts in either destination language.

In v1.0.1, the native English mixer submitted 259,600 PCM frames after the Dutch game, but the browser scheduled its first buffer 19.328 seconds ahead on the new audio clock. The entire English menu recording was silent. In v1.0.2, the first buffer was scheduled 12 ms ahead in each session. Recordings of the five other language menus matched their disc's greeting and both spoken navigation prompts, along with stream 2 of `Bnk_22.bnm`. The public French game also played Oscar's original French line after starting a new game. [Recorded results](../evidence/browser/language-audio/v1.0.2.json)

## Gameplay and skip

The representative activity is `envir_maison_lac`. A new player reaches the lakeside without completing any previous activity. `jardin` is included in the edition inventories and is loaded through original progression. Both the original and the browser allowed choosing Oscar, seeing him on the board, combining him with the ball and throwing it. The original keyboard tutorial also teaches opening the farm book and using the arrow keys to walk. The live browser action reaches the recompiled native input poll at `0x49f200`, then the original interpreter and original audio DLLs. Timed input, actor positions, the localized PCM match and the on-screen board provide independent observations of the resulting state. [Original screenshots and recordings](../evidence/original) · [Browser action and native counters](../evidence/browser/en/actions.json) · [Full map inventory](../evidence/analysis/scene-inventory.json)

Skip responds to the first click, tap, E press or controller X/Square press during a movie or an eligible scripted passage. The first-view check starts with an empty browser profile and exercises the startup logo, the introduction and the lakeside conversation before selecting Oscar. The ending check uses an isolated first-map checkpoint to enter the original Conclusion sequence. Its normal and skipped runs both put the native sound actor into its idle behavior and reached rolling credits. Intro and in-activity skip tests record the map, actor behavior and interactive stop. [Cinematic transitions and test scope](cinematic-completion.md)

In the v1.0.0 French reference runs, both natural completion and holding E entered lake motor state 9 with the same world controller, world actor, input gates and released keys. Sampling caught Alex at different points of his scripted approach. Both runs wrote the intro and player save files. [Natural transition](../evidence/browser/transition-natural/transition.json) · [Held skip transition](../evidence/browser/transition-skip/transition.json)

## Display and save

The English lake check exercised wide and portrait viewports, 125% scale and 4× MSAA. The native writer saved through the original pause menu. Its stored 81×63 RGB565 thumbnail contains 1,300 distinct colors. Reloading the browser, selecting the existing notebook slot and reopening it returned to the lake, with the selected 4× MSAA and render scale still applied. [Display evidence](display-and-input.md) · [Original-sized thumbnail](../evidence/browser/display/native-save-thumbnail.png)

## Mobile performance

At 800×360 CSS pixels, DPR 2, native 1600×720 and 100% render scale, the unlocked English walking and turning sequence presented 1,226 frames in 27.393 seconds. The 8× check throttled both the page and the native-code worker. The complete one-second windows during this sequence each contained at least 35 presentations. [Method, timings and distributions](mobile-performance.md)

## Public launch

The finished HTTPS build passed the fresh launch, reload, voiced French interaction and switch to the Dutch game. Its measured walking and turning run averaged 48.79 FPS at the specified 8× throttle and native 1600×720. [Public launch](../evidence/public/result.json) · [Hosted file checks](../evidence/public/hosted.json) · [Published-build performance](mobile-performance.md#deployed-build)

## v1.0.3 bug fixes

Chrome reproduced the failed worker download, interrupted save, fullscreen chooser, startup resize and input problems against v1.0.2. The release checks used fresh browser profiles. The native notebook saved a 5,319-byte level record and a 10,214-byte preview, then reopened the slot at the lake after a page reload. [Recorded results](../evidence/browser/bugfixes/v1.0.3.json)

- The startup recovery check interrupts the engine download, returns to the chooser and launches again. It also checks a visible save error, a retry and recovery of the original bytes. [Session recovery check](../tools/checks/session-recovery.mjs)
- The storage check aborts an IndexedDB transaction while replacing a slot and its preview, reads the previous pair, retries the write and checks language isolation. [Save persistence check](../tools/checks/save-persistence.mjs)
- The display check switches languages in fullscreen, resizes during engine startup and verifies the settings panel before and after the renderer starts. [Display check](../tools/checks/display-settings.mjs)
- The French touch and controller check covers mouse release over the toolbar, keyboard focus changes, neutral controller input during settings, and composed name entry. [Input check](../tools/checks/mobile-input.mjs)

## v1.0.4 keyboard skip

The physical keyboard check entered `alex` in the native notebook. In v1.0.3, the first click on Skip sent zero requests. With the fix, the same click sent one request and the game reached the lake. Skipping the family scene at the lake then reached Oscar’s selection in 658 ms, with no intermediate pictures or audio. The public WebAssembly fallback also skipped the intro using E after the same name entry. [Recorded results](../evidence/browser/bugfixes/v1.0.4.json)

## v1.0.5 menu and intro framing

At 960 × 540 the intro previously displayed a 720 × 405 picture. The complete shot now occupies 960 × 540. At 1008 × 432 it occupies the centered 768 × 432 area, and at 432 × 720 it occupies 432 × 243. The title menu fills all three viewports around the original signs. At widths above 32:9 the menu centers the widest complete view of the farm. [Widescreen comparison](../evidence/browser/framing/widescreen.webp) · [Measured results](../evidence/browser/framing/v1.0.5.json)

The browser check enters the original notebook, types a player name, opens the intro, resizes during playback and skips to the lake. It checks the native pointer mapping, sign and page positions, and Oscar’s voiced interaction. Separate runs played the English intro through to the lake at landscape and portrait sizes. All six editions displayed their menus and accepted name entry. [Run the framing check](../tools/checks/scene-framing.mjs)

## Hosts that refuse downloads

Corrected on 26 December 2026 and released in v1.0.16. HTTP 429, HTTP 503, a lost connection and a 206 that ends early now make the game wait and ask again. Before, each of them ended the game. Chromium can produce such a short 206 when it joins a cached piece of a pack with a piece the host refuses. [The download gate](../source/host/downloads.js) follows Retry-After, else waits 1 to 30 seconds, shows a message and offers Try again after seven attempts. The game keeps its place and its clock leaves out the wait.

Each run goes from the logo through the menu, a new player and the skipped intro to the lake, compares the game's cached pages with the packs by SHA-256, leaves, and compares the saved player byte for byte after a relaunch.

| Case | Build | Browser | Result |
|---|---|---|---|
| Every fifth range answer ends halfway | c7ac235 | Chromium 145 | Failure reproduced: "The game could not start. Incomplete asset range" |
| 12 or 40 requests per 5 s, HTTP 429 | c7ac235 | Chromium 145 | Failure reproduced: the engine module or the first pack read stops the game |
| No limit | corrected | Chromium 145, WebKit 26 | Pass, 337 and 643 requests, no message shown |
| Every fifth range answer ends halfway | corrected | Chromium 145 | Pass, 70 of 353 cut, all retried without the player |
| 40 per 5 s, HTTP 429 | corrected | Chromium 145 | Pass, 112 of 457 refused |
| 40 per 5 s, HTTP 503, Retry-After 2 | corrected | Chromium 145 | Pass, 83 of 437 refused |
| 80 per 5 s, HTTP 429 | corrected | WebKit 26 | Pass, 60 of 700 refused |
| Everything refused, then Try again | corrected | Chromium 145, Firefox 146, WebKit 26 | Pass, button after seven attempts, the same game goes on |
| Leave for the language choice while waiting | corrected | Chromium 145, Firefox 146 | Pass, 0.2 to 0.3 s, saved player unchanged |

### Release v1.0.17, 27 December 2026

- The update package on top of v1.0.8 gives exactly the files built from the tag.
- Start to the lake, save and relaunch without refusals, local server: passed in Chromium. Firefox first failed in an environment without WebGL 2 and passed on a computer that has it. Firefox showed one short waiting message although nothing was refused. The previous website build does the same.
- Live website: four files changed and none were deleted. All four match the release over the public address. The launch check in installed Chrome 159 passed at the public address: the language choice, French from a new player to the lake and Oscar, then the Dutch menu, without page errors or failed requests.
- Not tested: a website update with a returning player or an open tab, neither locally nor live.

The page's own files before Play (HTML, styles, its modules) load without this protection. In a browser without WebGL 2 in workers, such as WebKit on Linux, the game runs in the page and freezes it during a wait. Waits over three seconds and the last question use browser dialogs there. Under Playwright the accepted dialog reached the page late (31 s after the long wait), after which play resumed within a second. Not tested: Android, real Safari, a real limited host, an upgrade from the previous website release.

The simulated host listens on 127.0.0.1 only. Never run refusal tests against a public server. The last check needs the local game server. Add `--browser firefox` or `webkit` for the others.

```sh
node tools/checks/download-retry.mjs
node tools/checks/rate-limit.mjs --root dist --short 5
node tools/checks/rate-limit.mjs --root dist --limit 40
node tools/checks/rate-limit.mjs --root dist --limit 40 --status 503 --retry-after 2
node tools/checks/rate-limit.mjs --root dist --once retry
node tools/checks/rate-limit.mjs --root dist --once leave
node tools/checks/download-notice.mjs
```
