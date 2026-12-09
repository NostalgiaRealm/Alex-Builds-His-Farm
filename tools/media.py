#!/usr/bin/env python3
"""Inventory Alex source trees by original path and SHA-256. ALEX_MEDIA_LIBRARY sets the collection root."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / 'working-media'
OUT = ROOT / 'original-game-decompiled/media'
LIBRARY = Path(os.environ.get('ALEX_MEDIA_LIBRARY', '/mnt/Storage/Cloud/YouTube/Games')).expanduser()
EDITIONS = {
    'nl': ('Playmobil - Alex op de Boerderij (2000, PC)', ['nl']),
    'en-fr-de': ('Playmobil - Alex Builds His Farm (1999, PC)', ['en', 'fr', 'de']),
    'pt': ('Playmobil - Alex o Fazendeiro (2000, PC)', ['pt-BR']),
    'es': ('Playmobil - Alex en la Granja (1999, PC)', ['es']),
}
LANG = dict(english='en', french='fr', german='de', brazil='pt-BR', dutch='nl', spanish='es', italian='it')
INSTALL = dict(eng='en', fra='fr', ger='de', br='pt-BR', hol='nl', esp='es')


def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def objpath(digest):
    return OUT / 'objects' / digest[:2] / digest


def copy(source, dest):
    """Use a private copy-on-write inode when the filesystem supports reflinks."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(['cp', '--reflink=auto', '--preserve=timestamps', '--', source, dest], check=True)


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')


def tree_id(edition, chain):
    return '!/'.join([edition, *chain])


def scope(path, chain):
    p = '/'.join([*chain, str(path)]).casefold()
    if 'compatibility installer' in p:
        return 'nGlide compatibility'
    if 'original widescreen fix pack' in p:
        return 'widescreen fix'
    if 'alternative direct3d' in p:
        return 'alternative executable'
    if 'portable game' in p:
        return 'portable installation'
    if 'disc-dependent' in p:
        return 'disc-dependent installation'
    if any(x.lower().endswith('.iso') for x in chain):
        return 'retail disc'
    return 'source archive or companion'


def classify(edition, chain, name, magic):
    parts = [s.lower() for s in name.parts]
    base = parts[-1]
    extension = name.suffix.lower()
    provenance = scope(name, chain)
    locales = EDITIONS[edition][1]
    folder_locale = None
    for i, p in enumerate(parts[:-1]):
        if p in {'langdata', 'sound', 'soundmemory', 'soundstream'} and parts[i + 1] in LANG:
            folder_locale = LANG[parts[i + 1]]
            locales = [folder_locale]
    if base.startswith(('ubi.', 'strings.')) and extension[1:] in INSTALL:
        locales = [INSTALL[extension[1:]]]
    if 'drivers' in parts or any(c.lower().startswith('drivers/') for c in chain):
        role = 'third-party graphics driver package or payload'
    elif 'directx' in parts:
        role = 'DirectX 6.1 redistributable'
    elif provenance == 'nGlide compatibility':
        role = 'third-party Glide compatibility installer or payload'
    elif base.startswith('alex_d3d') or base.startswith('alex_dfx'):
        role = 'original engine module'
        if extension == '.icd':
            role = 'protected retail engine payload'
        elif edition in {'en-fr-de', 'es'} and provenance == 'retail disc':
            role = 'protected retail engine loader'
    elif base in {'alex.asi', 'ddraw.dll', 'dinput.dll'} and provenance == 'portable installation':
        role = 'portable compatibility extension'
    elif base in {'apmmxbvr.dll', 'mpgmxbvr.dll', 'wavmwbvr.dll', 'wavx2bvr.dll'}:
        role = 'native game audio module'
    elif base in {'setup.exe','setupubi.exe','ubiins.dat'} or 'instdata' in parts:
        role = 'game installer or installer data'
    elif base.startswith('ubiassistant') or base.startswith('ubiconfig'):
        role = 'graphics and sound setup utility or its configuration'
    elif 'dll mfc' in parts or base.startswith(('mfc','msvc','dsetup')):
        role = 'Microsoft runtime or DirectX setup'
    elif base in {'clcd16.dll','clcd32.dll','clokspl.exe','dplayerx.dll','drvmgt.dll','secdrv.sys','00000001.tmp'} or extension in {'.016','.256'}:
        role = 'retail disc protection component'
    elif extension in {'.7z', '.zip', '.iso'}:
        role = 'source archive or disc image'
    elif 'langdata' in parts:
        role = 'localized level data'
    elif 'soundmemory' in parts or 'soundstream' in parts or ('sound' in parts and extension=='.bnm'):
        role = 'audio bank'
    elif 'sound' in parts and folder_locale:
        role = 'localized audio'
    elif 'sound' in parts:
        role = 'audio data'
    elif 'levels' in parts:
        role = 'level data'
    elif extension == '.avi':
        role = 'movie'
    elif 'gamedata' in parts:
        role = 'game data'
    elif base.endswith('.ini'):
        role = 'configuration'
    elif magic.startswith(b'MZ'):
        role = 'other Windows binary'
    else:
        role = 'documentation, artwork or ancillary file'
    return provenance, role, locales, folder_locale


def ati_members(source, dest):
    """ATI's Win16 PC-Install SFX, [20/20] trailer and size-checked member chain."""
    data = source.read_bytes()
    if data[-16:-9] != b'[20/20]':
        raise ValueError(f'Bad ATI installer trailer: {source}')
    pos, last = struct.unpack_from('<II',data,len(data)-8)
    while True:
        follow, _, _, _, size = struct.unpack_from('<5I',data,pos)
        name = data[pos+20:pos+276].split(b'\0')[0].decode('ascii')
        if not name or Path(name).name != name or name in {'.','..'}:
            raise ValueError(name)
        start = pos + 276
        if start+size != (follow or len(data)-16) or (follow==0) != (pos==last):
            raise ValueError('inconsistent ATI member offset')
        (dest / name).write_bytes(data[start:start+size])
        if not follow:
            break
        pos = follow


def seven(source, dest):
    subprocess.run(['7z','x','-y','-bso0','-bsp0','-o'+str(dest), source], check=True)


def extract(source, dest, kind):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.extract-', dir=dest.parent) as tmp:
        temp = Path(tmp) / 'members'
        temp.mkdir()
        if kind == 'ATI SFX':
            ati_members(source, temp)
        elif kind == 'InstallShield cabinet':
            binary = shutil.which('unshield') or WORK/'tools/usr/bin/unshield'
            env = dict(os.environ, LD_LIBRARY_PATH=str(WORK/'tools/usr/lib64') + ':' + os.environ.get('LD_LIBRARY_PATH',''))
            subprocess.run([binary, '-R', '-d',temp,'x',source],env=env,stdout=subprocess.DEVNULL,check=True)
        else:
            seven(source,temp)
        if dest.exists():
            # A resumed run can reuse files only after checking every extracted byte.
            names = lambda base: {p.relative_to(base) for p in base.rglob('*')}
            if names(temp)!=names(dest) or any(sha(p)!=sha(dest/p.relative_to(temp)) for p in temp.rglob('*') if p.is_file()):
                raise ValueError(f'Existing working tree differs from {source}: {dest}')
        else:
            temp.rename(dest)


def archive_child(edition, chain, path, rel, digest, signature):
    # Limit recursion to media containers and bundled third-party installer containers.
    if not chain:
        return WORK/'trees'/edition/path.stem, 'outer archive'
    if len(chain)==1 and path.suffix.lower()=='.iso':
        return WORK/'discs'/edition, 'ISO filesystem'
    if (str(rel).casefold().startswith('drivers/') and path.suffix.lower()=='.exe') or path.name.lower()=='nglide105_setup.exe':
        kind = 'ATI SFX' if path.name.lower()=='w82440en.exe' else 'driver SFX'
        return WORK/'payloads'/digest, kind
    if path.suffix.lower()=='.cab' and signature.startswith(b'ISc('):
        return WORK/'payloads'/digest, 'InstallShield cabinet'
    return None


def prepare():
    for edition,(dirname,_) in EDITIONS.items():
        dest = WORK/'source'/edition
        dest.mkdir(parents=True,exist_ok=True)
        for src in sorted((LIBRARY/dirname).iterdir()):
            if not src.is_file() or src.suffix.lower() not in {'.7z','.zip'}:
                raise ValueError(f'Unrecognized source member: {src}')
            p = dest/src.name
            if not p.exists():
                copy(src,p)
            if sha(src)!=sha(p):
                raise ValueError(f'Source copy differs: {p}')


def inventory(refresh):
    OUT.mkdir(parents=True,exist_ok=True)
    prepare()
    files, dirs, trees, seen = [], [], [], set()
    hashes, native = {}, {}
    def visit(edition, chain, root, kind):
        if not root.is_dir():
            raise ValueError(f'Missing extracted tree: {root}')
        tree = tree_id(edition,chain)
        trees.append(dict(tree_id=tree, edition=edition, archive_chain=chain, kind=kind, working_root=str(root.relative_to(ROOT))))
        children=[]
        for path in sorted(root.rglob('*')):
            rel = path.relative_to(root)
            if path.is_dir():
                dirs.append({'tree_id':tree,'original_path':str(rel)})
                continue
            if path.is_symlink() or not path.is_file():
                raise ValueError(f'Unsupported entry: {path}')
            st=path.stat()
            key=st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns
            if key not in hashes:
                hashes[key]=sha(path)
            digest=hashes[key]
            obj=objpath(digest)
            if not obj.exists():
                copy(path,obj)
                obj.chmod(0o444)
            with path.open('rb') as f:
                sig=f.read(4)
            prov, role, locales, folder_locale=classify(edition,chain,rel,sig)
            row=dict(edition=edition, locales=locales, tree_id=tree, archive_chain=chain, original_path=str(rel),
                     working_path=str(path.relative_to(ROOT)), size=st.st_size, sha256=digest, object=str(obj.relative_to(OUT)), role=role, provenance=prov)
            if folder_locale:
                row['folder_locale']=folder_locale
            files.append(row)
            if sig.startswith(b'MZ'):
                native.setdefault(digest,[]).append(dict(working_path=row['working_path'],tree_id=tree,original_path=str(rel),role=role))
            child=archive_child(edition,chain,path,rel,digest,sig)
            if child:
                dest,childkind=child
                if dest not in seen and (refresh or not dest.exists()):
                    extract(path,dest,childkind)
                seen.add(dest)
                children.append((edition,[*chain,str(rel)],dest,childkind))
        for child in children:
            visit(*child)
    for edition in EDITIONS:
        visit(edition,[],WORK/'source'/edition,'source directory')
    # The portable Dutch package stores renamed voice data. Attribute exact retail
    # matches by digest, preserving the original directory name and casing.
    matches={}
    for f in files:
        if f['role'] in {'localized audio','audio bank'} and f.get('folder_locale') and f['provenance']=='retail disc':
            matches.setdefault(f['sha256'],set()).update(f['locales'])
    for f in files:
        if f['provenance']=='portable installation' and f['role'] in {'localized audio','audio bank'} and f.get('folder_locale') and f['sha256'] in matches:
            f['locales']=sorted(matches[f['sha256']])
    for name,rows in [('files',files),('directories',dirs)]:
        out=OUT/(name+'.jsonl')
        with tempfile.NamedTemporaryFile('w', dir=OUT,delete=False,encoding='utf8') as fp:
            for row in rows:
                fp.write(json.dumps(row,ensure_ascii=False,separators=(',',':'))+'\n')
        os.replace(fp.name,out)
    counts=Counter(f['sha256'] for f in files)
    write_json(OUT/'trees.json',trees)
    write_json(OUT/'native-magic.json',native)
    write_json(OUT/'summary.json',dict(editions=EDITIONS,files=len(files),unique_objects=len(counts),unique_bytes=sum(objpath(h).stat().st_size for h in counts),alias_bytes=sum(f['size'] for f in files),trees=len(trees),directories=len(dirs),unique_mz_files=len(native)))
    print((OUT/'summary.json').read_text())


def records(name):
    with (OUT/name).open(encoding='utf8') as f:
        yield from map(json.loads,f)


def restore(tree, dest):
    known={t['tree_id'] for t in json.loads((OUT/'trees.json').read_text())}
    if tree not in known:
        raise ValueError('Unknown tree. See trees.json for available tree_id values.')
    if dest.exists() and any(dest.iterdir()):
        raise ValueError('Restore destination must be empty.')
    dest.mkdir(parents=True,exist_ok=True)
    for d in records('directories.jsonl'):
        if d['tree_id']==tree:
            (dest/d['original_path']).mkdir(parents=True,exist_ok=True)
    for f in records('files.jsonl'):
        if f['tree_id']==tree:
            copy(OUT/f['object'],dest/f['original_path'])
            if sha(dest/f['original_path']) != f['sha256']:
                raise ValueError('Restored bytes differ: '+f['original_path'])


def verify():
    hashes={}
    for f in records('files.jsonl'):
        for p in [OUT/f['object'],ROOT/f['working_path']]:
            st=p.stat()
            k=st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns
            if k not in hashes:
                hashes[k]=sha(p)
            if hashes[k]!=f['sha256'] or st.st_size!=f['size']:
                raise ValueError(f'Manifest mismatch for {p}')
    print('All working paths and canonical object sizes and SHA-256 digests verified.')


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    subs=p.add_subparsers(dest='op',required=True)
    b=subs.add_parser('inventory')
    b.add_argument('--reextract', action='store_true',help='Re-extract and verify every already-present container tree.')
    subs.add_parser('verify')
    r=subs.add_parser('restore')
    r.add_argument('tree_id')
    r.add_argument('destination',type=Path)
    opt=p.parse_args()
    if opt.op=='inventory':
        inventory(opt.reextract)
    elif opt.op=='verify':
        verify()
    else:
        restore(opt.tree_id,opt.destination)
