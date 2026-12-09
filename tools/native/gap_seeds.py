"""Find compiler-aligned, bounded routines in remaining executable gaps.

The output remains a heuristic supplement. A candidate needs a complete reachable
instruction graph ending in RET or a jump to known code and cannot enter paired
data or an invalid/unusual x86 instruction. Only internal conditional branch
destinations are followed. Calls may target separately registered functions.
"""

import csv

import pefile
from analyze import NATIVE, discover
from capstone import CS_ARCH_X86, CS_GRP_JUMP, CS_GRP_RET, CS_MODE_32, Cs
from capstone.x86_const import X86_OP_IMM


def seeds(path, module):
    pe = pefile.PE(str(path), fast_load=True)
    base = pe.OPTIONAL_HEADER.ImageBase
    md = Cs(CS_ARCH_X86, CS_MODE_32)
    md.detail = True
    with (module / "functions.csv").open() as file:
        known = {int(r["address"], 16) for r in csv.DictReader(file)}
    with (module / "code_gaps.csv").open() as file:
        gaps = list(csv.DictReader(file))
    found = {}
    for gap in gaps:
        if gap["classification"] not in (
            "undefined_bytes_ambiguous",
            "partly_defined_data",
        ):
            continue
        lo = int(gap["start"], 16)
        hi = int(gap["end_inclusive"], 16) + 1
        data = pe.get_data(lo - base, hi - lo)
        if len(data) != hi - lo:
            continue
        for start in range((lo + 15) & ~15, hi, 16):
            if start in known or start in found:
                continue
            off = start - lo
            # Consecutive compiler padding or a normal near return marks a boundary.
            if off and data[off - 1] not in (0x90, 0xCC, 0xC3):
                continue
            if data[off] in (0, 0x90, 0xCC):
                continue
            pending = [start]
            owned = {}
            terms = 0
            invalid = False
            mn = []
            while pending and not invalid:
                at = pending.pop()
                if at in owned:
                    invalid = owned[at] != at
                    continue
                if not lo <= at < hi:
                    invalid = at not in known
                    continue
                ins = next(md.disasm(data[at - lo : at - lo + 15], at, count=1), None)
                if (
                    ins is None
                    or any(n in owned for n in range(at, at + ins.size))
                    or ins.mnemonic.startswith(
                        (
                            "int",
                            "hlt",
                            "out",
                            "in ",
                            "cli",
                            "sti",
                            "enter",
                            "iret",
                            "retf",
                            "loope",
                            "daa",
                            "das",
                            "bound",
                            "arpl",
                            "aaa",
                            "aam",
                            "lds",
                            "les",
                            "pushal",
                            "popal",
                        )
                    )
                    or ins.mnemonic in ("in", "ud2", "nop")
                    and at == start
                    or ins.bytes[:2] == b"\0\0"
                ):
                    invalid = True
                    break
                owned.update((n, at) for n in range(at, at + ins.size))
                mn.append(ins.mnemonic)
                if ins.group(CS_GRP_RET):
                    terms += 1
                    continue
                if ins.group(CS_GRP_JUMP):
                    if ins.operands[0].type != X86_OP_IMM:
                        invalid = True
                        break
                    dest = ins.operands[0].imm
                    if dest in known:
                        terms += 1
                    elif dest < start or dest >= hi:
                        invalid = True
                        break
                    else:
                        pending.append(dest)
                    if ins.mnemonic == "jmp":
                        continue
                pending.append(at + ins.size)
            if invalid or not terms or len(mn) < 2:
                continue
            if max(owned) + 1 < hi and data[max(owned) + 1 - lo] not in (
                0x90,
                0xCC,
                0xC3,
                0x8D,
            ):
                continue
            if any(start in ranges for ranges in found.values()):
                continue
            found[start] = set(owned)
    return found


def main():
    grouped = discover()
    for key, paths in grouped.items():
        mod = NATIVE / "modules" / key
        if not (mod / "summary.json").exists():
            continue
        # The encrypted loader's executable sections also contain encrypted data.
        if (
            paths[0].name.lower().startswith("alex_")
            and paths[0].stat().st_size < 300000
        ):
            continue
        found = seeds(paths[0], mod)
        dest = mod / "supplement"
        dest.mkdir(exist_ok=True)
        with (dest / "seeds.tsv").open("w") as f:
            f.write("address\tmethod\tinstruction_bytes\n")
            for addr, owned in sorted(found.items()):
                f.write(f"{addr:08x}\tbounded-aligned-returning-graph\t{len(owned)}\n")
        print(key[:9], len(found), sum(map(len, found.values())))


if __name__ == "__main__":
    main()
