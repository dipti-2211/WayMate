#!/usr/bin/env bash
# No publishing, provider dispatch, printing secrets, or signing-key creation.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 scripts/release_audit.py
(
  cd api
  npm ci --ignore-scripts --no-audit
  npm audit --omit=dev --audit-level=high
  env -i PATH="$PATH" HOME="$HOME" node --test --test-isolation=none test/*.test.js
)
(
  cd android
  ./gradlew --no-daemon --no-configuration-cache :app:testDebugUnitTest :app:lintRelease :app:bundleRelease
)
python3 scripts/release_manifest.py
bundle=android/app/build/outputs/bundle/release/app-release.aab
python3 scripts/release_audit.py --artifact "$bundle"
java scripts/VerifyUpload.java "$bundle"
echo "Local checks complete. Play review, carrier acceptance, device tests and production checks are separate."
