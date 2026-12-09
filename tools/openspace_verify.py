#!/usr/bin/env python3
"""Check the extracted scene inventories and follow a garden behavior back to the original bytes."""

from collections import Counter
import gzip
import json
import struct
from openspace import (
    OUT,
    ROOT,
    RAYMAP,
    blocks,
    raymap_tables,
    relocation,
    sha,
    source,
    write_json,
)


def load(path):
    return json.loads(path.read_text())


def bucket(raw_dir, scene):
    # Re-read the original SNA blocks and relocations. Checks use the saved source
    # addresses and raw node words rather than re-running the scene traversal.
    sna = source(raw_dir, raw_dir.name, "sna")
    contents = blocks(sna.read_bytes())
    rb = relocation(source(raw_dir, raw_dir.name, "rtb").read_bytes())
    pointer_sites = {
        v: (mod << 8 | part)
        for _, buf in rb
        for v, mod, part, _, _ in struct.iter_unpack("<IBBBB", buf)
    }

    def lookup(desc):
        raw = desc.split(":", 1)[1]
        loc, va = raw.split("@")
        key, offset = map(lambda s: int(s, 16), loc.split("+"))
        block = contents[key]
        assert int(va, 16) == block.base + offset
        return block, offset

    p, actor = next(
        (k, a) for k, a in scene["actors"].items() if a["names"][2] == "iSeau_Jardin"
    )
    model = scene["ai_models"][actor["model"]]
    rule = model["behaviors"][0]
    target = model["behaviors"][1]
    script = scene["behaviors"][rule]["schedule"]
    block, offset = lookup(script)
    nodes = [struct.unpack_from("<IHBB", block.data, offset + i * 8) for i in range(5)]
    # Procedure, action reference, procedure, behavior reference, depth-zero sentinel.
    assert [(n[2], n[3]) for n in nodes] == [(1, 4), (2, 25), (1, 4), (2, 32), (0, 8)]
    assert [nodes[i][0] for i in (0, 2)] == [221, 212]
    assert pointer_sites[block.base + offset + 8] == 0x0501
    assert pointer_sites[block.base + offset + 24] == 0x1101
    assert nodes[3][0] == int(target.split("@")[1], 16)
    action = nodes[1][0]
    action_block = contents[0x0501]
    assert action_block.base <= action < action_block.base + len(action_block.data)
    family = scene["names"][0][actor["ids"][0]]
    assert family == "nc99"
    return dict(
        scene_input=str(sna.relative_to(ROOT)),
        sha256=sha(sna.read_bytes()),
        actor=p,
        model=actor["model"],
        rule=rule,
        schedule=script,
        raw_node_bytes=block.data[offset : offset + 40].hex(),
        action_target=f"{action:08x}",
        next_rule=target,
        block_header_offset=block.header,
        decompressed_offset=offset,
        procedure_ids=[221, 212],
    )


def main():
    scenes = load(OUT / "scenes.json")
    raymap = load(
        RAYMAP
        / "Assets/WebGLTemplates/RaymapTemplate/json/raymap/playmobil_alex/pc.json"
    )
    required = {e["level"].casefold() for e in raymap["levels"]}
    by_edition = {}
    examples = {}
    totals = Counter()
    for entry in scenes:
        p = ROOT / entry["aliases"][0]
        edition = entry["aliases"][0].split("/")[2]
        stem = entry["scene"].casefold()
        by_edition.setdefault(edition, set()).add(stem)
        scene = load(OUT / "scenes" / entry["canonical"] / "scene.json")
        files = {
            str((ROOT / k).relative_to(ROOT)): sha((ROOT / k).read_bytes())
            for k in scene["inputs"]
        }
        assert files == scene["inputs"]
        for k in ("objects", "actors", "models", "behaviors", "scripts", "nodes"):
            totals[k] += entry[k]
        assert not entry["unmapped"], entry
        for model in scene["ai_models"].values():
            assert all(x in scene["behaviors"] for x in model["behaviors"])
        for b in scene["behaviors"].values():
            for ptr in b["scripts"] + [b["schedule"]]:
                assert ptr is None or ptr in scene["script_index"]
        with gzip.open(
            OUT / "scenes" / entry["canonical"] / "scripts.txt.gz", "rt"
        ) as f:
            assert sum(l.startswith("Script ") for l in f) == scene["script_count"]
        if stem == "jardin":
            examples[edition] = bucket(p, scene)
    assert all(v == required for v in by_edition.values()) and len(by_edition) == 4
    ops = load(OUT / "native-opcodes.json")
    native = ops["names"]
    tables = raymap_tables()
    differences = {}
    for table, names in native.items():
        ref = tables[table]
        differences[table] = dict(
            native=len(names),
            raymap=len(ref),
            different_at_shared_indices=sum(x != y for x, y in zip(names, ref)),
        )
    proc = ops["modules"][ops["primary_module"]]["tables"]["procedureTable"]["entries"]
    cases = {}
    for e in load(OUT / "localization.json"):
        path = e["aliases"][0]
        if "langdata/" not in path.lower() or not path.lower().endswith(
            "/bkgd/bkgd.lng"
        ):
            continue
        locale = path.split("/LangData/")[1].split("/")[0]
        loc = load(OUT / "localization" / (e["canonical"] + ".json"))
        sample = next(
            s
            for s in loc["strings"]
            if len(s["text"]) > 20 and "cd" in s["text"].lower()
        )
        cases[locale] = dict(source=path, sha256=e["lng_sha256"], text=sample)
    assert set(cases) == {
        "Dutch",
        "English",
        "French",
        "German",
        "Brazil",
        "Spanish",
        "Italian",
    }
    result = dict(
        checked_scenes=len(scenes),
        editions={k: sorted(v) for k, v in by_edition.items()},
        totals_including_shared_fix_occurrences=totals,
        static_localization_samples=cases,
        opcode_table_comparison=differences,
        verified_garden_samples=examples,
        procedure_records={i: proc[i] for i in (221, 212)},
    )
    write_json(OUT / "verification.json", result)
    print(
        f"{len(scenes)} unique assemblies, {len(examples)} checked garden scripts, {len(cases)} localized menu images"
    )


if __name__ == "__main__":
    main()
