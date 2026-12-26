#!/usr/bin/env bash
# Disposable smoke test. No host ports, production credentials, DNS or outbound runtime network.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
command -v docker >/dev/null || { echo 'Docker required for isolated deployment verification' >&2; exit 1; }
project="wmtest$(openssl rand -hex 8)"
work=$(mktemp -d)
cleanup() {
  if [[ -f "$work/compose.yaml" ]]; then
    docker compose -p "$project" -f "$work/compose.yaml" down --volumes >/dev/null 2>&1 || true
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
export RELEASE_TAG="$project" DOMAIN='walk.test.example.org' EDGE_IP='172.27.251.3' EDGE_SUBNET='172.27.251.0/24' BACKUP_RETENTION_DAYS=30
image="waymate-api:$project"
docker build -f api/Dockerfile -t "$image" .
mkdir "$work/secrets" "$work/deploy"
python3 - "$work" <<'PY'
from pathlib import Path
import sys,secrets,base64
work=Path(sys.argv[1])
def key():
    return base64.b64encode(secrets.token_bytes(32)).decode()
api=Path('deploy/api.env.example').read_text()
api=api.replace('PUBLIC_SIGNUP_ENABLED=false','PUBLIC_SIGNUP_ENABLED=true').replace('HSTS_ENABLED=false','HSTS_ENABLED=true')
api=api.replace('DATA_KEY=\n','DATA_KEY='+key()+'\n').replace('ORS_API_KEY=\n','ORS_API_KEY='+key()+'\n')
api=api.replace('PRIVACY_CONTACT_EMAIL=','PRIVACY_CONTACT_EMAIL=privacy@example.org')
(work/'secrets/api.env').write_text(api)
(work/'secrets/backup.env').write_text('BACKUP_KEY='+key()+'\n')
caddy=Path('deploy/Caddyfile').read_text().replace('tls {','tls {\n  issuer internal')
(work/'deploy/Caddyfile').write_text(caddy)
config=Path('compose.production.yaml').read_text().replace('    ports: ["80:80","443:443"]','        aliases: ["${DOMAIN}"]')
config=config.replace('    ipam:', '    internal: true\n    ipam:').replace('./backups:/backups','test-backups:/backups')
if 'ports:' in config or 'internal: true' not in config:
    raise SystemExit('Refusing unexpected network topology')
(work/'compose.yaml').write_text(config+'  test-backups:\n')
PY
cd "$work"
stack() { docker compose -p "$project" -f "$work/compose.yaml" "$@"; }
stack config --quiet
stack up -d --no-build --pull missing
for i in {1..60}; do
  if stack exec -T gateway test -f /data/caddy/pki/authorities/local/root.crt &&
     stack exec -T backups node -e "process.exit(require('fs').readdirSync('/backups').some(n=>n.endsWith('.enc'))?0:1)"; then break; fi
  sleep 2
done
stack exec -T gateway cat /data/caddy/pki/authorities/local/root.crt > root.crt
chmod 644 root.crt
docker run --rm -i --network "${project}_edge" -e NODE_EXTRA_CA_CERTS=/root.crt -e DOMAIN -v "$work/root.crt:/root.crt:ro" "$image" node --input-type=module <<'JS'
import assert from 'node:assert/strict';
for(const path of ['/health','/ready','/privacy','/delete-account']){
 const r=await fetch('https://'+process.env.DOMAIN+path,{redirect:'error',signal:AbortSignal.timeout(10000)});
 assert.equal(r.status,200);
 assert.equal(r.headers.get('cache-control'),'no-store');
 assert.ok(r.headers.get('strict-transport-security'));
 if(path==='/ready'){
  const status=await r.json();
  assert(status.public_signup&&status.routing&&status.sos_channel==='device'&&!status.live_alerts&&!status.cloud_sms);
 }else if(path==='/privacy'){
  const text=await r.text();
  for(const days of [7,14,30,365])assert(text.includes(days+' days'));
 }else if(path==='/delete-account')assert((await r.text()).includes('method="post"'));
}
JS
stack exec -T backups node --input-type=module <<'JS'
import {readdirSync} from 'node:fs';
import {restore} from './src/backup.js';
const file=readdirSync('/backups').find(x=>x.endsWith('.enc'));
if(!file)throw Error('Missing test backup');
await restore('/backups/'+file,'/tmp/restored.sqlite',process.env.BACKUP_KEY);
JS
echo 'Isolated TLS, service readiness, privacy pages and restoration passed.'
