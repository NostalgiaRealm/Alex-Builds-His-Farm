# Building the original Alex engine

Prepare the four retail editions using the [project build instructions](../README.md). From the project directory, build the selected D3D engine and both sets of retail audio modules with Python 3, Capstone, Node.js and Binaryen.

```sh
python3 tools/recomp/build.py --asyncify --trace 0x402330,0x49f200,0x4463a0 --out public/game
node tools/recomp/verify.mjs
node tools/recomp/verify-waits.mjs
node --experimental-wasm-jspi tools/recomp/verify-waits.mjs public/game public/game/alex.wasm
```

The Python entry point accepts a standard Python environment with Capstone installed. The local re-python command supplies that environment. Set WASM_OPT to a Binaryen wasm-opt executable or put wasm-opt on PATH. The working tool on this machine is the Fedora 45 Binaryen 130 package, extracted under work/build-tools/binaryen. Omit --asyncify for shorter local builds that only exercise JSPI. --trace takes original virtual addresses and adds function-entry observations. --trace-insns can instrument individual native instructions.

The release provides the retail file identities, per-image function addresses and native AI handler indexes. The original analysis workspace retains the complete content store, installed edition profiles and recovered listings under `original-game-decompiled/`. [Retail file and native address indexes](../tools/source-inputs) It validates source SHA-256 identities, applies the original audio DLL relocation records, resolves native imports and builds x86 control-flow graphs. The generated WebAssembly contains native basic blocks, original initialized data, switch tables and a sparse native-address-to-function map. Reducible graphs use structured WebAssembly control flow. Irreducible graphs use a local block dispatcher. The script interpreter and its dispatch targets run as translated code.

English, French and German use one set of four sound DLL identities. Dutch, Spanish and Brazilian Portuguese use the other set. The D3D engine has identical gameplay bytes, initialized data, resource contents and import semantics across the selected editions. The original analysis workspace retains full module comparisons in `original-game-decompiled/native/`. The public `alex.meta.json` links each locale to its exact four audio modules. The single linked module contains both sets in disjoint address ranges. LoadLibrary resolves only the selected locale’s original modules.

## Outputs

| File | Contents |
| --- | --- |
| public/game/alex.wasm | Native game and audio code using JavaScript Promise Integration for blocking host calls |
| public/game/alex.asyncify.wasm | Binaryen continuation build for browsers without JSPI |
| public/game/alex.codemap.bin | Little-endian pairs of u32 native address and Wasm table index |
| public/game/alex.meta.json | Module identities, preferred and relocated addresses, exports, IAT slots, host services, layouts, hashes and locale profiles |
| tools/recomp/out/report.json | Function and instruction counts, x87 instructions, original script handler addresses, inferred callback stores and compiler diagnostics |

A failed translation or engine validation stops before replacing the locally runnable artifacts. Byte-identical hashed inputs produce a single native code image. The compact address map expands into 16-bit slots in linear memory when the host instantiates the module. Native names and addresses remain in the Wasm name section unless --no-names is set.

The calibrated profiling tools live under tools/checks. profile-native.mjs can record a CPU sample profile or measure the dedicated game worker at 800×360 CSS pixels and DPR 2. Chrome applies Emulation.setCPUThrottlingRate to pages; on this build the command on a worker target reports an unsupported operation. The test controller therefore also limits the dedicated worker's CPU time. The calibration script verifies the resulting slowdown using independent JavaScript and Wasm loops and checks real timer intervals separately. The controller and calibration were adapted from the user's local Barbie Paardrijclub/tools/performance files. Final activity evidence records explicit player inputs and original presentation timestamps.

## Host contract

__call(address, esp, eax, ecx, edx) returns EAX and sets g_esp to the native post-return stack pointer. Native-to-native calls additionally transfer the stack pointer internally. Thirty-five mutable exported g_ globals carry the original integer registers, floating stack, environment, flags and MMX state. The original PE image, IAT and API thunk slots share the linear address space. The native Win32 game threads own separate guest stacks. The host scheduler saves these globals and the TIB when a Win32 thread waits.

Normal imported functions use env.host(id, esp, eax, ecx, edx). The stack cleanup table assigns the original stdcall/cdecl contract per thunk. The potentially blocking Win32 calls first invoke env.host_try_wait with the same arguments. A pending result requests env.host_wait, which the JSPI or Asyncify adapter can suspend. env.rdtsc supplies a monotonic 1 GHz counter to the original RDTSC calibration routine. Host Math imports implement elementary operations used by native floating-point instructions. Code-level hooks and IAT addresses are in the metadata.

The x87 implementation maintains eight shared logical registers, TOP, tag word, control and status state across calls. Native instructions directly push, manipulate and pop values. The maximum stored mantissa precision is 53 bits. The compiler supports the original 24-bit precision-control path. Each original MMX register is an i64 bit-vector; the decoder and mixer instructions use bounded integer lanes, saturation and original signed high-product behavior. Every native audio DLL family has separately relocated data. The focused compiler probe calls both original ADPCM mixers with signed samples and verifies their clipped PCM output.

The script parser's 58 calls to MSVCRT's _setjmp3 each have a native return-PC continuation. The matching longjmp thunk throws a private Wasm exception containing the original buffer and return value. The compiled function checks the saved EBP and native PC before restoring EBX, EBP, EDI, ESI, ESP and the SEH chain. A nested call to the same parser routine can jump back to the older frame. tools/recomp/verify-nonlocal.mjs exercises this transfer on both builds.

For release builds, Binaryen first optimizes the typed Wasm control flow with -O2. The x87 emitter keeps balanced sequences of arithmetic operations in Wasm locals and commits their exact values, TOP, environment and tag state before observable boundaries. MSVCRT floating conversions, intrinsic calls and fixed-argument elementary math calls use the native floating stack through compiled IAT thunks. __save_regs and __restore_regs move the complete register bank at thread boundaries. alex.meta.json lists the compiled CRT bindings. --scalar-x87 builds a comparison module with separate native stack updates per instruction. Run node tools/recomp/verify-fp.mjs with the two build directories to compare 240 original matrix, vector and angle calls at three precision settings, including output bytes and every exported register.

The signatures for low-level MSVC helpers and the base instruction emitter came from the user's local Barbie Paardrijclub multi-module recompiler, itself derived from A2 Racer 4/Maisy work. tools/recomp/provenance.json records the unchanged reference-file hashes. Alex-specific parts include image selection, VA/locale maps, callback and opcode-table discovery, audio MMX instructions, RDTSC, precise stack-probe side effects, imported data addresses and thread continuation support. Address-specific evidence remains in the per-image disassembly. Compiler probes exercise native execution and calling conventions. The separate runtime checks cover actual player actions, display, language, media, saves and performance.
