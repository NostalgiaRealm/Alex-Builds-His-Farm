# Original file access and MSVCRT

The retail engine receives a Windows file tree for its selected edition. The full installation is at `C:\UbiSoft\Alex`, and the corresponding read-only CD is at `D:\`. The two trees keep independent paths and file sizes. The game reads its original level files, actors, textures, localized overlays, audio banks and videos through these paths. The source release includes the retail file identities and locale mappings in a gzip-compressed JSON file. [Edition maps](../tools/source-inputs/retail-files.json.gz) · [Media inventory totals](../evidence/analysis/media-summary.json)

## Building the packs

`python3 tools/pack-assets.py --out build/assets` reads the edition maps and canonical SHA-256 objects. It writes one JSON file per locale under `editions/` and 103 SHA-named binary chunks under `packs/`. The six editions currently share 863,869,938 bytes of payload. Each file entry gives its DOS name, byte length and offset in the logical concatenation of the chunks. Source paths and original digests can be recovered from the local edition map and inventory. The packer verifies the digest before adding an object.

The original installer, driver and utility files retain their names and sizes on the virtual CD. The game's disc test at `Alex_D3D!0x451780` selects original entries from the mastering list and probes EOF. That check uses each edition’s real metadata. A negative pack offset identifies a metadata-only entry. A read inside one of these files reports an unavailable payload. Source ISOs, EXEs, installers and analysis databases stay local.

The profile generator preserves the configured full installation, native language value, directory and CD name at `C:\Windows\UbiSoft\ubi.ini`. It reads each ISO's primary volume descriptor directly. All four discs specify `ALEX`. The Brazilian installation uses the internal selector `Brazil`.

## Browser files and persistence

[The worker file system](../source/host/vfs.js) opens the selected index before the translated game starts. DOS paths are case-insensitive and resolve relative to the engine's working directory, including per-drive current directories. The guest's synchronous imports request only the necessary 128 KiB ranges from the selected packs. The worker keeps up to 48 MiB of recent pages. A server may also send an entire 8 MiB pack in response to a range request.

`createVFS(locale, {baseURL})` restores previous writes from the IndexedDB database `playmobil_alex/saves/<locale>`. The guest sees its writes immediately. The host can await `flush()` for durability or `close()` to release storage and cached pages. Files, save previews and removals are scoped to the current locale. Node checks construct `GameVFS(index, {baseURL, rangeReader})` with a synchronous range reader.

## Import boundaries

[The C runtime adapter](../source/host/crt.js) binds the 32-bit caller-cleaned `MSVCRT.DLL` imports. The build's `game/alex.meta.json` includes the full `systemIat` mapping from original address to DLL and symbol. The five `dataIat` entries point to storage in guest memory. These addresses apply to `Alex_D3D.exe`, SHA-256 `01998d8f5fc2636e629f31fd323a97faab822e479133fd95b91c2a5c0f7fc962`.

| Original IAT slot | Export | Guest representation |
| --- | --- | --- |
| 0x598150 | _pctype | Pointer variable targeting the C-locale table of 16-bit character flags, with a preceding EOF entry |
| 0x598154 | __mb_cur_max | 32-bit value 1 for the original single-byte locale |
| 0x598174 | _iob | Contiguous input, output and error FILE structures, each 32 bytes |
| 0x59818c | _acmdln | Pointer variable targeting the zero-terminated Windows executable command line |
| 0x59819c | _adjust_fdiv | 32-bit value 0 |

File and directory imports share the guest file system with the Win32 services. `FILE` stream flags include the EOF bit that the original loaders read directly at offset 12. Low-level descriptors and stream handles preserve file position, binary and text modes and Windows CRLF conversion. Startup initializers, sorting and searching call translated guest callbacks. The math imports use the translated x87 stack. The CRT saves the guest jmp_buf. The compiler translates the executable’s longjmp import into a Wasm exception with a native continuation at each of the 58 setjmp3 sites. The external process launch import reports failure.

## Checks

From the repository root, `node --experimental-wasm-jspi tools/checks/media-runtime.mjs` compares 7,637 installed game-data aliases through the shipping range reader implementation with the edition manifests. The aliases account for 1,489,753,358 bytes across the six complete installations. It also checks the volume labels, CD EOF behavior, case folding, directory and save writes, availability of all 109 CRT exports, data-IAT addresses, binary reads and writes through the translated guest dispatcher, and formatted output. The checks use a local range provider with the same offsets as the worker.

A separate Chromium 145 worker check requested genuine HTTP 206 ranges, read different French and English samples for `Alxxxx07.MPU`, wrote a French file, confirmed it was absent in an English worker, and recovered its bytes in a fresh French worker.
