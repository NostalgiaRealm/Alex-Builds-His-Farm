#!/usr/bin/env python3
"""Read Alex's embedded AI names and execution targets from the accessible game PEs."""

import json
import struct
from openspace import OUT, ROOT, sha, write_json

PRIMARY = "01998d8f5fc2636e629f31fd323a97faab822e479133fd95b91c2a5c0f7fc962"
# Base, count and stride established from the original Alex_D3D lookup functions.
# Matching pairs of inline names locate each corresponding table in the other images.
TABLES = {
    "conditionTable": ("Cond_And", "Cond_Or", 0x5CEA08, 131, 56, (44,), 0x50C9C0),
    "operatorTable": (
        "Operator_Plus",
        "Operator_Minus",
        0x5D0870,
        28,
        32,
        (28,),
        0x50CB30,
    ),
    "functionTable": (
        "Func_GetPersoAbsolutePosition",
        "Func_GetAngleAroundZToPerso",
        0x5D0BF0,
        236,
        56,
        (44,),
        0x50CC00,
    ),
    "procedureTable": (
        "Proc_PlayerIsDead",
        "Proc_ChangeInitPosition",
        0x5D3F90,
        441,
        60,
        (44,),
        0x50CCB0,
    ),
    "metaActionTable": (
        "Action_IncrementalTurn2",
        "Action_IncrementalTurn",
        0x5DA840,
        73,
        60,
        (40, 44),
        0x50CDF0,
    ),
    "keywordTable": ("If", "Then", 0x5DA6F0, 12, 28, (16,), 0x50CD60),
    "fieldTable": ("Position", "Orientation", 0x5D06B0, 12, 32, (24, 28), 0x50CA90),
    "dsgVarTypeTable": ("Boolean", "_128To127", 0x5CE548, 26, 36, (28, 32), 0x50A440),
}


def catalog():
    manifest = (
        (ROOT / "original-game-decompiled/native/native-files.jsonl")
        .read_text()
        .splitlines()
    )
    sources = {}
    for line in manifest:
        r = json.loads(line)
        if r["name"].lower().startswith("alex_") and r.get("format") != "NE":
            sources[r["sha256"]] = ROOT / r["aliases"][0]
    for p in (ROOT / "original-game-decompiled/native/derived").rglob("*"):
        if p.suffix.lower() not in (".exe", ".icd", ".pe") or not p.is_file():
            continue
        sources[sha(p.read_bytes())] = p
    output = {}
    names = {}
    for digest, path in sources.items():
        data = path.read_bytes()
        if data[:2] != b"MZ":
            continue
        pe = struct.unpack_from("<I", data, 0x3C)[0]
        if data[pe : pe + 4] != b"PE\0\0":
            continue
        n = struct.unpack_from("<H", data, pe + 6)[0]
        opt_len = struct.unpack_from("<H", data, pe + 20)[0]
        imagebase = struct.unpack_from("<I", data, pe + 52)[0]
        sections = []
        for i in range(n):
            pos = pe + 24 + opt_len + i * 40
            vsize, rva, length, filepos = struct.unpack_from("<4I", data, pos + 8)
            flags = struct.unpack_from("<I", data, pos + 36)[0]
            sections.append((filepos, length, imagebase + rva, vsize, flags))
        image = {}
        for name, (
            first,
            second,
            expected,
            count,
            stride,
            handler_offsets,
            evidence,
        ) in TABLES.items():
            first = first.encode() + b"\0"
            second = second.encode() + b"\0"
            hits = []
            start = 0
            while (ix := data.find(first, start)) != -1:
                if data[ix + stride : ix + stride + len(second)] == second:
                    hits.append(ix)
                start = ix + len(first)
            if not hits:
                continue
            if len(hits) != 1:
                raise ValueError(f"{path}: duplicate {name} pattern")
            pos = hits[0]
            sec = next(
                s
                for s in sections
                if s[0] <= pos and pos + count * stride <= s[0] + s[1]
            )
            base = sec[2] + pos - sec[0]
            if digest == PRIMARY and base != expected:
                raise ValueError(
                    f"{name} address disagrees with exported lookup function"
                )
            entries = []
            for idx in range(count):
                off = pos + idx * stride
                label = data[off : off + stride].split(b"\0", 1)[0].decode("ascii")
                if not label or not label.isprintable():
                    raise ValueError(f"{name} malformed in {path} index {idx}")
                handlers = [
                    struct.unpack_from("<I", data, off + i)[0] for i in handler_offsets
                ]
                for h in handlers:
                    if h and not any(
                        s[2] <= h < s[2] + s[3] and s[4] & 0x20000000 for s in sections
                    ):
                        raise ValueError(
                            f"non-code function pointer {h:08x} in {name}, {label}"
                        )
                entries.append(
                    dict(
                        id=idx,
                        name=label,
                        va=f"{base + idx * stride:08x}",
                        file_offset=off,
                        handlers=[f"{h:08x}" if h else None for h in handlers],
                    )
                )
            image[name] = dict(
                base=f"{base:08x}",
                stride=stride,
                offsets=handler_offsets,
                entries=entries,
                primary_lookup_va=f"{evidence:08x}",
            )
        if image and len(image) != len(TABLES):
            raise ValueError(f"{path}: incomplete name table set: {list(image)}")
        if image:
            n = {k: [e["name"] for e in v["entries"]] for k, v in image.items()}
            key = sha(json.dumps(n, sort_keys=True).encode())
            names[key] = n
        else:
            key = None
        output[digest] = dict(
            path=str(path.relative_to(ROOT)), name_set=key, tables=image
        )
    if len(names) != 1:
        raise ValueError(
            "table names differ between plain engines; resolve edition-specific lookups"
        )
    return dict(
        primary_module=PRIMARY, modules=output, names=next(iter(names.values()))
    )


if __name__ == "__main__":
    report = catalog()
    write_json(OUT / "native-opcodes.json", report)
    for digest, r in report["modules"].items():
        print(digest[:12], r["name_set"])
