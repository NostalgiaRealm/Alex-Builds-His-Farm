#!/usr/bin/env python3
"""Index every discovered native image, including titles and addresses for game binaries."""

import hashlib
import json
import struct

import pefile
from analyze import NATIVE, ROOT

MODULES = NATIVE / "modules"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def string(value):
    return (
        value.decode("cp1252", errors="replace")
        if isinstance(value, bytes)
        else str(value)
    )


def resource_name(entry):
    return str(entry.name) if entry.name is not None else entry.id


def pe_details(path, pe):
    base = pe.OPTIONAL_HEADER.ImageBase
    sections = [
        {
            "name": string(s.Name.rstrip(b"\x00")),
            "rva": s.VirtualAddress,
            "virtual_size": s.Misc_VirtualSize,
            "file_offset": s.PointerToRawData,
            "raw_size": s.SizeOfRawData,
            "characteristics": s.Characteristics,
            "sha256": digest(s.get_data()),
            "entropy": round(s.get_entropy(), 5),
        }
        for s in pe.sections
    ]
    imports = [
        {
            "library": string(lib.dll),
            "entries": [
                {
                    "iat_va": i.address,
                    "name": string(i.name) if i.name else None,
                    "ordinal": i.ordinal,
                }
                for i in lib.imports
            ],
        }
        for lib in getattr(pe, "DIRECTORY_ENTRY_IMPORT", [])
    ]
    exp = getattr(pe, "DIRECTORY_ENTRY_EXPORT", None)
    exports = (
        [
            {
                "rva": x.address,
                "ordinal": x.ordinal,
                "name": string(x.name) if x.name else None,
                "forwarder": string(x.forwarder) if x.forwarder else None,
            }
            for x in exp.symbols
        ]
        if exp
        else []
    )
    resources = []
    for typ in getattr(getattr(pe, "DIRECTORY_ENTRY_RESOURCE", None), "entries", []):
        for name in typ.directory.entries:
            for loc in name.directory.entries:
                entry = loc.data.struct
                data = pe.get_data(entry.OffsetToData, entry.Size)
                resources.append(
                    {
                        "type": resource_name(typ),
                        "name": resource_name(name),
                        "lang": resource_name(loc),
                        "rva": entry.OffsetToData,
                        "offset": pe.get_offset_from_rva(entry.OffsetToData),
                        "size": entry.Size,
                        "sha256": digest(data),
                    }
                )
    relocs = [
        {"type": e.type, "rva": e.rva}
        for b in getattr(pe, "DIRECTORY_ENTRY_BASERELOC", [])
        for e in b.entries
    ]
    callback_list = []
    if hasattr(pe, "DIRECTORY_ENTRY_TLS"):
        addr = pe.DIRECTORY_ENTRY_TLS.struct.AddressOfCallBacks
        if addr:
            ptr = pe.get_offset_from_rva(addr - base)
            width = 8 if pe.OPTIONAL_HEADER.Magic == 0x20B else 4
            while ptr + width <= len(pe.__data__):
                addr = int.from_bytes(pe.__data__[ptr : ptr + width], "little")
                if not addr:
                    break
                callback_list.append(addr)
                ptr += width
    return {
        "machine": pe.FILE_HEADER.Machine,
        "image_base": base,
        "entry_va": base + pe.OPTIONAL_HEADER.AddressOfEntryPoint,
        "sections": sections,
        "imports": imports,
        "exports": exports,
        "resources": resources,
        "base_relocations": relocs,
        "tls_callbacks": callback_list,
        "overlay_offset": pe.get_overlay_data_start_offset(),
        "parser_warnings": pe.get_warnings(),
    }


def role(path):
    name = path.name.lower()
    parts = [s.lower() for s in path.parts]
    if name.endswith(".icd"):
        return "Protected retail game image"
    if name in ("alex_d3d.exe", "alex_dfx.exe"):
        if path.stat().st_size < 300000:
            return "Retail SafeDisc game launcher"
        return "Direct3D game and engine" if "d3d" in name else "Glide game and engine"
    if name in ("apmmxbvr.dll", "mpgmxbvr.dll", "wavmwbvr.dll", "wavx2bvr.dll"):
        return "Game sound module"
    if name == "alex.asi":
        return "Portable widescreen and compatibility patch"
    if name == "ubiassistant.exe":
        return "Ubi Soft hardware configuration utility"
    if name in ("setupubi.exe", "setup.exe") and not {
        "drivers",
        "directx",
    }.intersection(parts):
        return "Ubi Soft game installation"
    if name in (
        "clcd16.dll",
        "clcd32.dll",
        "clokspl.exe",
        "dplayerx.dll",
        "drvmgt.dll",
        "secdrv.sys",
    ):
        return "SafeDisc retail disc authentication support"
    if name.startswith("dsetup"):
        return "Microsoft DirectX installation library"
    if name.startswith(("mfc", "msvc")):
        return "Microsoft C/C++ runtime or MFC library"
    if name == "dxdiag.exe":
        return "Microsoft DirectX diagnostics"
    if "drivers" in parts and "directx" in parts:
        return "DirectX hardware or sound driver distribution"
    if "drivers" in parts:
        return "Optional vendor video driver distribution"
    if "directx" in parts:
        return "Microsoft DirectX runtime distribution"
    if name.startswith("nglide"):
        return "Optional nGlide graphics compatibility installer"
    if name == "ddraw.dll":
        return "Portable DirectDraw compatibility library"
    if name == "dinput.dll":
        return "Portable DirectInput proxy and ASI loader"
    return "Unclassified ancillary image"


def main():
    catalog = json.loads((NATIVE.parent / "media/native-magic.json").read_text())
    files = {h: [r["working_path"] for r in rows] for h, rows in catalog.items()}
    rows = []
    for h, al in sorted(files.items()):
        p = ROOT / al[0]
        with p.open("rb") as f:
            start = f.read(64)
            off = struct.unpack_from("<I", start, 60)[0] if len(start) >= 64 else 0
            f.seek(off)
            sig = f.read(4)
        chosen = role(p)
        if "payloads" in p.parts:
            chosen = catalog[h][0]["role"]
        if p.name.lower() in ("dinput.dll", "ddraw.dll") and len(al) > 1:
            disc = next((ROOT / a for a in al if "/directx/" in a.lower()), p)
            chosen = role(disc)
        r = {
            "sha256": h,
            "role": chosen,
            "name": p.name,
            "size": p.stat().st_size,
            "aliases": al,
            "format": "PE"
            if sig == b"PE\0\0"
            else sig[:2].decode("ascii", "replace")
            if sig[:2] in [b"NE", b"LE", b"LX"]
            else "MZ",
        }
        if chosen.startswith(
            (
                "Protected retail",
                "Retail SafeDisc",
                "Direct3D game",
                "Glide game",
                "Game sound",
                "Portable",
                "Ubi Soft",
            )
        ):
            if sig == b"PE\0\0":
                pe = pefile.PE(str(p))
                det = pe_details(p, pe)
                loc = MODULES / h / "pe.json"
                loc.parent.mkdir(exist_ok=True, parents=True)
                loc.write_text(json.dumps(det, indent=2) + "\n")
                r["pe"] = str(loc.relative_to(NATIVE))
                r["entry_va"] = hex(det["entry_va"])
            if (MODULES / h / "summary.json").is_file():
                r["analysis"] = f"modules/{h}/summary.json"
        rows.append(r)
    (NATIVE / "native-files.jsonl").write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows)
    )
    from collections import Counter

    print(Counter(r["role"] for r in rows))


if __name__ == "__main__":
    main()
