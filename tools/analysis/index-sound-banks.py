"""Index BNM memory and streamed banks by exact original path and content identity."""
from collections import Counter
import json
from pathlib import Path
import struct

ROOT = Path(__file__).resolve().parents[2]
MEDIA = ROOT / 'original-game-decompiled/media'
OUT = ROOT / 'original-game-decompiled/audio'


def bank_entries(data):
    version, event_offset, event_count, sounds_offset, sounds_count = struct.unpack_from('<5I', data)
    if version != 0 or event_offset != 44 or event_offset + event_count * 32 != sounds_offset:
        raise ValueError(f'Unsupported BNM header {data[:20].hex()}')
    if sounds_offset + 92 * sounds_count > len(data):
        raise ValueError('BNM resource table extends past EOF')
    events = []
    sounds = []
    for i in range(event_count):
        at = event_offset + 32 * i
        events.append({'at':at, 'words':list(struct.unpack_from('<8I',data,at))})
    for i in range(sounds_count):
        at = sounds_offset + 92 * i
        rid, kind, in_memory, size, offset = struct.unpack_from('<5I',data,at)
        row = {'at':at,'id':f'{rid:08x}','type':kind}
        if kind == 1:
            filename = data[at+72:at+92].split(b'\0',1)[0].decode('cp1252')
            rate, bits, channels, codec = struct.unpack_from('<IHHI',data,at+60)
            streamed,looped,extent = struct.unpack_from('<III', data, at+44)
            row.update(filename=filename,sample_rate=rate,bits=bits,channels=channels,
                       codec=codec,loop=bool(looped & 1),stream_size=size,
                       external=bool(streamed & 1 or not in_memory),
                       stored_offset=offset,stored_extent=extent)
            if not row['external']:
                base_slot = {1:28,2:20,4:32}.get(codec)
                if base_slot is not None:
                    start = struct.unpack_from('<I',data,base_slot)[0] + offset
                    if start + size <= len(data):
                        row['file_offset'] = start
                    else:
                        row['range_error'] = [start,size,len(data)]
        sounds.append(row)
    return {'version':version,'event_records':events,'resource_records':sounds}


def main():
    records = [json.loads(line) for line in (MEDIA/'files.jsonl').open()]
    lookup = {(r['tree_id'],r['original_path'].casefold()):r for r in records}
    unique = {}
    aliases = []
    for record in records:
        name = record['original_path'].casefold()
        if not name.endswith('.bnm'):
            continue
        key = record['sha256']
        if key not in unique:
            try:
                unique[key] = bank_entries((MEDIA/record['object']).read_bytes())
            except (ValueError,struct.error) as error:
                unique[key] = {'error':str(error)}
        parent = Path(name).parent.as_posix().replace('/soundmemory/','/sound/').replace('/soundstream/','/sound/')
        alias = {'tree_id':record['tree_id'],'edition':record['edition'],
                 'path':record['original_path'],'sha256':key,'external_file_refs':{}}
        for e in unique[key].get('resource_records',[]):
            if not e.get('external'):
                continue
            wanted = (Path(parent)/e['filename'].replace('\\','/').lower()).as_posix()
            target = lookup.get((record['tree_id'],wanted))
            alias['external_file_refs'][str(e['at'])] = target['sha256'] if target else None
        aliases.append(alias)
    OUT.mkdir(exist_ok=True,parents=True)
    (OUT/'banks').mkdir(exist_ok=True)
    for k,item in unique.items():
        (OUT/'banks'/f'{k}.json').write_text(json.dumps(item,indent=1)+'\n')
    with (OUT/'bank-paths.jsonl').open('w') as f:
        for item in aliases:
            f.write(json.dumps(item)+'\n')
    print(len(aliases),'bank paths;',len(unique),'distinct banks;',
          sum('error' in b for b in unique.values()),'header errors')
    print(Counter(r['type'] for b in unique.values() for r in b.get('resource_records',[])))


if __name__ == '__main__':
    main()
