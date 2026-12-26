#!/usr/bin/env python3
"""Validate the merged release manifest including dependency-added permissions."""
from pathlib import Path
import argparse
import xml.etree.ElementTree as ET

ANDROID = '{http://schemas.android.com/apk/res/android}'
PACKAGE = 'com.sheshield.app'
DENIED = {'SEND_SMS', 'READ_SMS', 'RECEIVE_SMS', 'WRITE_SMS', 'READ_CALL_LOG', 'WRITE_CALL_LOG',
          'CALL_PHONE', 'ACCESS_BACKGROUND_LOCATION', 'READ_CONTACTS', 'WRITE_CONTACTS',
          'QUERY_ALL_PACKAGES', 'MANAGE_EXTERNAL_STORAGE', 'REQUEST_INSTALL_PACKAGES',
          'RECORD_AUDIO', 'CAMERA', 'READ_PHONE_STATE'}
REQUIRED = {'INTERNET', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION',
            'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS'}


def check(root, *, sms_review=False):
    problems = []
    if root.get('package') != PACKAGE:
        problems.append('Unexpected application ID')
    sdk = root.find('uses-sdk')
    target = sdk.get(ANDROID + 'targetSdkVersion', '') if sdk is not None else ''
    if not target.isdigit() or int(target) < 36:
        problems.append('Missing or unsupported target SDK')
    permissions = {node.get(ANDROID + 'name', '').split('.')[-1]
                   for node in root if node.tag.startswith('uses-permission')}
    denied = DENIED
    if sms_review:
        denied = DENIED - {'SEND_SMS'}
        declarations = [node for node in root if node.tag.startswith('uses-permission')
                        and node.get(ANDROID+'name', '').split('.')[-1] == 'SEND_SMS']
        if (len(declarations) != 1 or declarations[0].tag != 'uses-permission'
                or declarations[0].get(ANDROID+'name') != 'android.permission.SEND_SMS'
                or ANDROID+'maxSdkVersion' in declarations[0].attrib):
            problems.append('Expected one SEND_SMS declaration for SMS review')
    problems.extend('Unexpected permission ' + name for name in sorted(permissions & denied))
    problems.extend('Missing permission ' + name for name in sorted(REQUIRED - permissions))
    app = root.find('application')
    if app is None:
        return problems + ['Missing application']
    receiver = '.util.SmsStatusReceiver'
    receivers = [e for e in app.findall('receiver') if e.get(ANDROID+'name') in {receiver, PACKAGE+receiver}]
    if sms_review:
        if (len(receivers) != 1 or receivers[0].get(ANDROID+'exported') != 'false'
                or receivers[0].find('intent-filter') is not None):
            problems.append('Expected one private SMS status receiver')
    elif receivers:
        problems.append('Unexpected SMS status receiver')
    for field in ('debuggable', 'testOnly', 'allowBackup', 'usesCleartextTraffic'):
        default = 'false' if field in ('debuggable', 'testOnly') else ''
        if app.get(ANDROID + field, default) != 'false':
            problems.append('Unsafe release flag ' + field)
    for tag, name in [('service', '.service.TripTrackingService'), ('receiver', '.service.BootReceiver')]:
        component = next((e for e in app.findall(tag) if e.get(ANDROID+'name') in {name, PACKAGE+name}), None)
        if component is None or component.get(ANDROID+'exported') != 'false':
            problems.append('Missing or exposed ' + name)
        if tag == 'service' and (component is None or component.get(ANDROID+'foregroundServiceType') != 'location'):
            problems.append('Unexpected service type')
    return problems


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sms-review', action='store_true', help='Validate the restricted smsReview variant')
    parser.add_argument('manifest', nargs='?', type=Path)
    args = parser.parse_args()
    variant = 'smsReview' if args.sms_review else 'release'
    directory = Path('android/app/build/intermediates/merged_manifests') / variant
    manifests = [args.manifest] if args.manifest else list(directory.rglob('AndroidManifest.xml'))
    if len(manifests) != 1 or not manifests[0].is_file():
        raise SystemExit('Release blocked. Supply exactly one merged release manifest.')
    issues = check(ET.parse(manifests[0]).getroot(), sms_review=args.sms_review)
    if issues:
        raise SystemExit('\n'.join(issues))
    print('Merged manifest release checks passed')
