"""Reconcile each protected retail binary, decoded analysis image and direct retail code."""

import hashlib
import itertools
import json

import pefile
from analyze import NATIVE, ROOT
from inventory import pe_details


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def differences(a, b, base):
    entries = enumerate(itertools.zip_longest(a, b))
    groups = itertools.groupby(entries, key=lambda p: p[1][0] != p[1][1])
    ranges = []
    for differs, group in groups:
        if differs:
            items = list(group)
            ranges.append([int(base + items[0][0]), int(base + items[-1][0])])
    return ranges


def main():
    rows = []
    for e in ("en-fr-de", "es"):
        for api, folder in [("d3d", "D3D"), ("dfx", "Glide 3x")]:
            src = ROOT / "working-media/discs" / e / "exe" / folder
            icd = next(src.glob("*.ICD"))
            loader = next(src.glob("*.exe"))
            derived = NATIVE / "derived" / f"{e}_{api}.exe"
            ref = next((ROOT / "working-media/discs/nl/exe" / folder).glob("*.exe"))
            p = pefile.PE(str(derived))
            baseline = pefile.PE(str(ref))
            own = pe_details(derived, p)
            orig = pe_details(ref, baseline)
            h = sha(derived)
            out = NATIVE / "modules" / h
            out.mkdir(exist_ok=True, parents=True)
            (out / "pe.json").write_text(json.dumps(own, indent=2) + "\n")

            def import_map(q):
                return sorted(
                    (l["library"].lower(), i["iat_va"], i["name"], i["ordinal"])
                    for l in q["imports"]
                    for i in l["entries"]
                )

            def res_map(q):
                return sorted(
                    (
                        str(r["type"]),
                        str(r["name"]),
                        str(r["lang"]),
                        r["size"],
                        r["sha256"],
                    )
                    for r in q["resources"]
                )

            comparisons = []
            for a, b in zip(baseline.sections, p.sections):
                x = a.get_data()
                y = b.get_data()
                extent = min(a.Misc_VirtualSize, b.Misc_VirtualSize, len(x), len(y))
                comparisons.append(
                    {
                        "name": a.Name.rstrip(b"\0").decode(),
                        "comparison_va": baseline.OPTIONAL_HEADER.ImageBase
                        + a.VirtualAddress,
                        "same_rva": b.VirtualAddress == a.VirtualAddress,
                        "retail_virtual_size": a.Misc_VirtualSize,
                        "decoded_virtual_size": b.Misc_VirtualSize,
                        "shared_initialized_extent": extent,
                        "differences_within_shared_extent": sum(
                            v != w for v, w in zip(x[:extent], y[:extent])
                        ),
                        "all_differing_raw_ranges_inclusive_va": differences(
                            x, y, baseline.OPTIONAL_HEADER.ImageBase + a.VirtualAddress
                        ),
                    }
                )
            rows.append(
                {
                    "edition": e,
                    "renderer": api,
                    "icd": str(icd.relative_to(ROOT)),
                    "icd_sha256": sha(icd),
                    "loader_sha256": sha(loader),
                    "decoded": str(derived.relative_to(ROOT)),
                    "decoded_sha256": h,
                    "retail_reference": str(ref.relative_to(ROOT)),
                    "retail_reference_sha256": sha(ref),
                    "same_import_slots_and_names": import_map(own) == import_map(orig),
                    "same_exports": own["exports"] == orig["exports"],
                    "same_resource_contents": res_map(own) == res_map(orig),
                    "sections": comparisons,
                }
            )
    (NATIVE / "retail-code-comparison.json").write_text(
        json.dumps(rows, indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
