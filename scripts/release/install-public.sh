#!/usr/bin/env bash
# Installs from the public registry, whose servers don't all learn of a new
# version at the same moment. check-public-install.mjs then checks the bytes.
set -euo pipefail
for pause in 15 45 120 0; do
  node "$PINNED_NPM" install --prefer-online --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org "$@" && exit
  sleep "$pause"
done
exit 1
