#!/usr/bin/env python3
"""Materialize full-install paths from the edition's unmodified disc data."""
from pathlib import Path
import hashlib
import json
import shutil
import sys

ROOT=Path(__file__).resolve().parents[1]
WORK=ROOT/'working-media'
LOCALES={'en':('en-fr-de','English','eng'), 'fr':('en-fr-de','French','fra'), 'de':('en-fr-de','German','ger'), 'pt-BR':('pt','Brazil','br'), 'es':('es','Spanish','esp'), 'nl':('nl','Dutch','hol')}

def materialize(tag,drive_c):
    edition,lang,ext=LOCALES[tag]
    disc=WORK/'discs'/edition
    templ=next((WORK/'trees/nl').glob('*disc-dependent*'))/'Alex op de Boerderij, Program Files/C'
    game=drive_c/'Ubisoft/Alex' if drive_c else None
    paths={}
    def add(src,dest):
        key=dest.as_posix().casefold()
        if key in paths and paths[key]!=src:
            raise ValueError(f'path collision: {src} and {paths[key]}')
        paths[key]=src
    data=disc/'gamedata'
    for p in data.rglob('*'):
        if not p.is_file():continue
        rel=p.relative_to(data)
        parts=[s.lower() for s in rel.parts]
        if len(parts)>1 and parts[1] in {'soundstream','soundmemory'}:continue
        if len(parts)>3 and parts[1]=='sound' and parts[2]!=lang.lower():continue
        add(p,Path('Gamedata')/rel)
    for p in (disc/'LangData'/lang).rglob('*'):
        if p.is_file():add(p,Path('Gamedata')/p.relative_to(disc/'LangData'/lang))
    for p in (data/'world/soundMemory'/lang).iterdir():
        if p.is_file():add(p,Path('Gamedata/world/Sound')/lang/p.name)
    for p in sorted(disc.iterdir()):
        if p.is_file() and (p.suffix.lower() in {'.ico'} or p.name.lower().startswith('dsetup')):add(p,Path(p.name))
    for src in [disc/'DLL',disc/'exe/DLL MFC',disc/'exe/UbiConfig']:
        for p in src.iterdir():
            if p.is_file(): add(p,Path('DLL' if src.name=='DLL' else '')/p.name)
    for p in (disc/'InstData').iterdir():
        if p.name.lower() in {'ubiins.dat','ubi.'+ext}:add(p,Path('InstData')/p.name)
    for p in (disc/'exe').glob('*.ini'):add(p,Path(p.name))
    if edition in {'en-fr-de','es'}:
        exe=next((WORK/'trees/en-fr-de').glob('*Alternative Direct3D*'))/'Alternative EXE/Alex_D3D.exe'
    else:
        exe=disc/'exe/D3D/Alex_D3D.exe'
    add(exe,Path('Alex_D3D.exe'))
    # A portable, manifest-backed list of exactly the full-install payload used
    # by these reference runs. The disc stays available as its own logical tree.
    manifest=ROOT/'original-game-decompiled/media'
    lookup={r['working_path']:r for r in map(json.loads,(manifest/'files.jsonl').read_text().splitlines())}
    def record(src):
        f=lookup[str(src.relative_to(ROOT))]
        return dict(sha256=f['sha256'],tree_id=f['tree_id'],original_path=f['original_path'])
    desc=dict(language=tag,edition=edition,language_value=lang,
              install={key:record(src) for key,src in sorted(paths.items())},
              disc_tree=next(t['tree_id'] for t in json.loads((manifest/'trees.json').read_text())
                             if t['edition']==edition and t['kind']=='ISO filesystem'))
    (manifest/'runtime').mkdir(exist_ok=True)
    (manifest/'runtime'/(tag+'.json')).write_text(json.dumps(desc,ensure_ascii=False,indent=2)+'\n')
    if not drive_c:return
    for dest,src in paths.items():
        dest=game/dest; dest.parent.mkdir(parents=True,exist_ok=True)
        if dest.exists():
            if dest.read_bytes()!=src.read_bytes():raise ValueError(f'changed install file {dest}')
        else:shutil.copy2(src,dest)
    (game/'diplomes').mkdir(exist_ok=True)
    windows=drive_c/'windows/UbiSoft'
    windows.mkdir(exist_ok=True)
    profile=(templ/'WINDOWS/UbiSoft/ubi.ini').read_bytes().decode('cp1252')
    profile=profile.replace('Language=Dutch','Language='+lang).replace(r'C:\UbiSoft\Alex op de Boerderij',r'C:\Ubisoft\Alex').replace('ExecutableType=3DFX','ExecutableType=D3D')
    # Win32 retail checks the disc's volume name against this profile key.
    import subprocess
    iso=next((WORK/'trees'/edition).rglob('*.iso'))
    label=subprocess.check_output(['blkid','-p','-s','LABEL','-o','value',iso],text=True).strip()
    profile=profile.replace('VolumeName=ALEX','VolumeName='+label)
    (windows/'ubi.ini').write_bytes(profile.encode('cp1252'))
    out=WORK/'locale-runs'/tag
    out.mkdir(exist_ok=True)
    (out/'install-map.json').write_text(json.dumps({k:str(v.relative_to(ROOT)) for k,v in paths.items()},indent=2))
    print(tag,len(paths),label,hashlib.sha256(exe.read_bytes()).hexdigest())

if __name__=='__main__':
    if len(sys.argv)==2 and sys.argv[1]=='--maps':
        for tag in LOCALES:materialize(tag,None)
    else:materialize(sys.argv[1],Path(sys.argv[2]))
