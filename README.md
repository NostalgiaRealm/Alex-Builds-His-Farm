# Alex Builds His Farm

Play the original Playmobil farm adventure in a desktop or mobile browser. Choose Nederlands, English, Français, Deutsch, Português (Brasil) or Español before the game starts. Each edition uses its original menus, speech and game data. [Play Alex Builds His Farm](https://games.nostalgiarealm.com/playmobil_alex)

## Update a local installation

For an existing v1.0.8 or v1.0.9 browser installation, extract `Alex-Builds-His-Farm-v1.0.10-controls-update.zip` beside `serve.mjs` and merge its `playmobil_alex` directory, replacing the included interface files. Run `node serve.mjs` and open the [local game](http://127.0.0.1:4197/playmobil_alex). You can also build from your own discs using the instructions below. [GitHub update](https://github.com/NostalgiaRealm/Alex-Builds-His-Farm/releases/tag/v1.0.10) · [GitLab update](https://gitlab.com/Nostalgia_Realm/Alex-Builds-His-Farm/-/releases/v1.0.10)

## Controls

Use the arrow keys to walk or navigate, Space to select, Enter to act, Tab for the farm book and Escape for the pause menu. To skip a cinematic on its first or any later viewing, click or tap Skip, press E, or press X/Square on a controller. Release the control before skipping the next scene. On touchscreens, press and hold the round stick to walk or navigate. Slide your thumb to change direction and lift it to return the stick to center. Round buttons show the actions available in the current menu or scene. During name entry, tap the keyboard button to type. The language button returns to the chooser.

On a controller, press A/Cross to open or close the farm book and use the left stick to turn pages. When travel is available, press X/Square to select a destination. Move the stick left to choose Yes, then press Y/Triangle or RB/R1 to confirm.

Return to the main menu from the pause menu to save. Saves stay in the current browser profile, separately for each language.

## Build and verification

The build translates the retail Windows engine and sound DLLs to WebAssembly, then packs the four original discs for web delivery. The browser runs the original game loop and script interpreter. To rebuild with your own disc images, follow the [source build instructions](docs/source-release.md).

The original-versus-browser checks cover a voiced lakeside interaction in all six languages, cinematic skipping, saving and reloading, and movement under mobile CPU throttling. [Focused checks](docs/focused-checks.md) · [Mobile performance](docs/mobile-performance.md) · [Native recompiler](docs/recompiler.md) · [Browser services](docs/host-boundaries.md)
