# Alex Builds His Farm

Tested: a new player through the intro to the lakeside activity in all six languages, set against the original under Wine; a save through the pause menu and reopening it (English); headless Chromium, the public site and Chrome in an Android emulator. Not tested: Firefox, WebKit, a real phone. The farm was not played through to the ending; later activities were only reached through test fixtures. See [the focused checks](docs/focused-checks.md).

Play the original Playmobil farm adventure in a desktop or mobile browser. Choose Nederlands, English, Français, Deutsch, Português (Brasil) or Español before the game starts. Each edition uses its original menus, speech and game data. [Play Alex Builds His Farm](https://games.nostalgiarealm.com/playmobil_alex)

## Update a local installation

To update a browser installation from v1.0.8 through v1.0.15, extract `Alex-Builds-His-Farm-v1.0.16-interface-update.zip` beside `serve.mjs` and merge its `playmobil_alex` directory, replacing the included interface files. Run `node serve.mjs` and open the [local game](http://127.0.0.1:4197/playmobil_alex). You can also build from your own discs using the instructions below. [GitHub update](https://github.com/NostalgiaRealm/Alex-Builds-His-Farm/releases/tag/v1.0.16) · [GitLab update](https://gitlab.com/Nostalgia_Realm/Alex-Builds-His-Farm/-/releases/v1.0.16)

## Controls

Use the arrow keys to walk or navigate, Space to select, Enter to act, Tab for the farm book and Escape for the pause menu. Click or tap **Skip**, press **E** or click the **right stick (R3)** to skip dialogue or a cinematic. One press finishes a guided farm-book explanation. In a conversation it ends the current line. Release before pressing again. While entering a name, use **F2** so you can still type E.

On touchscreens, press and hold the round stick to walk or navigate. Slide your thumb to change direction and lift it to return the stick to center. Round buttons show the actions available in the current menu or scene. During name entry, tap the keyboard button to type. The language button returns to the chooser.

Use the left stick or D-pad to move and navigate. On the language chooser, press A/Cross to play. Some browsers require a click or tap on Play to start the first session. During play, View/Share focuses the toolbar. Move left or right to choose a tool, press A/Cross to open it and B/Circle to go back.

| Action | Xbox | PlayStation |
| --- | --- | --- |
| Use or confirm | Y or RB | Triangle or R1 |
| Select | X | Square |
| Skip dialogue or a cinematic | Right stick click | R3 |
| Take when prompted | RT | R2 |
| Run | LB | L1 |
| Back or pause | B or Start | Circle or Options |
| Open or close book | A | Cross |

At a building site, press Select to pick up a part and again to place it. In the horse race, steer left or right and pull back to brake. Back leaves the difficulty or replay screen. [Late-game controls and checks](docs/display-and-input.md#late-game-controls-in-v1012)

In the notebook's name field, press A/Cross to open the on-screen keyboard. Move to a letter and press A/Cross to type it. X/Square deletes, LB/L1 changes case and RT/R2 cycles through available characters. Confirm to finish or press B/Circle to close the keyboard.

X/Square also skips cinematics and guided explanations. Press A/Cross to open or close the farm book and use the left stick to turn pages. When travel is available, press X/Square to select a destination. Move the stick left to choose Yes, then press Y/Triangle or RB/R1 to confirm.

Return to the main menu from the pause menu to save. Saves stay in the current browser profile, separately for each language.

## Build and verification

The build translates the retail Windows engine and sound DLLs to WebAssembly, then packs the four original discs for web delivery. The browser runs the original game loop and script interpreter. To rebuild with your own disc images, follow the [source build instructions](docs/source-release.md).

The original-versus-browser checks cover a voiced lakeside interaction in all six languages, cinematic skipping, saving and reloading, and movement under mobile CPU throttling. [Focused checks](docs/focused-checks.md) · [Mobile performance](docs/mobile-performance.md) · [Native recompiler](docs/recompiler.md) · [Browser services](docs/host-boundaries.md)
