#!/usr/bin/env bash
# GitHub's Ubuntu image provides the SDK but may omit the tools from PATH.
set -euo pipefail
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
for tools in "$sdk/cmdline-tools/latest/bin" "$sdk"/cmdline-tools/*/bin; do
  if [[ -x "$tools/sdkmanager" && -x "$tools/avdmanager" ]]; then
    printf 'ANDROID_HOME=%s\nANDROID_SDK_ROOT=%s\n' "$sdk" "$sdk" >> "$GITHUB_ENV"
    printf '%s\n' "$tools" "$sdk/platform-tools" "$sdk/emulator" >> "$GITHUB_PATH"
    exit 0
  fi
done
echo 'The runner is missing Android SDK command-line tools.' >&2
exit 1
