#!/usr/bin/env python3
"""Decompile distinct game images, identified from the unpacked media by filename and SHA-256."""

import argparse
import concurrent.futures
import fcntl
import hashlib
import os
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NATIVE = ROOT / "original-game-decompiled/native"
SCRIPTS = Path(__file__).resolve().parent / "ghidra"
DB = ROOT / "analysis-databases/native"
LOCAL = (
    Path.home()
    / "Documents/dgVoodoo_Linux_Fix/dgVoodoo2_87_5_Decompiled/tools/ghidra_12.1.4_PUBLIC/support/analyzeHeadless"
)


def discover():
    grouped = {}
    roots = [
        ROOT / "working-media/discs",
        ROOT / "working-media/trees",
        NATIVE / "derived",
    ]
    for path in sorted(p for tree in roots for p in tree.rglob("*")):
        if not path.is_file():
            continue
        if path.parent != NATIVE / "derived" and path.name.casefold() not in {
            "alex_d3d.exe",
            "alex_dfx.exe",
            "apmmxbvr.dll",
            "mpgmxbvr.dll",
            "wavmwbvr.dll",
            "wavx2bvr.dll",
            "ubiassistant.exe",
            "alex.asi",
        }:
            continue
        key = hashlib.sha256(path.read_bytes()).hexdigest()
        grouped.setdefault(key, []).append(path)
    return grouped


def analyze(pair, launcher, threads):
    key, paths = pair
    path = paths[0]
    out = NATIVE / "modules" / key
    out.mkdir(parents=True, exist_ok=True)
    with (out / ".analysis.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if (out / "summary.json").is_file():
            return
        DB.mkdir(parents=True, exist_ok=True)
        args = [
            launcher,
            str(DB),
            key,
            "-import",
            str(path),
            "-overwrite",
            "-max-cpu",
            str(threads),
            "-scriptPath",
            str(SCRIPTS),
            "-postScript",
            "RecoverGaps.java",
            str(out),
            "0",
            "-postScript",
            "ExportModule.java",
            str(out),
            "0",
            str(threads),
        ]
        env = dict(
            os.environ,
            GHIDRA_HEADLESS_MAXMEM="2G",
            GHIDRA_HEADLESS_JAVA_OPTIONS="-XX:ActiveProcessorCount=" + str(threads),
        )
        print(f"Start {key[:12]} {path.name}", flush=True)
        with (out / "ghidra.log").open("w") as log:
            subprocess.run(
                args, stdout=log, stderr=subprocess.STDOUT, env=env, check=True
            )
        if not (out / "summary.json").is_file():
            raise RuntimeError(f"Missing export: {out}")
        print(f"Finished {key[:12]} {path.name}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=3)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument(
        "--headless",
        default=os.environ.get("GHIDRA_HEADLESS")
        or (str(LOCAL) if LOCAL.exists() else shutil.which("ghidra-headless")),
    )
    parser.add_argument(
        "--prefix", action="append", help="only analyze SHA-256 prefixes"
    )
    args = parser.parse_args()
    grouped = discover()
    selected = list(grouped.items())
    if args.prefix:
        selected = [
            (k, v) for k, v in selected if any(k.startswith(p) for p in args.prefix)
        ]
    selected.sort(
        key=lambda pair: (not pair[1][0].name.lower().startswith("alex"), pair[0])
    )
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.jobs) as pool:
        futures = [
            pool.submit(analyze, pair, args.headless, args.threads) for pair in selected
        ]
        for future in concurrent.futures.as_completed(futures):
            future.result()


if __name__ == "__main__":
    main()
