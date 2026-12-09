#!/usr/bin/env python3
"""Export address lists and file identities needed to build from the four retail discs."""
import csv
import gzip
import io
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ANALYSIS = ROOT / 'original-game-decompiled'
OUT = Path(__file__).resolve().parent


def export(name, data):
    with (OUT / name).open('wb') as stream:
        with gzip.GzipFile(filename='', mode='wb', fileobj=stream, mtime=0) as compressed:
            compressed.write(json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode())


def main():
    media = ANALYSIS / 'media'
    files = [json.loads(line) for line in (media / 'files.jsonl').open()]
    directories = [json.loads(line) for line in (media / 'directories.jsonl').open()]
    profiles = {p.stem: json.loads(p.read_bytes()) for p in sorted((media / 'runtime').glob('*.json'))}
    editions = {}
    disc_files = {}
    by_digest = {}
    for profile in profiles.values():
        edition, tree = profile['edition'], profile['disc_tree']
        if edition in editions:
            continue
        disc = next(r for r in files if r['tree_id'] + '!/' + r['original_path'] == tree)
        rows = [r for r in files if r['tree_id'] == tree]
        disc_files[edition] = {r['original_path']: r['sha256'] for r in rows}
        for r in rows:
            by_digest.setdefault(r['sha256'], (edition, r['original_path']))
        editions[edition] = dict(sha256=disc['sha256'], size=disc['size'],
            directories=[r['original_path'] for r in directories if r['tree_id'] == tree],
            files=[[r['original_path'], r['size'], r['sha256']] for r in rows])
    locales = {}
    for lang, p in profiles.items():
        install = {}
        for logical, src in p['install'].items():
            member, digest = src['original_path'], src['sha256']
            if disc_files[p['edition']].get(member) == digest:
                install[logical] = [p['edition'], member]
            else:
                install[logical] = by_digest[digest]
        locales[lang] = dict(edition=p['edition'], language_value=p['language_value'], install=install)
    export('retail-files.json.gz', {'discs': editions, 'locales': locales})

    index = {name:(ANALYSIS/name).read_text() for name in ['native/analysis-index.json','native/retail-code-comparison.json']}
    primary = profiles['nl']['install']['alex_d3d.exe']['sha256']
    known = {primary} | {src['sha256'] for p in profiles.values() for k,src in p['install'].items() if k.startswith('dll/') and k.endswith('.dll')}
    for digest in sorted(known):
        for file, fields, sep in [('functions.csv',['address','name','body_ranges'],','),('supplement/functions.tsv',['entry','body_ranges'],'\t')]:
            relative = f'native/modules/{digest}/{file}'
            with (ANALYSIS / relative).open(newline='') as src, io.StringIO(newline='') as dest:
                writer = csv.DictWriter(dest, fields, delimiter=sep, extrasaction='ignore', lineterminator='\n')
                writer.writeheader()
                for row in csv.DictReader(src, delimiter=sep):
                    if row['body_ranges']:
                        writer.writerow(row)
                index[relative] = dest.getvalue()
    name = 'openspace/native-opcodes.json'
    tables = json.loads((ANALYSIS/name).read_bytes())['modules'][primary]['tables']
    slim = {k:{'offsets':v['offsets'],'entries':[{field:r[field] for field in ('va','handlers')} for r in v['entries']]} for k,v in tables.items()}
    index[name] = json.dumps({'modules':{primary:{'tables':slim}}},separators=(',',':'))
    export('native-addresses.json.gz', index)


if __name__ == '__main__':
    main()
