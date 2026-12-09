#!/usr/bin/env python3
"""Inspect the PC Alex Montréal memory images, using the supplied Raymap revision as a format reference."""

import argparse
from collections import Counter
import ctypes
from dataclasses import dataclass
from functools import lru_cache
import hashlib
import json
import math
from pathlib import Path
import re
import struct
import zlib

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "original-game-decompiled/openspace"
RAYMAP = ROOT / "working-media/references/openspace/raymap"
LZO = ctypes.CDLL("liblzo2.so.2").lzo1x_decompress_safe
LZO.argtypes = [
    ctypes.c_void_p,
    ctypes.c_size_t,
    ctypes.c_void_p,
    ctypes.POINTER(ctypes.c_size_t),
    ctypes.c_void_p,
]
LZO.restype = ctypes.c_int


def u32(data, offset):
    return struct.unpack_from("<I", data, offset)[0]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=1) + "\n")


def packed(data, at, size):
    flag, clen, csum, plen, psum = struct.unpack_from("<5I", data, at)
    cdata = data[at + 20 : at + 20 + clen]
    if plen != size or len(cdata) != clen or zlib.adler32(cdata) != csum:
        raise ValueError(f"compressed block size or checksum at {at:#x}")
    if flag:
        n = ctypes.c_size_t(plen)
        out = ctypes.create_string_buffer(plen)
        ret = LZO(cdata, clen, out, ctypes.byref(n), None)
        if ret or n.value != plen:
            raise ValueError(f"LZO result {ret}, length {n.value}, expected {plen}")
        plain = out.raw
    else:
        plain = cdata
    if len(plain) != plen or zlib.adler32(plain) != psum:
        raise ValueError(f"plain block size or checksum at {at:#x}")
    return plain, at + 20 + clen


@dataclass
class Block:
    key: int
    base: int
    header: int
    data: bytes


@lru_cache(maxsize=3)
def blocks(data):
    out = {}
    at = 0
    while at < len(data):
        start = at
        mod, part, base = struct.unpack_from("<BBI", data, at)
        at += 6
        key = mod << 8 | part
        plain = b""
        if base != 0xFFFFFFFF:
            size = u32(data, at + 12)
            at += 16
            if size:
                plain, at = packed(data, at, size)
        if key in out:
            raise ValueError(f"duplicate block {key:#x}")
        out[key] = Block(key, base, start, plain)
    return out


@lru_cache(maxsize=4)
def relocation(data):
    out = []
    at = 1
    for _ in range(data[0]):
        # Montréal's reader shortens the table when the stream ends on a block boundary.
        if at == len(data):
            break
        mod, part, count = struct.unpack_from("<BBI", data, at)
        at += 6
        if not count:
            continue
        plain, at = packed(data, at, count * 8)
        out.append((mod << 8 | part, plain))
    if at != len(data):
        raise ValueError("trailing relocation bytes")
    return out


def ci(folder, name):
    return next(
        (p for p in folder.iterdir() if p.name.casefold() == name.casefold()), None
    )


def source(folder, name, ext):
    path = ci(folder, f"{name}.{ext}")
    if path is None:
        raise ValueError(f"missing {name}.{ext} under {folder}")
    return path


def address(key, delta):
    return ((key + 1) << 32) + delta


def split(address):
    return (address >> 32) - 1, address & 0xFFFFFFFF


class Memory:
    def __init__(self, base_folder, level_folder):
        self.by_key = {}
        self.owner = {}
        self.pointers = {}
        self.unresolved = Counter()
        self.gpt_ptrs = {}
        self.inputs = {}
        self.relocation_counts = Counter()
        name = level_folder.name
        groups = []
        for label, folder, prefix in [
            ("fix", base_folder, "fix"),
            ("level", level_folder, name),
        ]:
            data = self.read_file(source(folder, prefix, "sna"))
            image = blocks(data)
            groups.append(image)
            for key, block in image.items():
                if block.data:
                    if key in self.by_key:
                        raise ValueError(f"overlapping owner for {key}")
                    self.by_key[key] = block
                    self.owner[key] = label
        for group, folder, prefix in zip(
            groups, (base_folder, level_folder), ("fix", name)
        ):
            self.rtb(self.read_file(source(folder, prefix, "rtb")), group)
        fixlvl = ci(level_folder, "FixLvl.rtb")
        if fixlvl:
            self.rtb(self.read_file(fixlvl), groups[0])
        self.gpt = self.read_file(source(level_folder, name, "gpt"))
        for _, body in relocation(self.read_file(source(level_folder, name, "rtp"))):
            for value, mod, part, _, _ in struct.iter_unpack("<IBBBB", body):
                key = mod << 8 | part
                ptr = self.resolve(groups[1], key, value)
                if ptr is not None:
                    self.gpt_ptrs[value] = ptr

    def read_file(self, path):
        data = path.read_bytes()
        self.inputs[str(path.relative_to(ROOT))] = sha(data)
        return data

    def resolve(self, group, key, value):
        target = self.by_key.get(key)
        local = group.get(key)
        if local and target and local.base <= value < local.base + len(target.data):
            return address(key, value - local.base)
        return None

    def rtb(self, data, group):
        for key, body in relocation(data):
            block = self.by_key.get(key)
            local = group.get(key)
            if not block or not local:
                self.unresolved[f"absent relocation source block {key:04x}"] += (
                    len(body) // 8
                )
                continue
            for src, mod, part, _, _ in struct.iter_unpack("<IBBBB", body):
                index = src - local.base
                if not 0 <= index <= len(block.data) - 4:
                    self.unresolved[f"source range {key:04x}"] += 1
                    continue
                target_key = mod << 8 | part
                value = u32(block.data, index)
                target = self.resolve(group, target_key, value)
                self.relocation_counts[f"{key:04x}"] += 1
                if target is not None:
                    self.pointers[address(key, index)] = target
                else:
                    self.unresolved[f"target {target_key:04x}"] += 1

    def raw(self, a, n):
        k, p = split(a)
        buf = self.by_key[k].data
        if p + n > len(buf):
            raise ValueError(f"{k:04x}+{p:x} outside block")
        return buf[p : p + n]

    def word(self, a):
        return u32(self.raw(a, 4), 0)

    def ptr(self, a):
        return self.pointers.get(a)

    def text(self, a):
        if not a:
            return None
        k, pos = split(a)
        buf = self.by_key[k].data
        end = buf.index(0, pos)
        return buf[pos:end].decode("cp1252", "replace")

    def describe(self, a):
        if a is None:
            return None
        key, index = split(a)
        return f"{self.owner[key]}:{key:04x}+{index:06x}@{self.by_key[key].base + index:08x}"

    def gptr(self, i):
        return self.gpt_ptrs.get(u32(self.gpt, i))

    def linked(self, tail, n, field=4):
        result = []
        visited = set()
        while tail is not None and tail not in visited and len(result) < n:
            result.append(tail)
            visited.add(tail)
            tail = self.ptr(tail + field)
        if len(result) != n:
            raise ValueError(f"linked list expected {n}, found {len(result)}")
        return list(reversed(result))


def raymap_tables():
    cs = (RAYMAP / "Assets/Scripts/OpenSpace/AI/AITypes/AITypes_Hype.cs").read_text(
        encoding="utf-8-sig"
    )
    cs = re.sub(r"//[^\n]*|/\*.*?\*/", "", cs, flags=re.S)
    tables = {}
    for name, body in re.findall(r"(\w+)\s*=\s*new\s+[\w.]+\[\]\s*\{(.*?)\}", cs, re.S):
        if name == "dsgVarTypeTable":
            tables[name] = re.findall(r"DsgVarType\.(\w+)", body)
        elif name == "nodeTypes":
            tables[name] = re.findall(r"ScriptNode.NodeType\.(\w+)", body)
        else:
            tables[name] = re.findall(r'"([^"]*)"', body)
    return tables


def opcode_tables():
    # Keep Raymap's node-kind and storage-type enumerations. Numeric DSL slots
    # use the names physically embedded in Alex's matching interpreter binaries.
    tables = raymap_tables()
    native = json.loads((OUT / "native-opcodes.json").read_text())["names"]
    tables.update({k: v for k, v in native.items() if k != "dsgVarTypeTable"})
    tables["nativeDsgVarNames"] = native["dsgVarTypeTable"]
    return tables


def decode_level(folder, tables):
    m = Memory(folder.parent, folder)
    names = []
    for i in range(3):
        hdr = 0x38 + i * 12
        entries = m.linked(m.gptr(hdr + 4), u32(m.gpt, hdr + 8))
        names.append([m.text(m.ptr(e + 12)) for e in entries])
    objects, actors, models, behaviors, scripts = {}, {}, {}, {}, {}
    script_nodes = {}
    words = Counter()
    unmapped = Counter()
    kinds = tables["nodeTypes"]
    operations = {
        "KeyWord": "keyword",
        "Function": "function",
        "Procedure": "procedure",
        "Condition": "condition",
        "Operator": "operator",
        "MetaAction": "metaAction",
        "Field": "field",
    }

    def read_script(a):
        if not a or a in scripts:
            return
        pos = a
        last = 0
        lines = []
        while True:
            value, pad, depth, index = struct.unpack("<IHBB", m.raw(pos, 8))
            if depth == 0:
                break
            if depth > last + 1:
                raise ValueError(
                    f"script depth {depth} after {last} at {m.describe(pos)}"
                )
            last = depth
            kind = kinds[index] if index < len(kinds) else f"Unknown{index}"
            ref = m.ptr(pos)
            label = f"{kind}[{value}]"
            if kind in operations:
                slots = tables[operations[kind] + "Table"]
                if value < len(slots):
                    label = slots[value]
                else:
                    unmapped[label] += 1
            elif ref:
                label = f"{kind}({m.describe(ref)})"
                if kind == "String":
                    label = f"{kind}({m.text(ref)!r})"
            elif kind == "Real":
                label = repr(struct.unpack("<f", struct.pack("<I", value))[0])
            elif kind == "Constant":
                label = str(struct.unpack("<i", struct.pack("<I", value))[0])
            if kind.startswith("Unknown"):
                unmapped[kind] += 1
            words[kind] += 1
            lines.append(
                f"{m.describe(pos)}  {index:02x} {value:08x} {pad:04x} {depth:2d}  "
                + "  " * (depth - 1)
                + label
            )
            pos += 8
        lines.append(f"{m.describe(pos)}  END  {m.raw(pos, 8).hex()}")
        scripts[a] = m.describe(a)
        script_nodes[a] = lines

    def variable_data(slot, kind):
        formats = {
            "Boolean": "B",
            "Byte": "b",
            "UByte": "B",
            "Short": "h",
            "UShort": "H",
            "Int": "i",
            "UInt": "I",
            "Float": "f",
            "Vector": "3f",
            "Text": "i",
            "Caps": "I",
            "Way": "I",
        }
        if kind in formats:
            fmt = "<" + formats[kind]
            values = list(struct.unpack(fmt, m.raw(slot, struct.calcsize(fmt))))
            values = [
                v if not isinstance(v, float) or math.isfinite(v) else str(v)
                for v in values
            ]
            return values[0] if len(values) == 1 else values
        if kind.endswith("Array"):
            element, count = struct.unpack("<IB", m.raw(slot, 5))
            names = tables["dsgVarTypeTable"]
            element_name = (
                names[element] if element < len(names) else f"Unknown{element}"
            )
            stride = 12 if element_name == "Vector" else 4
            if element_name.endswith("Array") or element_name == "List":
                return dict(element=element_name, count=count, address=m.describe(slot))
            return dict(
                element=element_name,
                values=[
                    variable_data(slot + 8 + i * stride, element_name)
                    for i in range(count)
                ],
            )
        if kind == "List":
            current, maximum = m.raw(slot, 2)
            return dict(
                count=current,
                capacity=maximum,
                slots=[
                    m.describe(m.ptr(slot + 4 + i * 4)) or m.word(slot + 4 + i * 4)
                    for i in range(maximum)
                ],
            )
        return m.describe(m.ptr(slot)) or m.word(slot)

    def designer_variables(table):
        if not table:
            return []
        base, definitions = m.ptr(table), m.ptr(table + 4)
        capacity = m.word(table + 8)
        count = m.raw(table + 12, 1)[0]
        if count and not definitions:
            raise ValueError(f"missing variable definitions at {m.describe(table)}")
        names = tables["dsgVarTypeTable"]
        result = []
        for i in range(count):
            offset, typ, save, init = struct.unpack(
                "<4I", m.raw(definitions + i * 16, 16)
            )
            kind = names[typ] if typ < len(names) else f"Unknown{typ}"
            if offset >= capacity:
                raise ValueError(
                    f"variable outside model memory at {m.describe(table)}"
                )
            record = dict(
                index=i,
                offset=offset,
                type_id=typ,
                type=kind,
                script_type=tables["nativeDsgVarNames"][typ],
                save_type=save,
                init_type=init,
            )
            if base:
                record["default"] = variable_data(base + offset, kind)
            result.append(record)
        return result

    def read_model(a, name):
        if not a or a in models:
            return
        models[a] = dict(
            name=name, behaviors=[], designer_variables=m.describe(m.ptr(a + 8))
        )
        models[a]["variables"] = designer_variables(m.ptr(a + 8))
        for kind, offset in [("Rule", 0), ("Reflex", 4)]:
            header = m.ptr(a + offset)
            if not header:
                continue
            start = m.ptr(header)
            n = m.word(header + 4)
            if n > 10000 or (n and not start):
                raise ValueError(
                    f"invalid behavior table at {m.describe(header)} count={n}"
                )
            for i in range(n):
                b = start + 12 * i
                record = dict(label=f"{name}.{kind}[{i}]", schedule=None, scripts=[])
                models[a]["behaviors"].append(m.describe(b))
                behaviors[b] = record
                store = m.ptr(b)
                sched = m.ptr(b + 4)
                count = m.raw(b + 8, 1)[0]
                if count and not store:
                    raise ValueError(f"missing script table at {m.describe(b)}")
                for j in range(count):
                    s = m.ptr(store + j * 4)
                    record["scripts"].append(m.describe(s))
                    read_script(s)
                if sched:
                    s = m.ptr(sched)
                    record["schedule"] = m.describe(s)
                    read_script(s)

    def actor(p, origin):
        if not p or p in actors:
            return
        std = m.ptr(p + 4)
        ids = struct.unpack("<3I", m.raw(std, 12))
        labels = [names[i][v] if v < len(names[i]) else None for i, v in enumerate(ids)]
        brain = m.ptr(p + 16)
        mind = m.ptr(brain) if brain else None
        model = m.ptr(mind) if mind else None
        actors[p] = dict(
            origin=origin,
            names=labels,
            ids=ids,
            standard=m.describe(std),
            brain=m.describe(brain),
            mind=m.describe(mind),
            model=m.describe(model),
        )
        read_model(model, labels[1])
        if mind and model:
            for field, off in [("intelligence", 4), ("reflex", 8)]:
                control = m.ptr(mind + off)
                if control:
                    actors[p][field] = dict(
                        record=m.describe(control),
                        current=m.describe(m.ptr(control + 8)),
                        initial=m.describe(m.ptr(control + 20)),
                    )
            dsgmem = m.ptr(mind + 12)
            if dsgmem:
                for field, off in [("initial_values", 4), ("current_values", 8)]:
                    buf = m.ptr(dsgmem + off)
                    if buf:
                        actors[p][field] = [
                            variable_data(buf + v["offset"], v["type"])
                            for v in models[model]["variables"]
                        ]

    roots = [m.gptr(i) for i in (0x10, 0x14, 0x18)]
    stack = [(r, None) for r in roots if r]
    while stack:
        a, parent = stack.pop()
        if a in objects:
            continue
        typ = m.word(a)
        head, tail, count = m.ptr(a + 8), m.ptr(a + 12), m.word(a + 16)
        children = m.linked(tail, count, 24)
        if children and children[0] != head:
            raise ValueError("child list head mismatch")
        data = m.ptr(a + 4)
        objects[a] = dict(
            type=typ,
            parent=m.describe(parent),
            data=m.describe(data),
            children=[m.describe(ch) for ch in children],
        )
        matrix = m.ptr(a + 32)
        if matrix:
            objects[a]["matrix"] = m.describe(matrix)
            objects[a]["translation"] = struct.unpack("<3f", m.raw(matrix + 4, 12))
        if typ == 4:
            actor(data, m.describe(a))
        stack.extend((c, a) for c in children)
    for entry in m.linked(m.gptr(0x28), u32(m.gpt, 0x2C)):
        actor(m.ptr(entry + 16), "spawnable")

    def describe_dict(d):
        return {m.describe(a): v for a, v in sorted(d.items())}

    result = dict(
        scene=m.gpt[0x5D:0x161].split(b"\x00")[0].decode("cp1252"),
        inputs=m.inputs,
        names=names,
        roots=[m.describe(r) for r in roots],
        objects=describe_dict(objects),
        actors=describe_dict(actors),
        ai_models=describe_dict(models),
        behaviors=describe_dict(behaviors),
        script_count=len(scripts),
        node_type_counts=words,
        unmapped_operations=unmapped,
        unresolved_relocations=m.unresolved,
        blocks=[
            dict(
                owner=m.owner[k],
                block=f"{k:04x}",
                address=f"{b.base:08x}",
                size=len(b.data),
                header_offset=b.header,
                sha256=sha(b.data),
            )
            for k, b in m.by_key.items()
        ],
    )
    return result, describe_dict(script_nodes)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="game World/Levels/<level> directory")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    result, scripts = decode_level(args.folder.resolve(), opcode_tables())
    write_json(args.out / "scene.json", result)
    with (args.out / "scripts.txt").open("w") as f:
        for addr, lines in scripts.items():
            f.write("\nScript " + addr + "\n" + "\n".join(lines) + "\n")
    print(
        result["scene"],
        len(result["objects"]),
        len(result["actors"]),
        len(result["ai_models"]),
        len(scripts),
        sum(result["node_type_counts"].values()),
        result["unmapped_operations"],
    )


if __name__ == "__main__":
    main()
