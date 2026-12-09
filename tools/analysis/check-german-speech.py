"""Decode the 16 files named in the disc notes, then measure each playback separately."""
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import tempfile
import time

import numpy as np


def main():
    root = Path(__file__).resolve().parents[2]
    base = root / 'working-media/discs/en-fr-de/gamedata/world'
    note = next((root / 'working-media/trees/en-fr-de').rglob('*notes*.txt'))
    names = sorted(set(re.findall(r'German\\(\w+\.mpu)', note.read_text(), re.IGNORECASE)))
    if len(names) != 16:
        raise ValueError(f'Expected the 16 unique names from the disc notes, got {len(names)}')
    banks = {p.name: p.read_bytes().lower() for p in (base / 'soundMemory/German').glob('*.bnm')}
    # Put each file on a separate, otherwise silent output. Capture post-mix PCM
    # at the same sample rate, independent of the desktop and of the running game.
    sink = 'alex_disc_audio_audit'
    module_id = subprocess.check_output(['pactl', 'load-module', 'module-null-sink',
                                        'sink_name=' + sink, 'rate=44100', 'channels=1'], text=True).strip()
    rows = []
    try:
        for name in names:
            asset = base / 'Sound/German' / name
            data = asset.read_bytes()
            result = subprocess.run([root / 'work/mpu-frames', asset], capture_output=True)
            pcm = np.frombuffer(result.stdout, dtype='<f4')
            row = {
                'asset': str(asset.relative_to(root)), 'bytes': len(data),
                'sha256': hashlib.sha256(data).hexdigest(),
                'declared_samples': struct.unpack_from('<I', data)[0],
                'decoder_status': result.returncode, 'detail': result.stderr.decode().strip(),
                'pcm_f32le_sha256': hashlib.sha256(result.stdout).hexdigest(),
                'decoded_samples': len(pcm),
                'memory_banks_with_literal_filename':
                    [key for key, blob in sorted(banks.items()) if name.lower().encode() in blob],
            }
            if result.returncode == 0:
                with tempfile.TemporaryFile() as output:
                    audio_opts = ['--raw', '--rate=44100', '--channels=1', '--format=float32le',
                                  '--latency-msec=40']
                    recorder = subprocess.Popen(['parecord', '-d', sink + '.monitor', *audio_opts],
                                                stdout=output)
                    try:
                        time.sleep(.25)
                        subprocess.run(['paplay', '-d', sink, *audio_opts], input=result.stdout,
                                       check=True, timeout=len(pcm) / 44100 + 12)
                        time.sleep(.2)
                    finally:
                        recorder.terminate()
                        recorder.wait(timeout=5)
                    output.seek(0)
                    captured = np.frombuffer(output.read(), dtype='<f4')
                # Match four separated, non-silent source windows against the output.
                # This also tolerates latency and a fixed volume on the monitor.
                scores = []
                for block in np.array_split(np.arange(len(pcm)), 4):
                    origin = int(block[np.argmax(np.abs(pcm[block]))])
                    start = min(max(origin - 512, 0), len(pcm) - 1024)
                    reference = pcm[start:start + 1024].astype('d')
                    audio = captured[max(0, start - 44100):start + 45124].astype('d')
                    dots = np.correlate(audio, reference, mode='valid')
                    energies = np.correlate(audio * audio, np.ones(1024), mode='valid')
                    scale = np.sqrt(energies * np.dot(reference, reference))
                    scores.append(round(float(np.max(dots / np.maximum(scale, 1.e-12))), 5))
                row.update(playback_rate=44100, monitor_samples=len(captured),
                           quarter_window_correlations=scores, playback_pass=min(scores) >= .9)
            rows.append(row)
            print(name, row.get('quarter_window_correlations'), flush=True)
    finally:
        subprocess.run(['pactl', 'unload-module', module_id], check=True)
    out = root / 'original-game-decompiled/audio/german-recovered.json'
    out.write_text(json.dumps(rows, indent=2) + '\n')
    if not all(row.get('playback_pass') for row in rows):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
