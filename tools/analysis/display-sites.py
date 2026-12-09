"""Fingerprint the regular D3D display sites from CPAGameFixes in each supplied Alex executable."""
from pathlib import Path
import hashlib
import json
import re
import pefile
from capstone import Cs, CS_ARCH_X86, CS_MODE_32

ROOT = Path(__file__).resolve().parents[2]
src = ROOT / 'work/references/CPAGameFixes/dllmain.cpp'
code = src.read_text().split('GameVersion = 1;', 1)[1].split('// Pentium III version', 1)[0]
sites = dict(re.findall(r'(address(?:Resolution|AdjustCameraToViewport|Draw\w+|SaveGame\w+|GenerateSaveGamePreview|CallBlit\w+|SubtractLoadBar\w+|GreenBar\d)) = reinterpret_cast<uint8_t\*>\((0x[0-9a-f]+)\)', code))
decoder = Cs(CS_ARCH_X86, CS_MODE_32)
seen = {}
for rec in map(json.loads, (ROOT/'original-game-decompiled/media/files.jsonl').open()):
    if Path(rec['original_path']).name.lower() not in ('alex_d3d.exe','alex_d3d.icd') or rec['sha256'] in seen:
        continue
    path = ROOT/rec['working_path']
    pe = pefile.PE(str(path))
    exp = getattr(pe,'DIRECTORY_ENTRY_EXPORT',None)
    module = pe.get_string_at_rva(exp.struct.Name).decode() if exp else None
    item = {'path': rec['working_path'], 'export_module': module, 'timestamp':pe.FILE_HEADER.TimeDateStamp}
    seen[rec['sha256']] = item
    if module != 'MaiD3Dvr_vert.exe' or pe.FILE_HEADER.TimeDateStamp != 941212664 or path.suffix.lower() == '.icd':
        continue
    samples = {}
    for label, va in sites.items():
        addr = int(va,16)
        raw = pe.get_data(addr-pe.OPTIONAL_HEADER.ImageBase,12)
        samples[label] = {'va':va,'bytes':raw.hex(' '),'instructions':[
            f'{i.address:08x} {i.mnemonic} {i.op_str}' for i in decoder.disasm(raw,addr)]}
    item['sites'] = samples

out=ROOT/'original-game-decompiled/reference/display-sites.json'
out.write_text(json.dumps({'reference_revision':'a286f35c4c074a29b18452d8a842511cbc5d10e4',
                           'reference_source_sha256':hashlib.sha256(src.read_bytes()).hexdigest(),
                           'binaries':seen},indent=2)+'\n')
