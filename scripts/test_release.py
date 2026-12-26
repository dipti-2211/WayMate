"""Isolated JDK signer check using only a temporary test identity and fake bundle entries."""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import hashlib
import os
import secrets
import subprocess

root = Path(__file__).resolve().parents[1]
with TemporaryDirectory(prefix="waymate-signer-") as scratch:
    directory = Path(scratch)
    env = {"PATH": os.environ["PATH"], "HOME": scratch, "TEST_PASSWORD": secrets.token_hex(24)}
    if os.environ.get("JAVA_HOME"):
        env["JAVA_HOME"] = os.environ["JAVA_HOME"]

    def run(*args, check=True):
        return subprocess.run(args, cwd=directory, env=env, check=check, capture_output=True)

    run("javac", "-d", scratch, str(root / "scripts/VerifyUpload.java"))
    keystore = ("-keystore", "fixture.p12", "-storepass:env", "TEST_PASSWORD")
    run("keytool", "-genkeypair", *keystore, "-alias", "fixture", "-keyalg", "RSA",
        "-dname", "CN=WayMate local test", "-validity", "1", "-noprompt")
    cert = run("keytool", "-exportcert", *keystore, "-alias", "fixture").stdout
    pin = hashlib.sha256(cert).hexdigest()

    def verify(name, expected, fingerprint=pin):
        env["WAYMATE_UPLOAD_CERT_SHA256"] = fingerprint
        result = run("java", "-cp", scratch, "VerifyUpload", name, check=False)
        if result.returncode != expected:
            raise RuntimeError("Unexpected upload signing verification result")

    with ZipFile(directory / "unsigned.aab", "w") as bundle:
        bundle.writestr("BundleConfig.pb", b"fixture")
        bundle.writestr("base/manifest/AndroidManifest.xml", b"test")
    verify("unsigned.aab", 1)
    run("jarsigner", *keystore, "-signedjar", "signed.aab", "unsigned.aab", "fixture")
    verify("signed.aab", 0)
    verify("signed.aab", 1, "0" * 64)
    verify("signed.aab", 1, "")
    with ZipFile(directory / "signed.aab", "a") as bundle:
        bundle.writestr("base/assets/unexpected", b"new")
    verify("signed.aab", 1)
    print("5 isolated upload signer checks passed")

from copy import deepcopy
import xml.etree.ElementTree as ET
from release_manifest import check, ANDROID, PACKAGE
manifest = ET.parse(root/'android/app/src/main/AndroidManifest.xml').getroot()
manifest.set('package', PACKAGE)
ET.SubElement(manifest, 'uses-sdk', {ANDROID+'targetSdkVersion': '36'})
if check(manifest):
    raise RuntimeError('Source manifest fixture failed validation')
review = deepcopy(manifest)
overlay = ET.parse(root/'android/app/src/smsReview/AndroidManifest.xml').getroot()
review.extend(overlay.findall('uses-permission'))
review.find('application').extend(overlay.find('application'))
if check(review, sms_review=True) or not check(review) or not check(manifest, sms_review=True):
    raise RuntimeError('Release and SMS review manifests must be distinct')
for failure in ('exposed', 'missing', 'read', 'sdk', 'duplicate'):
    unsafe = deepcopy(review)
    app = unsafe.find('application')
    receiver = next(x for x in app.findall('receiver') if x.get(ANDROID+'name','').endswith('SmsStatusReceiver'))
    if failure == 'exposed':
        receiver.set(ANDROID+'exported', 'true')
    elif failure == 'missing':
        app.remove(receiver)
    elif failure == 'sdk':
        unsafe.find('uses-sdk').set(ANDROID+'targetSdkVersion','35')
    else:
        permission = 'READ_SMS' if failure == 'read' else 'SEND_SMS'
        ET.SubElement(unsafe, 'uses-permission', {ANDROID+'name':'android.permission.'+permission})
    if not check(unsafe, sms_review=True):
        raise RuntimeError('Invalid SMS review fixture accepted: ' + failure)
print('SMS review checks passed. Five unsafe manifests rejected')
ET.SubElement(manifest, 'uses-permission-sdk-23', {ANDROID+'name':'android.permission.SEND_SMS'})
tracking=next(x for x in manifest.findall('application/service') if x.get(ANDROID+'name','').endswith('.TripTrackingService'))
tracking.set(ANDROID+'exported', 'true')
manifest.find('application').set(ANDROID+'debuggable','true')
manifest.find('uses-sdk').set(ANDROID+'targetSdkVersion','35')
if len(check(manifest)) != 4:
    raise RuntimeError('Unexpected release manifest acceptance')
print('Source fixture passed. Four unsafe manifest changes rejected')
