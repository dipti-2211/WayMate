#!/usr/bin/env python3
"""Offline file checks. Print paths and rule names only, never matched values."""
import argparse, os, re, struct, subprocess, zipfile
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[1]
os.chdir(ROOT)
rules={
    'Telegram bot token': rb'\b(?:bot)?[0-9]{7,13}:[a-zA-Z0-9_-]{30,50}\b',
    'Private key': rb'-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----',
    'Google API key': rb'AIza[\w-]{35}',
    'AWS access key': rb'\b(?:AKIA|ASIA)[A-Z0-9]{16}\b',
    'GitHub token': rb'(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{30,}',
    'Service token': rb'\b(?:sk-(?:proj-)?[\w-]{32,}|xox[bpaors]-[\w-]{20,}|pcsk_[\w-]{25,})',
    'Bearer token': rb'Bearer [\w.-]{32,}',
    'JWT': rb'eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{20,}',
    'Credential assignment':rb'''(?i)(?:auth_token|web_push_private_key|data_key|backup_key|api_key|enrollment_code|worker_token|client_secret|storePassword|keyPassword)["']?[ \t]*[:=][ \t]*["']?(?!process\.env\.|your_|example_)[a-z0-9_./+=-]{20,}''',
    'WayMate personal code':rb'\bwm[1r]_[a-zA-Z0-9_-]{32}(?![a-zA-Z0-9_-])',
    'Private journey link':rb'/share/[0-9a-f]{48}\b',
}
compiled={name:re.compile(rule) for name,rule in rules.items()}
findings=set()
def report(path,issue):
    findings.add((str(path),issue))
def scan(path,data):
    for name,pattern in compiled.items():
        if pattern.search(data):report(path,name)
def git(*args):
    return subprocess.check_output(['git',*args])
def current():
    files=git('ls-files','-co','--exclude-standard','-z').decode().split('\0')
    for name in files:
        path=Path(name)
        if not path.is_file() or path.is_symlink():continue
        if path.name in ['.env','local.properties','key.properties'] or path.suffix in ['.jks','.p12','.keystore','.pem','.sqlite']:
            report(name,'Private file in source tree')
        if path.stat().st_size<=25_000_000 and path.suffix not in ['.jpg','.png','.jar','.mp4','.webp']:scan(name,path.read_bytes())
    env=Path('api/.env')
    if env.exists() and env.stat().st_mode&0o077:report(env,'Local settings readable by others')
    ns='{http://schemas.android.com/apk/res/android}'
    manifest=Path('android/app/src/main/AndroidManifest.xml')
    tree=ET.parse(manifest)
    for entry in tree.findall('uses-permission'):
        if entry.get(ns+'name','').split('.')[-1] in ('SEND_SMS','READ_CALL_LOG','ACCESS_BACKGROUND_LOCATION','CALL_PHONE'):
            report(manifest,'Restricted permission in main manifest')
    for field in ('allowBackup','usesCleartextTraffic'):
        if tree.find('application').get(ns+field)!='false':report(manifest,field+' must be false')
    print('Checked working tree and Android source manifest.')
def history():
    lines=git('rev-list','--objects','--all').decode().splitlines()
    index={x.split(' ',1)[0]:x.split(' ',1)[1] for x in lines if ' ' in x}
    meta=subprocess.check_output(['git','cat-file','--batch-check'],input=('\n'.join(index)+'\n').encode())
    count=0
    for line in meta.decode().splitlines():
        oid,kind,size=line.split()
        if kind!='blob' or int(size)>25_000_000:continue
        blob=git('cat-file','blob',oid)
        if b'\x00' in blob[:8192]:continue
        count+=1; scan('history/'+index[oid],blob)
    print('Checked',count,'historical text blobs.')
def artifact(path):
    count=0
    with zipfile.ZipFile(path) as archive:
        for info in archive.infolist():
            name=info.filename
            if name.endswith(('.dex','.xml','.json','.js','.html','.properties','.so','.arsc','.pb')) or '/assets/' in '/'+name:
                data=archive.read(info)
                scan(name,data)
                if name.endswith('.so') and any(abi in name for abi in ('arm64-v8a/','x86_64/')):
                    count+=1
                    if data[:6]!=b'\x7fELF\x02\x01':report(name,'Unexpected native library format');continue
                    off=struct.unpack_from('<Q',data,32)[0]
                    width,num=struct.unpack_from('<HH',data,54)
                    for i in range(num):
                        kind,_,offset,address,_,_,_,align=struct.unpack_from('<IIQQQQQQ',data,off+i*width)
                        if kind==1 and (align<16384 or (address-offset)%16384):report(name,'ELF load alignment below 16 KB')
            if Path(name).name in ['.env','local.properties'] or name.endswith(('.pem','.jks','.keystore')):report(name,'Private file packaged')
    print('Checked packaged assets and',count,'64-bit native libraries.')
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--history',action='store_true')
    parser.add_argument('--artifact',type=Path)
    args=parser.parse_args()
    current()
    if args.history:history()
    if args.artifact:artifact(args.artifact)
    for path,issue in sorted(findings):print(path,'-',issue)
    print(len(findings),'flagged path/rule pairs. Pattern checks cannot certify an app.')
    raise SystemExit(bool(findings))
