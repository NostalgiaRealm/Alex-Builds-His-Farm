"""Look for identifiable original speech inside a mono 22050 Hz signed PCM recording."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import subprocess
import numpy as np

ROOT = Path(__file__).resolve().parents[2]

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('capture', type=Path)
    parser.add_argument('folder', type=Path)
    parser.add_argument('report', type=Path)
    args = parser.parse_args()
    mix = np.fromfile(args.capture, dtype='<i2').astype('d') / 32768
    # Identical linear low-pass for capture and references. Work at 5512.5 Hz.
    def shrink(a, factor):
        a = a[:len(a) // factor * factor].reshape(-1,factor).mean(axis=1)
        return np.diff(a)
    mix = shrink(mix,4)
    chunk = 2205
    size = 1 << (len(mix) + chunk - 1).bit_length()
    fft = np.fft.rfft(mix,size)
    energy = np.r_[0,np.cumsum(mix*mix)]
    denom = np.sqrt(np.maximum(0,energy[chunk:]-energy[:-chunk]))
    def test(path):
        if path.suffix.lower() == '.mpu':
            result=subprocess.run([ROOT/'work/mpu-frames',path],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
            if result.returncode: return
            raw=np.frombuffer(result.stdout,dtype='<f4').astype('d')
        elif path.suffix.lower() in ('.apm','.wav'):
            result=subprocess.run(['ffmpeg','-loglevel','error','-i',path,'-ar','44100','-ac','1','-f','f32le','pipe:1'],capture_output=True)
            if result.returncode:return
            raw=np.frombuffer(result.stdout,dtype='<f4').astype('d')
        else:return
        ref=shrink(raw,8)
        points=[]
        # Look across the entire utterance, with half-window overlap.
        for start in range(0,len(ref)-chunk+1,chunk//2):
            window=ref[start:start+chunk]
            mag=np.linalg.norm(window)
            if mag < .015:continue
            dots=np.fft.irfft(fft*np.fft.rfft(window[::-1],size),size)[chunk-1:len(mix)]
            scores=np.abs(dots)/np.maximum(.00001, denom*mag)
            at=int(np.argmax(scores))
            score=float(scores[at])
            points.append((score,at,start))
        if not points:return
        best=max(points)
        delta=best[1]-best[2]
        aligned=[p for p in points if abs(p[1]-p[2]-delta)<24]
        return {'file':path.name,'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),
                'best_correlation':round(best[0],5),'aligned_windows_over_0_4':sum(p[0]>.4 for p in aligned),
                'recording_offset_seconds':round(delta/5512.5,4)}
    with ThreadPoolExecutor(5) as pool:
        rows=[r for r in pool.map(test,sorted(args.folder.iterdir())) if r]
    rows.sort(key=lambda r:r['best_correlation'],reverse=True)
    args.report.write_text(json.dumps({'recording':str(args.capture),'asset_folder':str(args.folder),
        'assets_compared':len(rows),'strongest_results':rows[:12]},indent=2)+'\n')
    print(rows[:4])
if __name__=='__main__':main()
