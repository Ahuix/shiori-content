#!/usr/bin/env python3
"""Copies the downloadable content (content/, audio/, sound/) of the GitHub Pages
site to the Hong Kong bucket (Alibaba Cloud OSS) that the app falls back to where
github.io can't be reached (mainland China). Runs in the content repo's GitHub
Actions after each publish; uploads only changed files and removes deleted ones.

Needs OSS_ACCESS_KEY_ID, OSS_ACCESS_KEY_SECRET, OSS_BUCKET, OSS_ENDPOINT and OSS_REGION.
Usage: python mirror-oss.py content audio sound
"""
import hashlib
import mimetypes
import os
import sys

import oss2

TYPES = {'.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg'}


def md5(path: str) -> str:
    h = hashlib.md5()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def main(dirs: list[str]) -> None:
    # V4 signatures (newer Alibaba Cloud accounts accept only these)
    auth = oss2.AuthV4(os.environ['OSS_ACCESS_KEY_ID'], os.environ['OSS_ACCESS_KEY_SECRET'])
    bucket = oss2.Bucket(auth, os.environ['OSS_ENDPOINT'], os.environ['OSS_BUCKET'], region=os.environ['OSS_REGION'])
    local: dict[str, str] = {}
    for d in dirs:
        for root, _, files in os.walk(d):
            for name in files:
                path = os.path.join(root, name)
                local[path.replace(os.sep, '/')] = path
    remote: dict[str, str] = {}
    for d in dirs:
        for obj in oss2.ObjectIterator(bucket, prefix=f'{d}/'):
            remote[obj.key] = obj.etag.strip('"').lower()
    uploaded = 0
    for key, path in sorted(local.items()):
        if remote.get(key) == md5(path):
            continue
        ext = os.path.splitext(path)[1]
        headers = {
            'Content-Type': TYPES.get(ext) or mimetypes.guess_type(path)[0] or 'application/octet-stream',
            # indexes change with every publish; recordings rarely
            'Cache-Control': 'no-cache' if ext == '.json' else 'public, max-age=3600',
        }
        bucket.put_object_from_file(key, path, headers=headers)
        uploaded += 1
    stale = sorted(k for k in remote if k not in local)
    for i in range(0, len(stale), 1000):
        bucket.batch_delete_objects(stale[i : i + 1000])
    print(f'{uploaded} uploaded, {len(stale)} removed, {len(local)} files in the mirror')


if __name__ == '__main__':
    main(sys.argv[1:] or ['content', 'audio', 'sound'])
