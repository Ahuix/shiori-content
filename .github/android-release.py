#!/usr/bin/env python3
"""Publishes an Android build of Shiori on Shiori's own site (the Hong Kong bucket).

Downloads the APK that EAS built (`eas build -p android --profile apk`), checks it is Shiori
(package name, version, signing certificate: Android only installs an update signed with the
same key), and uploads to android/ in the bucket:
  android/Shiori-<version>.apk   this version, kept
  android/Shiori.apk             always the newest (the download page's button)
  android/latest.json            version, size, checksum; the app and the download page read it

Needs OSS_* (as mirror-oss.py), SITE_URL, and aapt2 and apksigner (Android build-tools).
Usage: python android-release.py <apk-url-or-file>
"""
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

import oss2

PACKAGE = 'au.com.elecx.shiori'


def tool(name: str) -> str:
    root = os.path.join(os.environ['ANDROID_HOME'], 'build-tools')
    ver = sorted(os.listdir(root), key=lambda v: [int(x) if x.isdigit() else 0 for x in re.split(r'[.-]', v)])[-1]
    return os.path.join(root, ver, name)


def main(src: str) -> None:
    path = 'Shiori.apk'
    if src.startswith('http'):
        urllib.request.urlretrieve(src, path)
    else:
        path = src
    size = os.path.getsize(path)
    sha256 = hashlib.sha256(open(path, 'rb').read()).hexdigest()

    badging = subprocess.run([tool('aapt2'), 'dump', 'badging', path], capture_output=True, text=True, check=True).stdout
    m = re.search(r"package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'", badging)
    if not m:
        sys.exit('not an APK aapt2 can read')
    package, code, version = m.group(1), int(m.group(2)), m.group(3)
    if package != PACKAGE:
        sys.exit(f'package is {package}, expected {PACKAGE}')
    certs = subprocess.run([tool('apksigner'), 'verify', '--print-certs', path], capture_output=True, text=True, check=True).stdout
    cert = re.search(r'certificate SHA-256 digest: ([0-9a-f]+)', certs).group(1)
    print(f'{package} {version} ({code}), {size / 1048576:.1f} MB, signed {cert[:16]}…')

    auth = oss2.AuthV4(os.environ['OSS_ACCESS_KEY_ID'], os.environ['OSS_ACCESS_KEY_SECRET'])
    bucket = oss2.Bucket(auth, os.environ['OSS_ENDPOINT'], os.environ['OSS_BUCKET'], region=os.environ['OSS_REGION'])
    try:
        prev = json.loads(bucket.get_object('android/latest.json').read())
    except oss2.exceptions.NotFound:  # NoSuchKey, or a plain 404 once the bucket serves a website
        prev = None
    if prev:
        if prev.get('cert') != cert:
            sys.exit('signed with a different key from the published version: phones could not update. Build it with the same EAS keystore.')
        if code <= int(prev.get('versionCode', 0)):
            sys.exit(f'versionCode {code} is not newer than the published {prev.get("versionCode")}')

    site = os.environ.get('SITE_URL', '').rstrip('/')
    name = f'Shiori-{version}.apk'
    apk_headers = {'Content-Type': 'application/vnd.android.package-archive', 'Content-Disposition': f'attachment; filename="{name}"'}
    bucket.put_object_from_file(f'android/{name}', path, headers={**apk_headers, 'Cache-Control': 'public, max-age=31536000, immutable'})
    bucket.put_object_from_file('android/Shiori.apk', path, headers={**apk_headers, 'Cache-Control': 'no-cache'})
    latest = {
        'version': version,
        'versionCode': code,
        'size': size,
        'sha256': sha256,
        'cert': cert,
        'apk': f'android/{name}',
        'page': f'{site}/download.html' if site else '',
        'date': time.strftime('%Y-%m-%d'),
    }
    bucket.put_object('android/latest.json', json.dumps(latest, indent=2), headers={'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache'})
    print(json.dumps(latest, indent=2))
    with open(os.environ.get('GITHUB_OUTPUT', os.devnull), 'a') as out:
        out.write(f'version={version}\nname={name}\npath={path}\n')


if __name__ == '__main__':
    main(sys.argv[1])
