# Build the browser port from the retail discs

Start in a fresh source checkout on Linux. Supply these four ISO 9660 images. The English, French and German installations come from one multilingual disc. The Brazilian disc's language setting is `Brazil`.

| Disc image | Preparation option | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| Dutch | `--nl` | 368398336 | `aa17341470c4b327d872f6c409d641f51f47e0c4c8754f3af81dad70e91c5baa` |
| English, French and German | `--en-fr-de` | 505198592 | `c22378dbb666e8e3da1f94476ce1a217b0227b008da7384ddb507498d4a8d1ec` |
| Spanish | `--es` | 357507072 | `ea4bd74c28e91d7bff3a9848002c9e1b371067dac0095e133e8ccdc5255c5f10` |
| Brazilian Portuguese | `--pt` | 368207872 | `d6c7309fee5c064568338d9403f0d10291e7add726bb13ba4ebd68b5882def34` |

## Prepare and compile

Install Python 3.11 or later, Node.js with npm, 7-Zip, Binaryen's `wasm-opt`, and FFmpeg with `ffprobe`, Indeo 5 decoding, libx264 and AAC encoding. The release used Node.js 24.13.1, 7-Zip 26.06, Binaryen 130 and FFmpeg 9.0.2. Allow 6 GiB of free disk space in addition to the four ISO files. Set `WASM_OPT` to an absolute executable path if `wasm-opt` is outside your PATH.

Create a Python environment with the image converter and the disassembler. Substitute the paths of your disc images below.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install capstone==5.0.7 Pillow==12.3.0
python tools/prepare-source.py \
  --nl "/path/to/Alex op de Boerderij.iso" \
  --en-fr-de "/path/to/Alex Builds His Farm (English, French, German).iso" \
  --es "/path/to/Alex en la granja.iso" \
  --pt "/path/to/Alex o Fazendeiro.iso"
npm run build
npm run serve
```

Open the [local game](http://127.0.0.1:4197/playmobil_alex). The build uses npm to launch the project scripts. Running the game and compiling a release require only the tools above. For the Playwright browser checks, also run `npm ci`.

The preparation step verifies the four disc hashes, extracts them with 7-Zip and checks each file against the retail manifest. It assembles the six installation profiles, reusing duplicate payloads by SHA-256. It writes local inputs under `build/retail-inputs/` and links them to the two directories that the compiler and media packer read. A research workspace that already contains the full `original-game-decompiled/` and `working-media/` trees can run `npm run build` directly.

The source release includes disc member identities, installation mappings and the address and opcode tables consumed by the compiler. These were exported from the full local analysis. The four ISOs supply the native machine instructions, scripts, textures, localized audio and original movie. The small chooser illustration is already cropped for browser use. [Metadata exporter](../tools/source-inputs/export.py) · [Static recompiler](../tools/recomp)

## Check the result

The runnable site is in `dist/`. The build emits the native code address map and two validated WebAssembly binaries in `dist/game/`. The first binary runs with JavaScript Promise Integration and the Asyncify build provides the alternative for browsers without it. With the release tool versions, `sha256sum dist/game/*.wasm` produces these hashes.

| Module | SHA-256 |
| --- | --- |
| `alex.wasm` | `abdf7e2b9e8ef4636afcf800905e54e401cef65196f88ed7ffeae4e7cf210ade` |
| `alex.asyncify.wasm` | `a1bbd5699cdda90c1e55744a3ee37d7b77bc53e5b1c52cc177c8893292f5decb` |

The game requests its edition index first, then reads the game data it needs from 8 MiB packs. A static host must serve byte-range requests and the `application/wasm` media type. The game waits when a host refuses requests with HTTP 429 or 503. Reaching the lake takes about 340 requests, so a low limit makes it slow, and the few files before Play need to load without refusals. [Refused downloads](focused-checks.md#hosts-that-refuse-downloads) [Native build details](recompiler.md) · [Game and language checks](focused-checks.md)
