# Native DirectX boundaries

The regular Dutch Direct3D executable has SHA-256 `01998d8f5fc2636e629f31fd323a97faab822e479133fd95b91c2a5c0f7fc962`. These are virtual addresses in its unmodified PE. The [host boundary index](../../docs/host-boundaries.json) lists the original call sites and COM vtable slots. GUIDs are matched by all 16 bytes against MinGW's `ddraw.h`, `d3d.h` and `dinput.h`.

| Interface queried | GUID address | Call sites |
| --- | --- | --- |
| IDirectDraw4 | 0x5987c8 | 0x46f04a, 0x46f37f |
| IDirect3D3 | 0x598878 | 0x46fe3a |
| IDirect3D | 0x598858 | 0x46fe64 |
| IDirect3DDevice2 | 0x5988f8 | 0x46fa45 |
| IDirectDrawSurface | 0x5987d8 | 0x46f8e1 |
| IDirect3DTexture2 | 0x598928 | 0x4911e3, 0x49121d, 0x491804, 0x494df6, 0x49500d |
| IDirectInputDevice2A | 0x598d00 | 0x49a712 |

## Callbacks and data structures

- DirectDrawEnumerateA at 0x46f32b calls 0x46f010 with a driver GUID (null identifies the primary adapter), description, name and context. The callback returns using RET 0x10. It creates a DirectDraw instance, queries DirectDraw4 and requests two 380-byte DDCAPS records through slot 11. Hardware capabilities are tested at +4, +8 and +0x16c. DirectDraw4 EnumDisplayModes calls 0x46f6a0 with DDSURFACEDESC2 and context. Width, height and bpp are at offsets 12, 8 and 84 of the 124-byte descriptor. It retains up to 20 modes through 1024 × 768 and has explicit fallbacks for 640 × 480 × 16.
- Direct3D3 EnumDevices at 0x46fc20 registers 0x46fa80. Its six stdcall arguments are GUID, description, name, hardware D3DDEVICEDESC, software D3DDEVICEDESC and context. The callback copies 252 bytes from the hardware descriptor if its color model at +8 is nonzero. Selection at 0x46fc80 requires hardware and bit 0 (perspective texture mapping) in triangle caps at descriptor offset 0x84. Bit depths at 0x9c and 0xa0 describe render and Z formats.
- Direct3D3 EnumZBufferFormats calls 0x46f960 with a 32-byte DDPIXELFORMAT and context. Direct3DDevice3 EnumTextureFormats calls 0x493e10 with the same shape. The latter copies eight DWORDs from the format directly. An enclosing DDSURFACEDESC breaks that callback. Texture2 interfaces share CPU pixel data and format with their associated DirectDraw surfaces.
- Direct3D3 CreateDevice at 0x46f9a0 returns Device3 in global 0x5f4314. Device creation includes a surface, an output pointer and a null aggregation pointer. The device exposes Device2 separately. Viewport creation and attachment at 0x4701d0 use Direct3D3 +0x18, Device3 +0x14 and +0x30, Viewport3 +0x44, Material3 +0x14 and Viewport3 +0x20.
- Input startup at 0x49a790 requests DirectInputCreateA version 0x500, retries 0x300 on DIERR_OLDDIRECTINPUTVERSION, then enumerates all devices. The callback at 0x49a600 returns with RET 8, creates a device from guidInstance at +4 and tests the low byte of dwDevType at +36. It copies 580 bytes per DIDEVICEINSTANCEA. The original DIDATAFORMAT descriptors for mouse, keyboard and joystick reside at 0x4faac0, 0x4fbae0 and 0x4fbdc0. Their state sizes are 16, 256 and 80 bytes respectively. SetCooperativeLevel passes 6 (nonexclusive foreground). The keyboard polling routine at 0x49b170 takes a 256-byte immediate state with scan-code indexing.

## Rendering

Device3 DrawPrimitive calls at 0x4890cd, 0x4892c3, 0x489358, 0x489410, 0x48952c and 0x48960d use vtable byte offset 0x70, triangle lists, FVF 0x1c4 and flags 4. Each 32-byte vertex contains four floats (screen X, screen Y, depth and reciprocal W), diffuse and specular ARGB DWORDs, and two float texture coordinates. D3D maps screen-space integer positions to pixel centers. Reconstruct clip W from reciprocal W for perspective-correct UV interpolation. Preserve screen-linear diffuse and specular interpolation and submission order. Native startup at 0x46fea0 selects reversed depth comparison GREATEREQUAL. Material draws change texture-stage state, Z test/write, alpha comparison, blend factors and fog. SetRenderState, SetTexture, SetTextureStageState and ValidateDevice use offsets 0x58, 0x98, 0xa0 and 0xa4.

## Comparison with previous ports

A2 Racer 4 and Autobahn Raser III use `source/host/directx.js` to expose guest-resident COM vtables with the correct stdcall argument count and synchronous callback entry through Machine.call. Both bind Device2 DrawPrimitive at 0x74, Device2 SetRenderState at 0x5c and EnumTextureFormats at 0x24 with a 108-byte surface descriptor. Their D3D renderer handles the games’ matrix vertices, 8-bit racing palette and transformed overlays. Alex uses Device3, DirectDraw4 and transformed vertices for the 3D world, including reciprocal W. The native paint path also reads back rendered pixels for save previews.

RedCat Spookkasteel's `RCSPOOK_NEW/source/msaa-renderer.js` intersects the actual RGBA8 and DEPTH_COMPONENT24 renderbuffer sample counts. It creates a multisampled target and resolves into a single-sample color image, reacquiring the formats on context restoration. The display frame, native surface lock pitch and fixed-size save thumbnail are independent coordinate spaces.
