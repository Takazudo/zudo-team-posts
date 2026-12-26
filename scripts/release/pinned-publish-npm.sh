#!/usr/bin/env bash
set -euo pipefail
root="$(mktemp -d "$RUNNER_TEMP/pinned-npm.XXXXXXXX")"
curl --fail --silent --show-error --max-time 60 --retry 5 --retry-all-errors -o "$root/npm.tgz" https://registry.npmjs.org/npm/-/npm-11.9.0.tgz
printf '%s  %s\n' 5a172e3228e59d44cb9f44d5e83977178323bba3cc506016cae8e40b92ad418f "$root/npm.tgz" | sha256sum --check --strict
tar -xzf "$root/npm.tgz" -C "$root"
test "$(node "$root/package/bin/npm-cli.js" --version)" = 11.9.0
echo "PINNED_NPM=$root/package/bin/npm-cli.js" >> "$GITHUB_ENV"
echo "$root/package/bin" >> "$GITHUB_PATH"
