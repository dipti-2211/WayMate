"""Build a private Play testing bundle without changing the phone's API settings."""
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from http.client import HTTPSConnection
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SDK = Path(os.environ.get('ANDROID_HOME') or Path.home()/'Library/Android/sdk')
UPLOAD = ROOT.parent/'.waymate-private/upload'
OUTPUT = ROOT.parent/'WayMate Deployment'

def require(ok, reason):
    if not ok:
        raise ValueError(reason)

def origin(value):
    value = value.strip().lower()
    u = urlsplit(value if '://' in value else 'https://' + value)
    hostname = u.hostname or ''
    require(u.scheme == 'https' and u.netloc == hostname and u.path in ('', '/') and not u.query and not u.fragment
            and re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}', hostname)
            and not re.search(r'(^|\.)(trycloudflare\.com|local|test|invalid|example\.(com|org|net))$', hostname),
            'Use the permanent public HTTPS hostname, without a path.')
    return 'https://' + hostname

def check_status(status):
    require(status.get('status') == 'ok' and status.get('routing') is True and status.get('sos_channel') == 'device'
            and all(status.get(k) is False for k in ('public_signup','cloud_sms','live_alerts')),
            'The server must be ready for private tests with routing enabled and cloud delivery off.')

def check_server(url):
    for path in ('/ready','/privacy','/delete-account'):
        con = HTTPSConnection(urlsplit(url).hostname,timeout=12)
        try:
            con.request('GET',path)
            res = con.getresponse()
            require(res.status==200,'HTTPS check failed at '+path)
            if path=='/ready':
                check_status(json.loads(res.read(65536)))
        finally:
            con.close()

def run(*args,cwd=ROOT,env=None,capture=False):
    return subprocess.run(args,cwd=cwd,env=env,check=True,stdout=subprocess.PIPE if capture else None).stdout

def signer(folder):
    files = [folder/f for f in ('upload.p12','password','certificate.sha256')]
    require(all(p.is_file() and not p.is_symlink() and not p.stat().st_mode & 0o077 for p in files),
            'Upload files are missing or readable by others. Restore the existing private upload folder.')
    store, password, pin = files
    env = {k:os.environ[k] for k in ('HOME','PATH','JAVA_HOME','TMPDIR','LANG') if k in os.environ}
    env['WM_KEY_PASSWORD'] = password.read_text().strip()
    opts = ['-storetype','PKCS12','-keystore',str(store),'-storepass:env','WM_KEY_PASSWORD']
    cert = run('keytool','-exportcert',*opts,'-alias','waymate-upload',env=env,capture=True)
    expected = pin.read_text().strip()
    require(expected == hashlib.sha256(cert).hexdigest(), 'Upload certificate mismatch.')
    return opts,env,expected

def stage(folder,url):
    target = folder/'android'
    target.mkdir()
    for name in ('gradle/wrapper/gradle-wrapper.jar','gradle/wrapper/gradle-wrapper.properties','gradle.properties',
                 'build.gradle','settings.gradle','gradlew','app/build.gradle','app/proguard-rules.pro'):
        dest = target/name
        dest.parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(ROOT/'android'/name,dest)
    for name in ('app/src','app/schemas'):
        shutil.copytree(ROOT/'android'/name,target/name,ignore=shutil.ignore_patterns('.DS_Store','*.keystore','*.p12','*.jks','.env'))
    (folder/'api').mkdir()
    (folder/'api/.env').write_text('PUBLIC_BASE_URL='+url+'\n')
    return target

def prepare(env):
    manager = SDK/'cmdline-tools/latest/bin/sdkmanager'
    if not (SDK/'platforms/android-36/android.jar').is_file():
        require(manager.is_file(), 'Android SDK command-line tools are required.')
        run(manager, '--sdk_root='+str(SDK), 'platforms;android-36', env=env)
    require((SDK/'platforms/android-36/android.jar').is_file(),'Android SDK 36 was not installed.')
    run('./gradlew','--version',cwd=ROOT/'android',env=env)

def build(url,variant,env):
    check_server(url)
    run(sys.executable,'-B','scripts/release_audit.py')
    run(sys.executable,'-B','scripts/test_release.py')
    label = variant[0].upper()+variant[1:]
    with TemporaryDirectory(prefix='waymate-build-') as scratch:
        temp = Path(scratch)
        project = stage(temp,url)
        run('./gradlew','--no-daemon','--no-configuration-cache',':app:testDebugUnitTest',
            ':app:testSmsReviewUnitTest',':app:lint'+label,':app:bundle'+label,cwd=project,env=env)
        merged = list((project/'app/build/intermediates/merged_manifests'/variant).rglob('AndroidManifest.xml'))
        require(len(merged)==1,'Expected exactly one merged manifest.')
        flags = ['--sms-review'] if variant=='smsReview' else []
        run(sys.executable,'-B','scripts/release_manifest.py',*flags,merged[0])
        bundle = project/'app/build/outputs/bundle'/variant/('app-'+variant+'.aab')
        with zipfile.ZipFile(bundle) as archive:
            require(archive.testzip() is None and 'BundleConfig.pb' in archive.namelist()
                    and 'base/manifest/AndroidManifest.xml' in archive.namelist(), 'Invalid app bundle.')
            require(any(url.encode() in archive.read(p) for p in archive.namelist() if p.endswith('.dex')),
                    'The expected service hostname is missing from the bundle.')
        run(sys.executable,'-B','scripts/release_audit.py','--artifact',bundle)
        opts,secret,pin = signer(UPLOAD)
        signed = temp/'signed.aab'
        run('jarsigner',*opts,'-signedjar',signed,bundle,'waymate-upload',env=secret)
        run('java','scripts/VerifyUpload.java',signed,env={**env,'WAYMATE_UPLOAD_CERT_SHA256':pin})
        OUTPUT.mkdir(exist_ok=True)
        digest = hashlib.sha256(signed.read_bytes()).hexdigest()
        dest = OUTPUT/('WayMate-'+variant+'-'+digest[:12]+'.aab')
        with dest.open('xb') as f, signed.open('rb') as source:
            shutil.copyfileobj(source,f)
        print('Verified signed bundle saved to',dest)
        print('Private testing only. No Play upload was performed.')

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--variant', choices=['smsReview','release'], default='smsReview')
    parser.add_argument('--host')
    parser.add_argument('--prepare-only',action='store_true')
    parser.add_argument('--check-key',action='store_true')
    args=parser.parse_args()
    os.umask(0o077)
    signer(UPLOAD)
    print('Upload certificate verified.',flush=True)
    if args.check_key:
        return
    env={k:v for k,v in os.environ.items() if not k.startswith('WAYMATE_UPLOAD_')}
    env['ANDROID_HOME']=str(SDK)
    prepare(env)
    if not args.prepare_only:
        build(origin(args.host or input('Private WayMate server hostname > ')),args.variant,env)

if __name__=='__main__':
    try:
        main()
    except (OSError,ValueError,subprocess.CalledProcessError,EOFError,zipfile.BadZipFile) as error:
        sys.exit('Build stopped. '+str(error))
