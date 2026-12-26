"""Create the server archive from an explicit list, without local state or credentials."""
from pathlib import Path
import hashlib
import sys
import zipfile
from release_audit import ROOT, scan, findings

FILES = """
.dockerignore compose.production.yaml
api/Dockerfile api/package.json api/package-lock.json api/src/*.js api/src/share.html api/test/*.js
android/app/src/main/assets/rehearsal_plan.json
demo/kolkata_scenario.json demo/kolkata_landmarks.json demo/kolkata_sections.csv
demo/kolkata_oct_nov_2026.csv demo/demo_crime_fixtures.json
deploy/Caddyfile deploy/INSTALL.md deploy/api.env.example deploy/compose.env.example deploy/backup.env.example
evidence/kolkata/environment/walking.v1.json evidence/kolkata/reports.v4.json
evidence/saltlake/environment/walking.v1.json evidence/saltlake/reports.v4.json
evidence/saltlake/conditions.preview.json
n8n/risk_engine.js n8n/workflows/04_cloud_delivery_v2.json
scripts/check_staging.sh scripts/configure_host.mjs scripts/prepare_host.mjs scripts/start_private_host.sh
scripts/prepare_n8n_cloud.mjs scripts/verify_plivo.mjs scripts/evaluate_evidence.mjs
scripts/publish_evidence.mjs scripts/publish_walking_data.mjs
""".split()

RENDER_FILES = [name for name in FILES if not name.startswith(('scripts/', 'deploy/','compose.'))]
RENDER_FILES += [name for name in FILES if name.startswith('scripts/') and name.endswith('.mjs')]
RENDER_FILES += ['deploy/*.env.example','deploy/SUPABASE.md','render.yaml',
                 'supabase/migrations/*.sql','supabase/verify_waymate.sql','api/integration/*.js']

def pack(dest, render=False):
    data = {}
    for pattern in (RENDER_FILES if render else FILES):
        paths = list(ROOT.glob(pattern))
        if not paths:
            raise ValueError('Missing ' + pattern)
        for path in paths:
            if path.resolve() != path or not path.is_file():
                raise ValueError('Unexpected path ' + pattern)
            name = path.relative_to(ROOT).as_posix()
            data[name] = path.read_bytes()
            scan(name, data[name])
    if findings:
        raise ValueError('Sensitive file patterns found. Package blocked.')
    data['SHA256SUMS'] = ''.join(
        hashlib.sha256(data[p]).hexdigest()+'  '+p+'\n' for p in sorted(data)
    ).encode()
    with zipfile.ZipFile(dest, 'x') as output:
        for name, contents in sorted(data.items()):
            info = zipfile.ZipInfo(('WayMate-Render/' if render else 'WayMate-Server/')+name)
            info.external_attr = (0o100755 if name.endswith('.sh') else 0o100644) << 16
            output.writestr(info, contents, compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(dest) as z:
        if z.testzip() is not None:
            raise ValueError('Archive failed integrity check')
    print(len(data), 'server files packaged and verified')

if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('output', type=Path)
    parser.add_argument('--render', action='store_true')
    args = parser.parse_args()
    pack(args.output, args.render)
