"""Identify original bank music and effects in a recording of the browser mixer."""
import argparse
import concurrent.futures
import json
from pathlib import Path
import re
import subprocess

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
RATE = 6000
BANK = ROOT / 'working-media/discs/en-fr-de/gamedata/world/Sound'
CACHE = ROOT / 'work/audio/decoded-banks'
VGM = ROOT / 'work/vgmstream-build/cli/vgmstream-cli'


def run(cmd, data=None):
    return subprocess.check_output(cmd, input=data, stderr=subprocess.DEVNULL)


def pcm(source, data=None):
    raw = run(['ffmpeg', '-v', 'error', '-i', str(source), '-ar', str(RATE), '-ac', '1', '-f', 'f32le', '-'], data)
    return np.frombuffer(raw, '<f4')


def extract(path, indexes, effects):
    for i in indexes:
        info = run([VGM, '-m', '-s', str(i), path]).decode()
        name = re.search(r'^stream name: (.+)$', info, re.M)[1]
        if effects and not name.lower().endswith(('.apm','.wav')):
            continue
        if 'layout: segmented' in info or 'layout: layered' in info:
            continue
        cache = CACHE / f'{path.stem}-{i}.npy'
        if not cache.is_file():
            raw = run([VGM, '-i', '-s', str(i), '-p', path])
            np.save(cache, pcm('pipe:0', raw))
        yield (path.name, i, name, np.load(cache))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('capture', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--banks', default='17,21,68,70,71,78,80,81')
    parser.add_argument('--effects', action='store_true',help='Examine short named effect waveforms')
    args = parser.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)
    captured = np.diff(pcm(args.capture)).astype('d')
    window = 240 if args.effects else 800
    n = 1 << (len(captured) + window - 1).bit_length()
    fft = np.fft.rfft(captured, n)
    power = np.r_[0., np.cumsum(captured ** 2)]
    norms = np.sqrt(np.maximum(power[window:] - power[:-window], 0))
    def analyze(stream):
        bank, index, name, samples = stream
        samples = np.diff(samples).astype('d')
        matches = []
        step = max(window // 3, min(RATE, len(samples) // 14))
        for start in range(0, len(samples) - window + 1, step):
            w = samples[start:start + window]
            norm = np.linalg.norm(w)
            if norm < .025:
                continue
            dot = np.fft.irfft(fft * np.fft.rfft(w[::-1], n), n)[window-1:len(captured)]
            corr = dot / np.maximum(1.e-7, norms * norm)
            at = int(np.argmax(corr))
            matches.append((float(corr[at]), at - start, at))
        if not matches:
            return
        peak, offset, at = max(matches)
        aligned = [s for s, d, _ in matches if s >= .36 and abs(d - offset) <= RATE * .009]
        return dict(bank=bank, stream=index, original_name=name, correlation=round(peak, 4), aligned_windows=len(aligned), offset_seconds=round(offset/RATE, 4), peak_at_seconds=round(at/RATE, 4))
    sources=[]
    for b in args.banks.split(','):
        p = BANK / f'Bnk_{b}.bnm'
        info = run([VGM, '-m', p]).decode()
        count = re.search(r'^stream count: (\d+)', info, re.M)
        sources.extend(extract(p, range(1, (int(count[1]) if count else 1) + 1), args.effects))
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        rows = [r for r in pool.map(analyze, sources) if r]
    if args.effects:
        rows.sort(key=lambda r:(r['aligned_windows']>=3, r['correlation']),reverse=True)
    else:
        rows.sort(key=lambda r:r['correlation'],reverse=True)
    args.output.write_text(json.dumps(dict(recording=str(args.capture), sample_rate=RATE, capture_seconds=len(captured)/RATE, banks=args.banks, tested=len(rows), strongest=rows[:12]),indent=2)+'\n')
    print([(r['bank'],r['stream'],r['correlation'],r['aligned_windows']) for r in rows[:4]])


if __name__ == '__main__':
    main()
