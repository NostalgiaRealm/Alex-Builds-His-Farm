#!/usr/bin/env python3
"""Locate original MPU speech in a recorded Wine sink using normalized waveform correlation."""
import argparse
from pathlib import Path
import hashlib
import json
import subprocess
import numpy as np

P=Path(__file__).resolve().parents[1]
RATE=11025
TAGS={'en':('en-fr-de','English'),'fr':('en-fr-de','French'),'de':('en-fr-de','German'),'es':('es','Spanish'),'pt-BR':('pt','Brazil'),'nl':('nl','Dutch')}

def samples(args, data=None):
    raw=subprocess.check_output(['ffmpeg','-hide_banner','-loglevel','error',*args,'-ar',str(RATE),'-ac','1','-f','f32le','pipe:1'],input=data)
    return np.frombuffer(raw,'<f4').astype('d')

def correlate(x, reference):
    # Use two high-energy windows from separate halves. Their independently
    # matched start times agree if both windows came from a single utterance.
    out=[]
    n=min(round(.25*RATE),len(reference)//3)
    fft_size=1<<(len(x)+n-1).bit_length()
    sum2=np.hstack(([0.],np.cumsum(x*x)))
    rx=np.fft.rfft(x,fft_size)
    for half in [0,len(reference)//2]:
        section=reference[half:half+len(reference)//2]
        energies=np.convolve(section**2,np.ones(n),mode='valid')
        offset=int(np.argmax(energies))+half
        w=reference[offset:offset+n].copy()
        w -= w.mean()
        dots=np.fft.irfft(rx*np.fft.rfft(w[::-1],fft_size),fft_size)[n-1:len(x)]
        norm=np.sqrt(np.maximum(sum2[n:]-sum2[:-n],0)*w.dot(w))
        scores=np.divide(dots,norm,out=np.zeros_like(dots),where=norm>1.e-4)
        i=int(np.argmax(scores))
        out.append(dict(window_seconds=round(offset/RATE,4),estimated_onset_seconds=round((i-offset)/RATE,4),score=round(float(scores[i]),4)))
    return out

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag',choices=TAGS)
    parser.add_argument('recording',type=Path)
    parser.add_argument('stems',nargs='+')
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    edition,folder=TAGS[args.tag]
    voice=P/'working-media/discs'/edition/'gamedata/world/Sound'/folder
    x=samples(['-i',str(args.recording)]); rows=[]
    for stem in args.stems:
        path=next(p for p in voice.iterdir() if p.stem.lower()==stem.lower() and p.suffix.lower()=='.mpu')
        process=subprocess.run([P/'work/mpu-frames',path],stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True)
        reference=samples(['-f','f32le','-ar','44100','-ac','1','-i','pipe:0'],process.stdout)
        win=correlate(x,reference)
        rows.append(dict(asset=str(path.relative_to(P)),sha256=hashlib.sha256(path.read_bytes()).hexdigest(),duration_seconds=round(len(reference)/RATE,4),windows=win))
    result=dict(locale=args.tag,recording=str(args.recording),recording_seconds=round(len(x)/RATE,2),analysis_rate=RATE,rows=rows)
    if args.output:args.output.write_text(json.dumps(result,indent=2)+'\n')
    print(args.tag,[(Path(r['asset']).stem,r['windows']) for r in rows])
if __name__=='__main__':main()
