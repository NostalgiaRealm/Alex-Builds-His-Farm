"""Run the selected gap analysis in each saved Ghidra database."""

import concurrent.futures
import os
import subprocess

from analyze import DB, LOCAL, NATIVE, SCRIPTS, discover


def supplement(pair):
    key, _paths = pair
    d = NATIVE / "modules" / key / "supplement"
    if not (d / "seeds.tsv").is_file():
        return
    if (d / "complete").is_file():
        return
    args = [
        str(os.environ.get("GHIDRA_HEADLESS", str(LOCAL))),
        str(DB),
        key,
        "-process",
        "-noanalysis",
        "-max-cpu",
        "2",
        "-scriptPath",
        str(SCRIPTS),
        "-postScript",
        "ExportSupplement.java",
        str(d),
    ]
    with (d / "ghidra.log").open("w") as log:
        subprocess.run(args, stdout=log, stderr=subprocess.STDOUT, check=True)
    if "SUPPLEMENT COMPLETE" not in (d / "ghidra.log").read_text():
        raise RuntimeError(f"Missing supplemental export for {key}")
    (d / "complete").touch()
    print(key[:9], flush=True)


if __name__ == "__main__":
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(supplement, discover().items()))
