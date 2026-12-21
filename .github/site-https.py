#!/usr/bin/env python3
"""Shiori's own domain on the Hong Kong bucket (Alibaba Cloud OSS), with HTTPS.

  python site-https.py setup                 DNS CNAME to the bucket, map the domain to the
                                             bucket (ownership TXT if OSS asks), index.html
                                             as the home page. Safe to run again.
  python site-https.py cert <chain> <key>    attach a certificate (Let's Encrypt, from acme.sh)

The domain's DNS is Alibaba Cloud DNS (the domain was bought there). Needs OSS_* (as
mirror-oss.py) and SITE_DOMAIN, e.g. www.example.com. The RAM user needs, besides its upload
rights: oss:PutCname, oss:ListCname, oss:CreateCnameToken, oss:GetCnameToken, oss:PutBucketWebsite,
oss:GetBucketWebsite; yundun-cert:CreateSSLCertificate, DescribeSSLCertificatePrivateKey,
DescribeSSLCertificatePublicKeyDetail; and alidns record rights on the domain (acme.sh uses them too).
"""
import base64
import hashlib
import hmac
import json
import os
import sys
import time
import urllib.parse
import urllib.request
import uuid

import oss2

KEY = os.environ['OSS_ACCESS_KEY_ID']
SECRET = os.environ['OSS_ACCESS_KEY_SECRET']
DOMAIN = os.environ['SITE_DOMAIN'].strip().lower()
BUCKET_HOST = f"{os.environ['OSS_BUCKET']}.{os.environ['OSS_ENDPOINT'].split('//')[-1]}"


def bucket() -> oss2.Bucket:
    auth = oss2.AuthV4(KEY, SECRET)
    return oss2.Bucket(auth, os.environ['OSS_ENDPOINT'], os.environ['OSS_BUCKET'], region=os.environ['OSS_REGION'])


def dns(action: str, **params: str) -> dict:
    """Alibaba Cloud DNS (alidns 2015-01-09), RPC style with an HMAC-SHA1 signature."""
    q = {
        'Action': action, 'Format': 'JSON', 'Version': '2015-01-09', 'AccessKeyId': KEY,
        'SignatureMethod': 'HMAC-SHA1', 'SignatureVersion': '1.0', 'SignatureNonce': uuid.uuid4().hex,
        'Timestamp': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), **params,
    }
    enc = lambda s: urllib.parse.quote(str(s), safe='~')
    canon = '&'.join(f'{enc(k)}={enc(v)}' for k, v in sorted(q.items()))
    sig = base64.b64encode(hmac.new(f'{SECRET}&'.encode(), f'GET&%2F&{enc(canon)}'.encode(), hashlib.sha1).digest()).decode()
    url = f'https://alidns.aliyuncs.com/?{canon}&Signature={enc(sig)}'
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        sys.exit(f'alidns {action}: {e.code} {e.read().decode()[:400]}')


def zone_and_host(name: str) -> tuple[str, str]:
    """('example.com', 'www') for www.example.com, using the domains in this account."""
    domains = [d['DomainName'] for d in dns('DescribeDomains', PageSize='100')['Domains']['Domain']]
    for d in sorted(domains, key=len, reverse=True):
        if name == d or name.endswith('.' + d):
            return d, (name[: -len(d) - 1] or '@')
    sys.exit(f'{name} is not in this account\'s Alibaba Cloud DNS (domains: {", ".join(domains)})')


def ensure_record(zone: str, host: str, rtype: str, value: str) -> None:
    sub = zone if host == '@' else f'{host}.{zone}'
    recs = dns('DescribeSubDomainRecords', SubDomain=sub)['DomainRecords']['Record']
    same = [r for r in recs if r['Type'] == rtype]
    if any(r['Value'].rstrip('.') == value for r in same):
        print(f'DNS {rtype} {sub} → {value}: already there')
        return
    if same:
        dns('UpdateDomainRecord', RecordId=same[0]['RecordId'], RR=host, Type=rtype, Value=value)
    else:
        dns('AddDomainRecord', DomainName=zone, RR=host, Type=rtype, Value=value)
    print(f'DNS {rtype} {sub} → {value}: set')


def mapped(b: oss2.Bucket) -> bool:
    return any(c.domain == DOMAIN for c in b.list_bucket_cname().cname)


def setup() -> None:
    b = bucket()
    zone, host = zone_and_host(DOMAIN)
    if not mapped(b):
        try:
            b.put_bucket_cname(oss2.models.PutBucketCnameRequest(DOMAIN))
        except oss2.exceptions.OssError as e:
            # OSS wants proof of ownership: a TXT record _dnsauth.<host> with its token
            print(f'mapping needs the ownership check ({e.code})')
            token = b.create_bucket_cname_token(DOMAIN).token
            ensure_record(zone, '_dnsauth' if host == '@' else f'_dnsauth.{host}', 'TXT', token)
            for i in range(20):
                time.sleep(30)
                try:
                    b.put_bucket_cname(oss2.models.PutBucketCnameRequest(DOMAIN))
                    break
                except oss2.exceptions.OssError as e2:
                    print(f'  not yet ({e2.code}); retrying')
            else:
                sys.exit('OSS did not accept the ownership record in 10 minutes; run the workflow again later')
        print(f'{DOMAIN} mapped to the bucket')
    else:
        print(f'{DOMAIN} already mapped to the bucket')
    # the CNAME goes in after the mapping (OSS's own instructions)
    ensure_record(zone, host, 'CNAME', BUCKET_HOST)
    try:
        b.get_bucket_website()
        print('home page already set')
    except oss2.exceptions.NoSuchWebsite:
        b.put_bucket_website(oss2.models.BucketWebsite('index.html', 'index.html'))
        print('home page set to index.html')


def cert(chain_path: str, key_path: str) -> None:
    b = bucket()
    info = oss2.models.CertInfo(certificate=open(chain_path).read(), private_key=open(key_path).read(), force=True)
    b.put_bucket_cname(oss2.models.PutBucketCnameRequest(DOMAIN, info))
    print(f'certificate attached to {DOMAIN}')


if __name__ == '__main__':
    if sys.argv[1:2] == ['setup']:
        setup()
    elif sys.argv[1:2] == ['cert'] and len(sys.argv) == 4:
        cert(sys.argv[2], sys.argv[3])
    else:
        sys.exit(__doc__)
