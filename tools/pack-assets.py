#!/usr/bin/env python3
"""Bundle the runtime's case-preserved Windows files, preserving source-disc metadata."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile

ROOT = Path(__file__).resolve().parents[1]
MEDIA = ROOT/'original-game-decompiled/media'
CHUNK_SIZE = 8*1024*1024
INSTALL = 'C:/UbiSoft/Alex/'
DISC = 'D:/'

class Pack:
    def __init__(self, path):
        self.path=path
        self.buffer=bytearray()
        self.chunks=[]
        self.size=0
        self.entries={}

    def flush(self):
        if not self.buffer: return
        digest=hashlib.sha256(self.buffer).hexdigest()
        filename=digest+'.bin'
        dest=self.path/filename
        if not dest.exists():
            with tempfile.NamedTemporaryFile(dir=self.path,delete=False) as t:
                t.write(self.buffer)
            os.replace(t.name,dest)
        dest.chmod(0o644)
        self.chunks.append('packs/'+filename)
        self.buffer.clear()

    def add(self, digest, data):
        if digest in self.entries: return self.entries[digest]
        if hashlib.sha256(data).hexdigest()!=digest: raise ValueError(f'Bad source object {digest}')
        begin=self.size
        self.size+=len(data)
        for offset in range(0,len(data),CHUNK_SIZE):
            part=memoryview(data)[offset:offset+CHUNK_SIZE]
            room=CHUNK_SIZE-len(self.buffer)
            self.buffer.extend(part[:room])
            if len(self.buffer)==CHUNK_SIZE: self.flush()
            self.buffer.extend(part[room:])
        self.entries[digest]=begin
        return begin


def game_bytes(name):
    name=name.lower()
    # Windows/media dependencies are provided by the host. The game enumerates
    # their original names and probes EOF on arbitrary disc files at 0x451780.
    return (name.startswith(('gamedata/','videos/','langdata/')) or
            name.endswith(('.ini','.ico')))


def profile(language, label):
    return ('[INSTALLED PRODUCTS]\r\nAlex Builds His Farm\r\n\r\n'
            '[Alex Builds His Farm]\r\nSoundStream=0\r\nSoundOnHD=1\r\n'
            'MaxRAMForAGP=AUTO\r\nMipMapping=AUTO\r\nLowGraphicMode=0\r\n'
            'ChangeMapMusic=0\r\nComplete=1\r\nUseAnimationInterpolation=1\r\n'
            f'ExecutableType=D3D\r\nLanguage={language}\r\nConfiguration=0\r\n'
            f'VolumeName={label}\r\nSrcDataPath=\\\r\nDirectory=C:\\UbiSoft\\Alex\\\r\n'
            '[SYSTEM]\r\nMemory=128\r\nMMX=1\r\nWindows colors=32\r\n').encode('ascii')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out',type=Path,default=ROOT/'build/assets')
    args=parser.parse_args()
    out=args.out
    (out/'packs').mkdir(parents=True,exist_ok=True)
    (out/'editions').mkdir(exist_ok=True)
    pack=Pack(out/'packs')
    by_path={}
    disc_files={}
    for line in (MEDIA/'files.jsonl').open():
        f=json.loads(line)
        by_path[(f['tree_id'],f['original_path'])]=f
        if len(f['archive_chain'])==2 and f['archive_chain'][-1].lower().endswith('.iso'):
            disc_files.setdefault(f['tree_id'],[]).append(f)
    directories={}
    for line in (MEDIA/'directories.jsonl').open():
        d=json.loads(line)
        if d['tree_id'] in disc_files:directories.setdefault(d['tree_id'],[]).append(d['original_path'])
    indices={}
    for path in sorted((MEDIA/'runtime').glob('*.json')):
        runtime=json.loads(path.read_text())
        locale=runtime['language']
        index={'version':1,'locale':locale,'language':runtime['language_value'],'chunkBytes':CHUNK_SIZE,
               'directories':['C:/Windows/Temp','C:/Windows/UbiSoft',INSTALL+'Diplomes']+
                             [DISC+d for d in directories[runtime['disc_tree']]],'files':[]}
        def put(name,f,include):
            digest=f['sha256']
            offset=-1
            if include:
                if digest not in pack.entries:
                    pack.add(digest,(MEDIA/f['object']).read_bytes())
                offset=pack.entries[digest]
            index['files'].append([name,f['size'],offset])
        for member in disc_files[runtime['disc_tree']]:
            rel=member['original_path']
            put(DISC+rel,member,game_bytes(rel))
        for rel,source in runtime['install'].items():
            f=by_path[(source['tree_id'],source['original_path'])]
            put(INSTALL+rel,f,game_bytes(rel))
        # ISO 9660 primary volume descriptor (ECMA-119), bytes 40..71.
        disc_tree = next(f for f in disc_files[runtime['disc_tree']])
        iso_name = disc_tree['archive_chain'][-1]
        iso = by_path[('!/'.join([disc_tree['edition'], *disc_tree['archive_chain'][:-1]]), iso_name)]
        with (MEDIA/iso['object']).open('rb') as image:
            image.seek(16*2048)
            descriptor=image.read(2048)
        if descriptor[:7]!=b'\x01CD001\x01':raise ValueError(f'Bad primary descriptor in {iso_name}')
        label=descriptor[40:72].decode('ascii').rstrip(' ')
        index['volumeLabel']=label
        index['discBytes']=iso['size']
        ini=profile(runtime['language_value'],label)
        ini_pos=pack.add(hashlib.sha256(ini).hexdigest(),ini)
        index['files'].append(['C:/Windows/UbiSoft/ubi.ini',len(ini),ini_pos])
        indices[locale]=index
    pack.flush()
    for locale,index in indices.items():
        index['chunks']=pack.chunks
        index['packSize']=pack.size
        temp=out/'editions'/(locale+'.tmp')
        temp.write_text(json.dumps(index,ensure_ascii=False,separators=(',',':'))+'\n')
        temp.replace(out/'editions'/(locale+'.json'))
    print(f'{len(indices)} locales, {len(pack.entries)} unique runtime payloads, {pack.size:,} bytes in {len(pack.chunks)} content-addressed chunks.')

if __name__=='__main__':main()
