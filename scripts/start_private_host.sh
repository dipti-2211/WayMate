#!/usr/bin/env bash
# First install on a fresh Linux Docker host. No existing service is replaced.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
die() { printf '%s\n' "$*" >&2; exit 1; }
[[ -f SHA256SUMS ]] || die "Run the packaged installer inside the extracted server folder."
sha256sum --quiet -c SHA256SUMS
[[ ! -e secrets && ! -L secrets && ! -e backups && ! -L backups && ! -e .env ]] || die "Existing installation or settings found. Nothing was replaced."
command -v docker >/dev/null || die "Docker Engine with Compose v2 is required."
docker compose version >/dev/null
docker info >/dev/null
[[ -z "$(docker ps -aq --filter label=com.docker.compose.project=waymate)" ]] || die "WayMate containers already exist."
[[ -z "$(docker volume ls -q --filter name='^waymate_')" ]] || die "WayMate volumes already exist."
# A private test network checks the API, TLS, privacy pages and backup restoration.
bash scripts/check_staging.sh
tag="wm-$(sha256sum SHA256SUMS | cut -c1-16)"
image="waymate-api:$tag"
docker build -f api/Dockerfile -t "$image" .
# Run the actual locked dependencies against synthetic data before collecting secrets.
docker run --rm --network none --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges \
  --tmpfs /tmp:mode=1777 -v "$PWD:/input:ro" "$image" sh -ec '
    mkdir /tmp/check
    cd /tmp/check
    cp -R /input/api /input/evidence /input/n8n /input/demo /input/android /input/deploy /input/scripts .
    ln -s /app/node_modules api/node_modules
    cd api
    # Never use the runtime database volume for tests.
    DATABASE_PATH=:memory: node --test --test-isolation=none test/*.test.js'
if [[ "${1:-}" == "--test-only" ]]; then echo "Isolated server checks passed."; exit 0; fi
[[ $# == 0 ]] || die "Unknown argument."
read -r -p "Public DNS hostname pointing to this server (no https://) > " domain
read -r -p "Public privacy contact email > " contact
read -r -s -p "OpenRouteService key (hidden) > " routing
printf '\n'
# Stream host input on stdin. The API key stays out of shell history, images and command arguments.
printf '%s\n' "$domain" "$contact" "$routing" "$tag" | docker run --rm -i \
  --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges \
  -v "$PWD:/install" -w /install "$image" node scripts/configure_host.mjs
unset routing
mkdir -m 700 backups
# Only the empty, newly created backup directory is mounted in this helper.
docker run --rm --network none --user 0:0 --cap-drop ALL --cap-add CHOWN \
  -v "$PWD/backups:/backups" "$image" chown node:node /backups
stack() { env -u DOMAIN -u EDGE_IP -u EDGE_SUBNET -u RELEASE_TAG -u BACKUP_RETENTION_DAYS \
  docker compose -p waymate --env-file secrets/compose.env -f compose.production.yaml "$@"; }
stack config --quiet
stack up -d --no-build --pull missing
echo "Waiting for HTTPS and the first encrypted backup."
for i in {1..60}; do
  if docker run --rm --cap-drop ALL "$image" node -e '
     const base="https://"+process.argv[1];
     (async()=>{
       for(const path of ["/ready","/health","/privacy","/delete-account"]){
         const r=await fetch(base+path,{redirect:"error",signal:AbortSignal.timeout(5000)});
         if(!r.ok)throw Error();
         if(path==="/ready"){
           const s=await r.json();
           if(s.status!=="ok"||s.sos_channel!=="device"||s.live_alerts||s.cloud_sms||s.public_signup||!s.routing)throw Error();
         }
       }
     })().catch(()=>process.exit(1))' "$domain" &&
     stack exec -T backups node -e 'process.exit(require("fs").readdirSync("/backups").some(x=>x.endsWith(".enc"))?0:1)'; then
    echo "Private WayMate API verified at https://$domain. Save an encrypted off-host copy of secrets and backups."
    echo "Registration uses ENROLLMENT_CODE in secrets/api.env. Keep that value private."
    exit 0
  fi
  sleep 3
done
die "HTTPS or backups could not be verified. Keep secrets intact and inspect DNS, firewall, and Compose status. Do not reinstall."
