#!/usr/bin/env python3
"""Build a static game distribution from the analyzed original disc contents."""
from pathlib import Path
import argparse
import importlib.util
import json
import os
import subprocess
import shutil
import sys
import tempfile
from PIL import Image

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'dist'

def copy_tree(src,dst):
    # Use copy-on-write friendly hardlinks for the large immutable pack files.
    for p in src.rglob('*'):
        target=dst/p.relative_to(src)
        if p.is_dir():
            target.mkdir(parents=True,exist_ok=True)
        elif p.is_file():
            target.parent.mkdir(parents=True,exist_ok=True)
            if target.exists() and os.path.samefile(p,target):
                continue
            tmp=target.with_name('.'+target.name+'.building')
            tmp.unlink(missing_ok=True)
            if 'packs' in p.parts:
                try: os.link(p,tmp)
                except OSError: shutil.copyfile(p,tmp)
            else: shutil.copyfile(p,tmp)
            tmp.replace(target)

def resources():
    media=ROOT/'public/media'
    media.mkdir(parents=True,exist_ok=True)
    cover = next((ROOT/'working-media/trees/nl').rglob('Cover.tif'), None)
    if cover:
        pic=Image.open(cover).convert('RGB')
        w,h=pic.size
        pic=pic.crop((int(w*.525),int(h*.305),w,int(h*.919)))
        pic.thumbnail((980,950))
        pic.save(media/'farm.webp',quality=90)
    elif not (media/'farm.webp').is_file():
        raise FileNotFoundError('Missing public/media/farm.webp, the chooser artwork from the source release')
    Image.open(ROOT/'working-media/discs/nl/InstData/alex_u.PCX').save(media/'alex.png')
    original=ROOT/'working-media/discs/nl/Videos/logo.avi'
    packets=json.loads(subprocess.check_output(['ffprobe','-v','error','-select_streams','v','-show_entries','packet=pos,size','-of','json',original]))['packets']
    # IV50 stores a held picture as a two-byte start code, type 4 and frame number.
    # Preserve its timestamp and present the previous picture for that frame.
    with original.open('rb') as src:
        for packet in packets:
            if int(packet['size'])<=2:
                src.seek(int(packet['pos']))
                if int(packet['size'])!=2 or src.read(1)!=b'\x9f':
                    raise ValueError('Unexpected short packet in the original logo')
    with tempfile.TemporaryDirectory() as temp:
        video=Path(temp)/'pictures.nut'
        subprocess.run(['ffmpeg','-v','error','-i',original,'-map','0:v:0','-c','copy','-bsf:v',r'noise=drop=lte(size\,2)','-f','nut',video],check=True)
        subprocess.run(['ffmpeg','-v','error','-xerror','-y','-i',video,'-i',original,
                        '-map','0:v','-map','1:a','-vf','fps=fps=1000000/41667:round=up:eof_action=pass',
                        '-c:v','libx264','-crf','16','-preset','fast','-pix_fmt','yuv420p','-c:a','aac',
                        '-b:a','160k','-movflags','+faststart',media/'logo.mp4'],check=True)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stage-only',action='store_true',help='Use the existing media, assets and recompiled modules for local runtime checks')
    args=parser.parse_args()
    if not args.stage_only:
        compiler_python = os.environ.get('ALEX_COMPILER_PYTHON') or sys.executable
        if 'ALEX_COMPILER_PYTHON' not in os.environ and importlib.util.find_spec('capstone') is None:
            compiler_python = shutil.which('re-python') or sys.executable
        subprocess.run([compiler_python,'tools/recomp/build.py','--out','public/game','--asyncify','--trace','0x402330,0x49f200,0x4463a0'],check=True,cwd=ROOT)
        subprocess.run([sys.executable,'tools/pack-assets.py','--out','build/assets'],check=True,cwd=ROOT)
        resources()
    for path in [ROOT/'public/game/alex.wasm',ROOT/'public/game/alex.asyncify.wasm',ROOT/'build/assets/editions/en.json']:
        if not path.is_file(): raise SystemExit('Missing build input '+str(path))
    copy_tree(ROOT/'public',OUT)
    copy_tree(ROOT/'source',OUT/'src')
    # A renamed runtime module must also disappear from incremental releases.
    for path in (OUT/'src').rglob('*'):
        if path.is_file() and not (ROOT/'source'/path.relative_to(OUT/'src')).is_file():
            path.unlink()
    copy_tree(ROOT/'build/assets',OUT/'assets')

if __name__=='__main__':main()
