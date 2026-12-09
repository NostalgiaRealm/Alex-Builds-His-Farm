"""Decompile the table-addressed routines confirmed while exercising the engine."""
import concurrent.futures
import csv
import json
import os
import re
import subprocess
from collections import defaultdict
from analyze import DB, LOCAL, NATIVE, ROOT, SCRIPTS

ASSIGN = re.compile(r'^([0-9a-f]{8})\s+[0-9a-f]+\s+MOV dword ptr \[0x([0-9a-f]+)\],0x([0-9a-f]+)$', re.M)
INVOKE = re.compile(r'^[0-9a-f]{8}\s+[0-9a-f]+\s+(?:CALL|JMP) dword ptr \[0x([0-9a-f]+)\]$', re.M)


def process(args):
    directory, tables = args
    assigned = defaultdict(set)
    if tables:
        for category, table in tables.items():
            for row in table['entries']:
                for handler in row['handlers']:
                    if handler:
                        assigned[int(handler,16)].add(f'{category}[{row["id"]}].{row["name"]}')
    listing = (directory / 'disassembly.asm').read_text()
    calls = set(INVOKE.findall(listing))
    for insn, slot, target in ASSIGN.findall(listing):
        if slot in calls:
            assigned[int(target,16)].add(f'callback slot {slot} assigned at {insn}')
    image = json.loads((directory / 'pe.json').read_text())
    text = next((s for s in image['sections'] if s['name']=='.text'), None)
    if not text:
        return
    lo = image['image_base'] + text['rva']
    hi = lo + text['virtual_size']
    known = set()
    for name, delim in [('functions.csv',','),('supplement/functions.tsv','\t')]:
        if not (directory/name).exists():
            continue
        with (directory/name).open() as stream:
            for r in csv.DictReader(stream,delimiter=delim):
                if r['body_ranges']:
                    known.add(int(r.get('address') or r['entry'],16))
    seeds = [f'{pc:08x}\t' + ', '.join(sorted(refs)) for pc,refs in sorted(assigned.items()) if lo<=pc<hi and pc not in known]
    if not seeds:
        return
    output = directory / 'dispatch'
    output.mkdir(exist_ok=True)
    seedfile = output/'seeds.tsv'
    source = 'address\tsource\n'+'\n'.join(seeds)+'\n'
    if ((output/'complete').is_file() and seedfile.read_text()==source
        and 'unresolved' not in (output/'functions.tsv').read_text()):
        return
    seedfile.write_text(source)
    with (output/'ghidra.log').open('w') as log:
        subprocess.run([os.environ.get('GHIDRA_HEADLESS', str(LOCAL)),str(DB),directory.name,
                        '-process','-noanalysis','-max-cpu','2','-scriptPath',str(SCRIPTS),
                        '-postScript','ExportSupplement.java',str(output),'dispatch'],stdout=log,stderr=subprocess.STDOUT,check=True)
    if 'SUPPLEMENT COMPLETE' not in (output/'ghidra.log').read_text():
        raise ValueError(f'Ghidra export incomplete: {directory}')
    (output/'complete').touch()
    print(directory.name[:12],len(seeds),flush=True)


if __name__ == '__main__':
    data=json.loads((ROOT/'original-game-decompiled/openspace/native-opcodes.json').read_text())['modules']
    jobs=[(d,data.get(d.name,{}).get('tables',{})) for d in (NATIVE/'modules').iterdir() if (d/'disassembly.asm').is_file()]
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(process,jobs))
