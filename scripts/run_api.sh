#!/usr/bin/env bash
set -euo pipefail
project_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$project_root/api"
for node_bin in "$(command -v node || true)" "$project_root/.tools/runtime/node/bin/node" /opt/homebrew/opt/node@24/bin/node /usr/local/opt/node@24/bin/node; do
  if [[ -x "$node_bin" ]] && "$node_bin" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)'; then
    exec "$node_bin" --env-file-if-exists=.env src/server.js
  fi
done
echo "Waymate needs Node.js 24 or later for built-in SQLite." >&2
exit 1
