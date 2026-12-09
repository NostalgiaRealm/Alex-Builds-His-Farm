"""Reconcile per-image coverage and statically observed callback and unresolved flow sites."""

import csv
import json
import re
from collections import Counter

from analyze import NATIVE, ROOT, discover


def csv_rows(file, sep=","):
    with file.open() as stream:
        return list(csv.DictReader(stream, delimiter=sep))


def main():
    variants = {
        r["decoded_sha256"]: r
        for r in json.loads((NATIVE / "retail-code-comparison.json").read_text())
    }
    catalog = json.loads((NATIVE.parent / "media/native-magic.json").read_text())
    rows = []
    for key, paths in sorted(discover().items()):
        mod = NATIVE / "modules" / key
        if not (mod / "summary.json").is_file():
            raise ValueError(f"No native export for {key}")
        summary = json.loads((mod / "summary.json").read_text())
        extra = mod / "supplement"
        supplement = (
            csv_rows(extra / "functions.tsv", "\t")
            if (extra / "functions.tsv").exists()
            else []
        )
        dispatch_file = mod / "dispatch/functions.tsv"
        dispatch = csv_rows(dispatch_file, "\t") if dispatch_file.exists() else []
        extra_bytes = set()
        for item in supplement + dispatch:
            for region in item["body_ranges"].split(";"):
                if not region:
                    continue
                a, b = (int(v, 16) for v in region.split("-"))
                extra_bytes.update(range(a, b + 1))
        gaps = csv_rows(mod / "code_gaps.csv")
        with (mod / "remaining-gaps.csv").open("w", newline="") as stream:
            out = csv.writer(stream)
            out.writerow(
                ["start", "end_inclusive", "length", "original_classification"]
            )
            by_kind = Counter()
            for g in gaps:
                a = int(g["start"], 16)
                end = int(g["end_inclusive"], 16)
                while a <= end:
                    if a in extra_bytes:
                        a += 1
                        continue
                    b = a + 1
                    while b <= end and b not in extra_bytes:
                        b += 1
                    out.writerow(
                        [f"{a:08x}", f"{b - 1:08x}", b - a, g["classification"]]
                    )
                    by_kind[g["classification"]] += b - a
                    a = b
        # The compiler sometimes obtains a target through COM or a table. Retain the site
        # along with any static annotation, including empty targets.
        calls = csv_rows(mod / "calls.csv")
        lookup = {r["call_site"]: r for r in calls}
        unresolved = 0
        with (mod / "indirect-flow.tsv").open("w") as stream:
            stream.write("instruction_va\tfunction_va\tassembly\tstatic_target\n")
            func = ""
            for l in (mod / "disassembly.asm").open():
                if l.startswith("; ==== FUNCTION "):
                    m = re.search(r" entry=([0-9a-f]+)", l)
                    func = m.group(1) if m else ""
                    continue
                m = re.match(
                    r"([0-9a-f]{8})\s+[0-9a-f]+\s+((?:CALL|JMP)\s+(?!0x).+)", l
                )
                if m:
                    site = m.group(1)
                    ann = lookup.get(site, {})
                    name = ann.get("target_name", "") if ann.get("target") else ""
                    if not name:
                        unresolved += 1
                    stream.write(f"{site}\t{func}\t{m.group(2).strip()}\t{name}\n")
        # Boundary names come from Ghidra imports or structure fields. Preserve exact lines.
        cfile = mod / "decompiled.c"
        cb = []
        for i, line in enumerate(cfile.open(), 1):
            if line.startswith("/* ==== "):
                m = re.search(r" @ ([0-9a-f]+) ==== ", line)
                func = m.group(1) if m else ""
            if re.search(
                r"(lpfnWndProc\s*=|\b(?:CreateThread|timeSetEvent|DirectDrawEnumerateA|SetTimer|EnumWindows|EnumChildWindows|EnumDisplayMonitors)\s*\()",
                line,
            ):
                targets = re.findall(r"FUN_([0-9a-f]{8})", line)
                if targets:
                    cb.append(
                        {
                            "caller": func,
                            "decompiled_line": i,
                            "targets": targets,
                            "expression": line.strip(),
                        }
                    )
        (mod / "callbacks.json").write_text(json.dumps(cb, indent=2) + "\n")
        rows.append(
            {
                "sha256": key,
                "input": str(paths[0].relative_to(ROOT)),
                "edition_paths": catalog.get(key, []),
                "derived_from": variants.get(key, {}).get("icd_sha256"),
                "functions": summary["functions"],
                "ghidra_c": summary["decompiled"],
                "ghidra_assembly_only": summary["assembly_only"],
                "supplement_candidates": len(supplement),
                "supplement_c": sum(x["status"] == "decompiled" for x in supplement),
                "supplement_unresolved": sum(
                    x["status"] == "unresolved" for x in supplement
                ),
                "dispatch_candidates": len(dispatch),
                "dispatch_c": sum(x["status"] == "decompiled" for x in dispatch),
                "dispatch_unresolved": [x["entry"] for x in dispatch if x["status"] == "unresolved"],
                "hand_reconstructions": ["temp-memory-allocation.c"]
                if summary["assembly_only"]
                else [],
                "remaining_ranges_bytes_by_original_classification": dict(by_kind),
                "unresolved_indirect_sites_initial_listing": unresolved,
                "static_callback_registrations": len(cb),
            }
        )
    (NATIVE / "analysis-index.json").write_text(json.dumps(rows, indent=2) + "\n")
    print(len(rows), "distinct analyzed images")


if __name__ == "__main__":
    main()
