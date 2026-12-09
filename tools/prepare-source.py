#!/usr/bin/env python3
"""Verify the four retail discs and prepare the local inputs for npm run build."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / 'tools' / 'source-inputs'
PREPARED = ROOT / 'build' / 'retail-inputs'
INPUT_DIRS = ('original-game-decompiled', 'working-media')


def read_catalog(name):
    with gzip.open(CATALOG / name, 'rt', encoding='utf8') as stream:
        return json.load(stream)


def verify(path, size, digest):
    if path.stat().st_size == size:
        with path.open('rb') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() == digest:
                return
    raise ValueError(f'File differs from the supported edition: {path} (expected SHA-256 {digest})')


def store(media, path, digest, *, copy=False):
    target = media / 'objects' / digest[:2] / digest
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        if copy:
            shutil.copyfile(path, target)
        else:
            os.link(path, target)
    return target.relative_to(media).as_posix()


def append_record(handle, **record):
    handle.write(json.dumps(record, ensure_ascii=False, separators=(',', ':')) + '\n')


def populate(target, disc_paths, catalog, extractor):
    analysis = target / INPUT_DIRS[0]
    media = analysis / 'media'
    runtime = media / 'runtime'
    runtime.mkdir(parents=True)
    records = {}
    trees = {}
    with (media / 'files.jsonl').open('w') as files, (media / 'directories.jsonl').open('w') as directories:
        for edition, disc in catalog['discs'].items():
            image = disc_paths[edition]
            print(f'Verifying and extracting {edition}: {image.name}', flush=True)
            iso_name = edition + '.iso'
            archive = [edition + '-disc']
            container = '!/'.join([edition, *archive])
            tree = trees[edition] = container + '!/' + iso_name
            iso_object = store(media, image, disc['sha256'], copy=True)
            verified_image = media / iso_object
            verify(verified_image, disc['size'], disc['sha256'])
            append_record(files, edition=edition, tree_id=container, archive_chain=archive,
                          original_path=iso_name, sha256=disc['sha256'], size=disc['size'], object=iso_object)
            disc_root = target / INPUT_DIRS[1] / 'discs' / edition
            disc_root.mkdir(parents=True)
            subprocess.run([extractor, 'x', '-y', '-bso0', '-bsp0', '-o' + str(disc_root), str(verified_image)], check=True)
            for name in disc['directories']:
                append_record(directories, tree_id=tree, original_path=name)
            for name, size, digest in disc['files']:
                member = disc_root / name
                verify(member, size, digest)
                obj = store(media, member, digest)
                append_record(files, edition=edition, tree_id=tree, archive_chain=[*archive, iso_name],
                              original_path=name, sha256=digest, size=size, object=obj)
                records[edition, name] = dict(tree_id=tree, original_path=name, sha256=digest)
    for locale, profile in catalog['locales'].items():
        install = {name: records[tuple(source)] for name, source in profile['install'].items()}
        data = dict(language=locale, edition=profile['edition'], language_value=profile['language_value'],
                    disc_tree=trees[profile['edition']], install=install)
        (runtime / (locale + '.json')).write_text(json.dumps(data, ensure_ascii=False))
    for relative, content in read_catalog('native-addresses.json.gz').items():
        path = analysis / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding='utf8')


def main():
    catalog = read_catalog('retail-files.json.gz')
    parser = argparse.ArgumentParser(description=__doc__)
    for edition in catalog['discs']:
        parser.add_argument('--' + edition, dest=edition, required=True, type=Path, metavar='ISO')
    paths = {edition: path.resolve(strict=True) for edition, path in vars(parser.parse_args()).items()}
    extractor = shutil.which('7z') or shutil.which('7zz')
    if not extractor:
        parser.exit(1, 'Install 7-Zip (7z or 7zz) to extract the retail discs.\n')
    for name in INPUT_DIRS:
        path = ROOT / name
        if os.path.lexists(path) and not (path.is_symlink() and path.resolve() == PREPARED / name):
            parser.exit(1, f'{path} already exists. Use the existing inputs or prepare a fresh checkout.\n')
    if not PREPARED.exists():
        PREPARED.parent.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=PREPARED.parent) as temp:
            staging = Path(temp) / 'inputs'
            populate(staging, paths, catalog, extractor)
            staging.rename(PREPARED)
    for name in INPUT_DIRS:
        path = ROOT / name
        if not path.is_symlink():
            path.symlink_to((PREPARED / name).relative_to(ROOT), target_is_directory=True)
    print(f'Prepared {len(paths)} discs and {len(catalog["locales"])} language profiles. Run npm run build.')


if __name__ == '__main__':
    main()
