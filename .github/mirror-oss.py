#!/usr/bin/env python3
"""Copies the GitHub Pages site (the web version, its pages, and the downloadable content:
content/, audio/, sound/) to the Hong Kong bucket (Alibaba Cloud OSS). The app falls back
to the bucket where github.io can't be reached (mainland China), and Shiori's own domain
serves the whole site from it. Runs in the content repo's GitHub Actions after each publish;
uploads only changed files and removes deleted ones. Leaves android/ alone: the APKs are
uploaded by android-release.py.

Needs OSS_ACCESS_KEY_ID, OSS_ACCESS_KEY_SECRET, OSS_BUCKET, OSS_ENDPOINT and OSS_REGION.
Usage: python mirror-oss.py            (the whole site, from the repo root)
"""
import hashlib
import mimetypes
import os

import oss2

SKIP_DIRS = {'.git', '.github'}
SKIP_FILES = {'README.md', '.nojekyll', 'CNAME'}
KEEP_PREFIXES = ('android/',)  # not part of the repo
TYPES = {
    '.json': 'application/json; charset=utf-8',
    '.mp3': 'audio/mpeg',
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
}
FRESH = {'.json', '.html', '.js', '.webmanifest'}  # same names, new contents with every publish


def md5(path: str) -> str:
    h = hashlib.md5()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    # V4 signatures (newer Alibaba Cloud accounts accept only these)
    auth = oss2.AuthV4(os.environ['OSS_ACCESS_KEY_ID'], os.environ['OSS_ACCESS_KEY_SECRET'])
    bucket = oss2.Bucket(auth, os.environ['OSS_ENDPOINT'], os.environ['OSS_BUCKET'], region=os.environ['OSS_REGION'])
    local: dict[str, str] = {}
    for root, dirs, files in os.walk('.'):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in files:
            path = os.path.join(root, name)
            key = os.path.relpath(path, '.').replace(os.sep, '/')
            if key in SKIP_FILES:
                continue
            local[key] = path
    remote: dict[str, str] = {}
    for obj in oss2.ObjectIterator(bucket):
        if not obj.key.startswith(KEEP_PREFIXES):
            remote[obj.key] = obj.etag.strip('"').lower()
    uploaded = 0
    for key, path in sorted(local.items()):
        if remote.get(key) == md5(path):
            continue
        ext = os.path.splitext(path)[1]
        headers = {
            'Content-Type': TYPES.get(ext) or mimetypes.guess_type(path)[0] or 'application/octet-stream',
            'Cache-Control': 'no-cache' if ext in FRESH else 'public, max-age=3600',
        }
        bucket.put_object_from_file(key, path, headers=headers)
        uploaded += 1
    stale = sorted(k for k in remote if k not in local)
    for i in range(0, len(stale), 1000):
        bucket.batch_delete_objects(stale[i : i + 1000])
    print(f'{uploaded} uploaded, {len(stale)} removed, {len(local)} files in the mirror')


if __name__ == '__main__':
    main()
