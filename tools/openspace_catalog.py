#!/usr/bin/env python3
"""Catalog each distinct scene assembly, localized memory image and texture archive from project copies."""

import argparse
from collections import defaultdict
from functools import lru_cache
import gzip
import json
import re
import struct

from openspace import (
    OUT,
    ROOT,
    RAYMAP,
    blocks,
    ci,
    decode_level,
    opcode_tables,
    relocation,
    sha,
    source,
    u32,
    write_json,
)


@lru_cache(maxsize=8192)
def fingerprint(path):
    return sha(path.read_bytes())


def path_key(p):
    return str(p.relative_to(ROOT))


def write_scripts(path, scripts):
    with (
        path.open("wb") as stream,
        gzip.GzipFile(filename="", fileobj=stream, mode="wb", mtime=0) as zipped,
    ):
        for addr, lines in scripts.items():
            zipped.write(("\nScript " + addr + "\n" + "\n".join(lines) + "\n").encode())


def game_scenes(roots):
    catalog = json.loads(
        (
            RAYMAP
            / "Assets/WebGLTemplates/RaymapTemplate/json/raymap/playmobil_alex/pc.json"
        ).read_text()
    )
    levels = {x["level"].casefold(): x for x in catalog["levels"]}
    groups = {}
    for root in roots:
        for f in root.rglob("*"):
            if f.name.casefold() != "fix.sna":
                continue
            for folder in sorted(p for p in f.parent.iterdir() if p.is_dir()):
                if ci(folder, folder.name + ".sna") is None:
                    continue
                inputs = [f, source(f.parent, "fix", "rtb")]
                inputs += [
                    source(folder, folder.name, ext)
                    for ext in ("sna", "rtb", "rtp", "gpt")
                ]
                extra = ci(folder, "fixlvl.rtb")
                if extra:
                    inputs.append(extra)
                key = sha("\n".join(fingerprint(p) for p in inputs).encode())
                groups.setdefault(key, []).append(folder)
    output = []
    tables = opcode_tables()
    for key, folders in groups.items():
        folder = folders[0]
        dest = OUT / "scenes" / key
        dest.mkdir(exist_ok=True, parents=True)
        result, scripts = decode_level(folder, tables)
        if result["scene"].casefold() != folder.name.casefold():
            raise ValueError(f"embedded map {result['scene']!r} in {folder.name!r}")
        result["script_index"] = {s: len(lines) - 1 for s, lines in scripts.items()}
        write_json(dest / "scene.json", result)
        write_scripts(dest / "scripts.txt.gz", scripts)
        output.append(
            dict(
                scene=result["scene"],
                raymap=levels.get(folder.name.casefold()),
                aliases=[path_key(p) for p in folders],
                canonical=key,
                objects=len(result["objects"]),
                actors=len(result["actors"]),
                models=len(result["ai_models"]),
                behaviors=len(result["behaviors"]),
                scripts=len(scripts),
                nodes=sum(result["node_type_counts"].values()),
                unresolved=result["unresolved_relocations"],
                unmapped=result["unmapped_operations"],
            )
        )
    write_json(OUT / "scenes.json", output)
    return len(output)


def text_at(data, pos):
    end = data.find(b"\0", pos, pos + 4096)
    if end == -1 or end - pos < 2:
        return None
    raw = data[pos:end]
    if any(c < 32 and c not in (9, 10, 13) for c in raw):
        return None
    s = raw.decode("cp1252", "replace")
    if "\ufffd" in s or not any(c.isalpha() for c in s):
        return None
    return s


def locale_image(f):
    b = blocks(f.read_bytes())
    # Every LNG has the section layout of an SNA. Collect strings reached by a
    # declared RTG pointer before examining strings adjacent to opaque records.
    table = source(f.parent, f.stem, "rtg")
    links = {}
    pointers = {}
    dlg = source(f.parent, f.stem, "dlg").read_bytes()
    rtd = source(f.parent, f.stem, "rtd").read_bytes()
    targets = {
        v: (mod << 8 | part)
        for _, body in relocation(rtd)
        for v, mod, part, _, _ in struct.iter_unpack("<IBBBB", body)
    }
    unres = defaultdict(int)
    for src, buf in relocation(table.read_bytes()):
        for value, mod, idx, _, _ in struct.iter_unpack("<IBBBB", buf):
            dest_key = mod << 8 | idx
            block = b.get(src)
            dest = b.get(dest_key)
            pos = value - (block.base if block else 0)
            if block is None or not 0 <= pos <= len(block.data) - 4:
                unres[f"source {src:04x}"] += 1
                continue
            raw = u32(block.data, pos)
            index = raw - (dest.base if dest else 0)
            if dest is None or not 0 <= index < len(dest.data):
                unres[f"target {dest_key:04x}"] += 1
                continue
            pointers[(src, pos)] = (dest_key, index)
            text = text_at(dest.data, index)
            if text:
                links.setdefault((dest_key, index), []).append(f"{src:04x}+{pos:06x}")
    strings = []
    for key, block in b.items():
        if not block.data:
            continue
        found = {i for k, i in links if k == key}
        # Many menu labels are fixed records, including signed coordinates immediately before
        # the string. Do not lose their beginning through an overly liberal CP1252 byte range.
        for match in re.finditer(rb"[\x20-\x7e\xa0-\xff]{3,}\x00", block.data):
            start = match.start()
            if not any(start <= ptr < match.end() for ptr in found):
                found.add(start)
        for start in sorted(found):
            text = text_at(block.data, start)
            if text and text.strip() and len(set(text)) > 1:
                strings.append(
                    dict(
                        block=f"{key:04x}",
                        offset=start,
                        saved_address=f"{block.base + start:08x}",
                        text=text,
                        rtg_sources=links.get((key, start), []),
                    )
                )
    slots = []
    for i, (value,) in enumerate(struct.iter_unpack("<I", dlg)):
        target_key = targets.get(value)
        block = b.get(target_key)
        item = dict(slot=i, value=f"{value:08x}")
        if block and block.base <= value < block.base + len(block.data):
            index = value - block.base
            item["target"] = f"{target_key:04x}+{index:06x}"
            text_target = pointers.get((target_key, index))
            if text_target and text_target[0] == 0x1300 and target_key == 0x1300:
                data = b[text_target[0]].data
                start = text_target[1]
                end = data.find(b"\0", start)
                if end >= start and all(
                    c >= 32 or c in (9, 10, 13) for c in data[start:end]
                ):
                    item["text"] = data[start:end].decode("cp1252", "replace")
                    item["text_target"] = f"{text_target[0]:04x}+{start:06x}"
        slots.append(item)
    return dict(
        dlg_slots=slots,
        blocks=[
            dict(
                module=k >> 8,
                block=k & 255,
                header_offset=x.header,
                base=f"{x.base:08x}",
                size=len(x.data),
                sha256=sha(x.data),
            )
            for k, x in b.items()
        ],
        strings=strings,
        unresolved_relocations=unres,
    )


def game_locales(roots):
    groups = defaultdict(list)
    for root in roots:
        for p in root.rglob("*"):
            if p.suffix.lower() != ".lng" or "levels" not in {
                i.casefold() for i in p.parts
            }:
                continue
            rtg = source(p.parent, p.stem, "rtg")
            groups[
                (
                    fingerprint(p),
                    fingerprint(rtg),
                    fingerprint(source(p.parent, p.stem, "dlg")),
                    fingerprint(source(p.parent, p.stem, "rtd")),
                )
            ].append(p)
    output = []
    for (lng, rtg, dlg, rtd), paths in sorted(groups.items()):
        key = sha((lng + rtg + dlg + rtd).encode())
        data = locale_image(paths[0])
        write_json(OUT / "localization" / f"{key}.json", data)
        output.append(
            dict(
                lng_sha256=lng,
                rtg_sha256=rtg,
                dlg_sha256=dlg,
                rtd_sha256=rtd,
                canonical=key,
                aliases=[path_key(p) for p in paths],
                strings=len(data["strings"]),
            )
        )
    write_json(OUT / "localization.json", output)
    return len(output)


def cnt_index(path):
    raw = path.read_bytes()
    nd, nf, xor, check, key = struct.unpack_from("<IIBBB", raw)
    if nd > 20000 or nf > 1000000:
        raise ValueError("CNT count exceeds supported format")
    pos = 11
    dirs = []
    checkval = 0

    def name():
        nonlocal pos
        size = u32(raw, pos)
        start = pos + 4
        pos = start + size
        buf = raw[start:pos]
        if len(buf) != size:
            raise ValueError("truncated CNT name")
        if xor:
            buf = bytes(x ^ key for x in buf)
        return buf

    for _ in range(nd):
        buf = name()
        if check:
            checkval = (checkval + sum(buf)) & 255
        dirs.append(buf.decode("cp1252"))
    if raw[pos] != checkval:
        raise ValueError("CNT directory checksum failed")
    pos += 1
    entries = []
    for _ in range(nf):
        idx = struct.unpack_from("<i", raw, pos)[0]
        pos += 4
        member = name().decode("cp1252")
        enc, checksum, start, length = struct.unpack_from("<4sIII", raw, pos)
        pos += 16
        end = start + length
        if end > len(raw):
            raise ValueError("CNT content outside file")
        payload = bytearray(raw[start:end])
        aligned = length & ~3
        for i, k in enumerate(enc):
            data = payload[i:aligned:4]
            payload[i:aligned:4] = data.translate(bytes(j ^ k for j in range(256)))
        entries.append(
            dict(
                path=(dirs[idx] + "\\" if idx >= 0 else "") + member,
                offset=start,
                size=length,
                xor_key=enc.hex(),
                stored_checksum=checksum,
                decoded_sha256=sha(payload),
            )
        )
    return dict(index_bytes=pos, file_bytes=len(raw), members=entries)


def disc_index(path):
    # FIX.CNT contains a separate counted directory and file index. Its byte lengths
    # and counts can be checked against the actual directory entries on the disc.
    raw = path.read_bytes()
    key = bytes.fromhex("e00aeaae")
    length = u32(bytes(x ^ k for x, k in zip(raw[:4], key)), 0)
    if not 8 <= length <= len(raw):
        raise ValueError("FIX.CNT index extent")
    data = bytes(value ^ key[i % 4] for i, value in enumerate(raw[:length]))
    _, nd, nf = struct.unpack_from("<IHH", data)
    pos = 8
    dirs = []
    for _ in range(nd):
        n = data[pos]
        pos += 1
        dirs.append(data[pos : pos + n].decode("cp1252"))
        pos += n
    files = []
    disc = path.parents[3]
    originals = {
        p.relative_to(disc).as_posix().casefold(): p.stat().st_size
        for p in disc.rglob("*")
        if p.is_file()
    }
    for _ in range(nf):
        idx, n = struct.unpack_from("<HB", data, pos)
        pos += 3
        name = data[pos : pos + n].decode("cp1252")
        pos += n
        size = u32(data, pos)
        pos += 4
        member = (dirs[idx] + name).replace(chr(92), "/")
        files.append(
            dict(
                path=member,
                indexed_size=size,
                observed_size=originals.get(member.casefold()),
            )
        )
    if pos != length:
        raise ValueError("FIX.CNT parsed length mismatch")
    return dict(
        kind="disc path and size index",
        index_bytes=length,
        file_bytes=len(raw),
        members=files,
        remaining_bytes=len(raw) - length,
        remaining_sha256=sha(raw[length:]),
    )


def resource_indexes(roots):
    groups = defaultdict(list)
    textgroups = defaultdict(list)
    for root in roots:
        for p in root.rglob("*"):
            parts = {s.casefold() for s in p.parts}
            if "gamedata" not in parts:
                continue
            if p.name.casefold() in ("textures.cnt", "vignette.cnt", "fix.cnt"):
                groups[fingerprint(p)].append(p)
            elif p.suffix.casefold() == ".dsc" or p.name.casefold() == "gamedsc.bin":
                textgroups[fingerprint(p)].append(p)
    output = []
    for key, paths in sorted(groups.items()):
        p = paths[0]
        record = disc_index(p) if p.name.casefold() == "fix.cnt" else cnt_index(p)
        write_json(OUT / "resources" / f"{key}.json", record)
        output.append(
            dict(
                sha256=key,
                aliases=[path_key(i) for i in paths],
                members=len(record["members"]),
            )
        )
    write_json(OUT / "resources.json", output)
    output = []
    for key, paths in sorted(textgroups.items()):
        p = paths[0]
        raw = p.read_bytes()
        record = dict(sha256=key, aliases=[path_key(i) for i in paths])
        if p.suffix.casefold() == ".dsc":
            record["text"] = raw.decode("cp1252").splitlines()
        else:
            fields = (
                "dll",
                "game_data",
                "world",
                "levels",
                "sound",
                "savegame",
                "textures1",
                "textures2",
                "vignettes",
                "options",
                "vignette_container",
                "texture_container",
            )
            record["fields"] = {}
            pos = 0
            for label in fields + (
                "header_bytes",
                "default_settings",
                "current_settings",
                "first_level",
            ):
                if label == "header_bytes":
                    record["fields"][label] = raw[pos : pos + 6].hex()
                    pos += 6
                    continue
                n = raw[pos]
                record["fields"][label] = (
                    raw[pos + 1 : pos + 1 + n].rstrip(b"\0").decode("cp1252")
                )
                pos += 1 + n
            record["trailing_bytes_hex"] = raw[pos:].hex()
        output.append(record)
    write_json(OUT / "descriptors.json", output)
    return len(groups), len(textgroups)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tasks", nargs="*", choices=["scenes", "locales", "resources"])
    opts = parser.parse_args()
    roots = [ROOT / "working-media/discs", ROOT / "working-media/trees"]
    for task in opts.tasks or ["scenes", "locales", "resources"]:
        fn = {
            "scenes": game_scenes,
            "locales": game_locales,
            "resources": resource_indexes,
        }[task]
        print(task, fn(roots), flush=True)
