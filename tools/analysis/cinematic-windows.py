#!/usr/bin/env python3
"""Resolve cooperative in-level cinematics to their original actor, behavior and PC."""
import gzip
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'original-game-decompiled/openspace'
# These schedules direct Alex or the camera during a story interaction. Keep
# level menus, player-directed tasks, movement and minigame controllers out.
SCHEDULES = {
    '1etage': {'Mmaison': [35, 36]},
    '2etage': {'mmaison2e': [7, 22]},
    'barn_test': {'____gp': [5, 8], 'MEtable': [1, 2, 26, 33]},
    'ecurie_int': {'mEcurie': [0, 4, 7]},
    'labyrinth': {'mAmbianceTrain': [1], 'MWorldChamps': [5]},
    'env_ecurie': {'mPancarteEcurie': [5, 7], 'mWorldEcurieExterieur': [0], 'mEcExt': [3]},
    'env_etable': {'mPancarteConstruction': [4, 7], 'mWorldEtableExterieur': [9, 12, 13, 15, 16]},
    'env_poulailler': {'MPoulailler': [0], 'MPancarteConstructionPoulailler': [5, 8]},
    'envir_maison_lac': {'MMaison_Ext': [0, 5, 8, 9, 10, 11, 12],
                         'MWorldMaison_Ext': [21], 'MCane': [4], 'MGrandMereExt': [2, 3]},
    'jardin': {'MJardin': [9, 11]}
}

def offset(address):
    block, rest = address.split('+')
    if block != 'level:1101':
        raise ValueError(f'Unexpected scene-block reference {address}')
    return int(rest.split('@')[0], 16)

def window(scene, folder):
    data = json.loads((folder / 'scene.json').read_text())
    text = gzip.open(folder / 'scripts.txt.gz', 'rt').read()
    scripts = {chunk.splitlines()[0]: chunk.splitlines()[1:] for chunk in text.split('\nScript ')[1:]}
    wanted = {f'{model}.Rule[{idx}]' for model, rules in SCHEDULES.get(scene, {}).items() for idx in rules}
    # The book's page-selection reflex waits for user input. Only its
    # narration after that wait is eligible, including the final award.
    wanted.add('MDummyBook.Rule[0]')
    found = {}
    touch_waits = set()
    for address, actor in data['actors'].items():
        intel = actor.get('intelligence')
        if not intel: continue
        model = data['ai_models'][actor['model']]
        for behavior in model['behaviors']:
            meta = data['behaviors'][behavior]
            label = meta['label']
            if label not in wanted: continue
            lines = scripts[meta['schedule']]
            physical = [row for row in lines if row.startswith('level:1101+')]
            if not physical: raise ValueError((scene,label))
            begin, end = offset(physical[0].split()[0]), offset(physical[-1].split()[0])
            if scene == 'envir_maison_lac' and label.startswith('MMaison_Ext.'):
                for i, row in enumerate(physical[:-3]):
                    if 'Action_WaitBoolean' in row and re.search(r'DsgVarRef\[(30|31|37)\]',physical[i+1]):
                        touch_waits.add(offset(physical[i+3].split()[0]))
            if label == 'MDummyBook.Rule[0]':
                for i, row in enumerate(physical):
                    if 'Action_WaitBoolean' in row and 'DsgVarRef[5]' in physical[i+1] and 'Action_WaitEndOfAnimPerso' in physical[i+3]:
                        # WaitBoolean resumes *at* the animation-wait node. It
                        # remains unskippable until that original input ends.
                        begin = offset(physical[i+3].split()[0])+8
                        break
                else: raise ValueError((scene,label,'book interaction boundary'))
            selected = '\n'.join(row for row in physical if offset(row.split()[0]) >= begin)
            if re.search(r'Cond_(?:Just)?(?:Pressed|Released)But|Action_.*Confirmation|Action_.*WaitBut', selected):
                raise ValueError((scene,label,'input in selected segment'))
            key=(actor['names'][2],label)
            found[key] = [offset(intel['record']),offset(behavior),begin,end]
    missing=wanted-{label for _,label in found}
    if missing: raise ValueError((scene,missing))
    if scene == 'envir_maison_lac' and touch_waits != {0x13f28,0x143b8,0x1561c,0x15a74,0x15f1c,0x17b38}:
        raise ValueError((scene,'tutorial input boundaries',touch_waits))
    return found

def speech_sources(folder):
    data = json.loads((folder / 'scene.json').read_text())
    text = gzip.open(folder / 'scripts.txt.gz', 'rt').read()
    scripts = {chunk.splitlines()[0]: chunk.splitlines()[1:] for chunk in text.split('\nScript ')[1:]}
    speakers = set()
    for actor, meta in data['actors'].items():
        model = data['ai_models'].get(meta.get('model'))
        if not model: continue
        for behavior in model['behaviors']:
            plan = data['behaviors'][behavior]
            for script in [plan['schedule'], *plan['scripts']]:
                if not script: continue
                lines = scripts[script]
                for i, line in enumerate(lines):
                    if 'Proc_LSY_StartSpeech' not in line: continue
                    target = actor
                    if i >= 2 and 'Operator_Ultra' in lines[i-2]:
                        ref = re.search(r'PersoRef\(([^)]+)\)', lines[i-1])
                        if ref: target = ref[1]
                        elif 'MainActor' in lines[i-1]:
                            target = next(k for k,a in data['actors'].items() if a['names'][2]=='Alex')
                        else: continue
                    if target in data['actors']:
                        origin = data['actors'][target]['origin']
                        if origin.startswith('level:0602+'):
                            speakers.add(int(origin.split('+')[1].split('@')[0],16))
    return sorted(speakers)

def main():
    editions = {}
    actors = {}
    for scene in json.loads((DATA / 'scenes.json').read_text()):
        name = scene['scene']
        if name in {'bkgd', 'env_intro', 'conclusion'}: continue
        folder = DATA / 'scenes' / scene['canonical']
        rows = window(name, folder)
        voices = speech_sources(folder)
        for alias in scene['aliases']:
            edition = Path(alias).parts[2]
            editions.setdefault(edition, {})[name] = rows
            actors.setdefault(edition, {})[name] = voices
    canonical = editions['nl']
    def write(f, variable, sets):
        print(f'export const {variable} = {{',file=f)
        for name,rows in sorted(sets.items()):
            print(f'  {json.dumps(name)}: [',file=f)
            for (actor,label), row in rows.items():
                values=', '.join(hex(n) for n in row)
                print(f'    [{values}], // {actor} · {label}',file=f)
            print('  ],',file=f)
        print('};',file=f)
    if editions['es'] != canonical or editions['pt'] != canonical:
        raise ValueError('Additional edition-specific script windows')
    dest=ROOT/'source/host/story-sequences.js'
    with dest.open('w') as f:
        print('// Generated from four edition assemblies by tools/analysis/cinematic-windows.py.', file=f)
        print('// Entries give actor AI record, current behavior, first eligible node and end node.',file=f)
        write(f,'storySequences',canonical)
        changes={name:rows for name,rows in editions['en-fr-de'].items() if rows != canonical[name]}
        write(f,'multilingualOverrides',changes)
        if any(speakers != actors['nl'] for speakers in actors.values()):
            raise ValueError('Different speech actor objects in another edition')
        print('export const speechActors = {',file=f)
        for name, offsets in sorted(actors['nl'].items()):
            print(f'  {json.dumps(name)}: [{", ".join(hex(p) for p in offsets)}],',file=f)
        print('};',file=f)
    print(sum(len(v) for v in canonical.values()), 'scene-local schedules compared across four editions')

if __name__ == '__main__':
    main()
