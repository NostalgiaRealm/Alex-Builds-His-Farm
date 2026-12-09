#!/usr/bin/env python3
"""Join SND/RTS event pointer writes to the original AI scripts and BNM event/resource records."""

from collections import defaultdict
from functools import lru_cache
import gzip
import json
from pathlib import Path
import struct
from openspace import ROOT, OUT, blocks, ci, relocation, sha, source, write_json

AUDIO = ROOT / "original-game-decompiled/audio"


@lru_cache(maxsize=512)
def bank(digest):
    return json.loads((AUDIO / "banks" / (digest + ".json")).read_text())


def bank_paths():
    result = defaultdict(dict)
    for line in (AUDIO / "bank-paths.jsonl").read_text().splitlines():
        row = json.loads(line)
        if not row["tree_id"].lower().endswith(".iso"):
            continue
        path = Path(row["path"])
        pieces = [p.casefold() for p in path.parts]
        if len(pieces) == 4 and pieces[2] == "sound":
            tag = None
        elif len(pieces) == 5 and pieces[2] == "soundmemory":
            tag = pieces[3]
        else:
            continue
        num = int(path.stem.split("_")[1])
        result[(row["edition"], tag)][num] = row
    return result


def events_for(bank_index, edition, language):
    mapping = bank_index[(edition, None)] | bank_index[(edition, language.casefold())]
    cache = {}

    def follow(event, seen=()):
        if event in seen:
            return dict(cycle=f"{event:08x}")
        if event == 0xFFFFFFFF:
            return dict(null=True)
        row = mapping.get(event >> 16)
        if row is None:
            return dict(missing_bank=event >> 16)
        rec = bank(row["sha256"])["event_records"][event & 0xFFFF]
        w = rec["words"]
        typ = w[1]
        item = dict(event_bank_sha256=row["sha256"], event_offset=rec["at"], type=typ)
        if typ == 2:
            item["sub_event"] = follow(w[2], seen + (event,))
            return item
        if typ != 1 or w[2] == 0xFFFFFFFF:
            return item
        src = mapping.get(w[2] >> 16)
        if src is None:
            item["missing_resource_bank"] = w[2] >> 16
            return item
        r = bank(src["sha256"])["resource_records"][w[2] & 0xFFFF]
        item.update(
            resource_bank=src["path"],
            resource_bank_sha256=src["sha256"],
            resource_index=w[2] & 0xFFFF,
            resource_offset=r["at"],
            resource_type=r["type"],
        )
        if r.get("external"):
            item.update(
                filename=r.get("filename"),
                external_sha256=src["external_file_refs"].get(str(r["at"])),
            )
        return item

    def resolve(event):
        if event not in cache:
            cache[event] = follow(event)
        return cache[event]

    return cache, resolve


def script_sites(dest, scene, owner):
    result = {}
    labels = defaultdict(list)
    for b in scene["behaviors"].values():
        for addr in b["scripts"] + [b["schedule"]]:
            if addr:
                labels[addr].append(b["label"])
    with gzip.open(dest / "scripts.txt.gz", "rt") as f:
        addr = None
        for line in f:
            if line.startswith("Script "):
                addr = line.strip().split()[1]
            elif "SoundEventRef" in line and line.startswith(owner + ":"):
                site = line.split()[0]
                saved = int(site.split("@")[1], 16)
                result[saved] = dict(site=site, script=addr, behaviors=labels[addr])
    return result


def main():
    lookup = bank_paths()
    scenes = json.loads((OUT / "scenes.json").read_text())
    output = []
    checked = {}
    for s in scenes:
        ed = s["aliases"][0].split("/")[2]
        raw_folder = ROOT / s["aliases"][0]
        dest = OUT / "scenes" / s["canonical"]
        scene = json.loads((dest / "scene.json").read_text())
        langs = ROOT / "working-media/discs" / ed / "LangData"
        for langdir in sorted(p for p in langs.iterdir() if p.is_dir()):
            key = ed, langdir.name
            if key not in checked:
                checked[key] = events_for(lookup, *key)
            _, resolve = checked[key]
            levels = ci(ci(langdir, "world"), "levels")
            for name, owner, folder in [
                (s["scene"], "level", ci(levels, s["scene"])),
                ("fix", "fix", levels),
            ]:
                if owner == "fix" and s["scene"].lower() != "jardin":
                    continue
                snd = source(folder, name, "snd")
                rts = source(folder, name, "rts")
                original = raw_folder if owner == "level" else raw_folder.parent
                sna = source(original, name, "sna")
                mem = blocks(sna.read_bytes())
                rsites = {
                    v: mod << 8 | part
                    for _, body in relocation(rts.read_bytes())
                    for v, mod, part, _, _ in struct.iter_unpack("<IBBBB", body)
                }
                evs = []
                misses = []
                matched = set()
                scripted = script_sites(dest, scene, owner)
                for i, (ev, site) in enumerate(
                    struct.iter_unpack("<2I", snd.read_bytes())
                ):
                    block = mem.get(rsites.get(site))
                    pos = site - block.base if block else -1
                    record = dict(
                        snd_offset=i * 8, event=f"{ev:08x}", site=f"{site:08x}"
                    )
                    if block and 0 <= pos <= len(block.data) - 4:
                        record.update(sna_block=f"{block.key:04x}", offset=pos)
                    if site in scripted:
                        record.update(scripted[site])
                        matched.add(site)
                    result = resolve(ev)
                    if "missing_bank" in result:
                        misses.append(ev)
                    evs.append(record)
                # A script can refer to an event stored outside this SND overlay.
                # Preserve the remaining sites to distinguish those cases.
                target = (
                    OUT / "sound-sites" / ed / langdir.name / (name.lower() + ".json")
                )
                write_json(
                    target,
                    dict(
                        snd=str(snd.relative_to(ROOT)),
                        snd_sha256=sha(snd.read_bytes()),
                        rts_sha256=sha(rts.read_bytes()),
                        sna_sha256=sha(sna.read_bytes()),
                        sites=evs,
                        script_sites_without_snd_match=[
                            r for va, r in scripted.items() if va not in matched
                        ],
                    ),
                )
                output.append(
                    dict(
                        edition=ed,
                        locale=langdir.name,
                        scene=name,
                        table=str(target.relative_to(OUT)),
                        records=len(evs),
                        script_sites=len(matched),
                        unmatched_script_sites=len(scripted) - len(matched),
                        missing_bank_events=sorted(set(misses)),
                    )
                )
    for (ed, lang), (events, _) in checked.items():
        write_json(
            OUT / "sound-sites" / ed / lang / "events.json",
            {f"{v:08x}": r for v, r in sorted(events.items())},
        )
    write_json(OUT / "sound-sites.json", output)
    print(
        len(output),
        "tables",
        sum(e["records"] for e in output),
        "writes",
        sum(e["script_sites"] for e in output),
        "matched AI sites",
    )


if __name__ == "__main__":
    main()
