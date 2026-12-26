#!/usr/bin/env bash
# Downloads and unpacks the rehearsal's artifact. The digest decides whether the
# bytes are right, so another try after a lost connection is safe.
set -euo pipefail
for pause in 5 15 45 0; do
  gh api --hostname github.com "repos/Takazudo/zudo-team-posts/actions/artifacts/$CANDIDATE_ARTIFACT/zip" > "$RUNNER_TEMP/pair.zip" && break
  sleep "$pause"
done
python3 -I scripts/release/unpack-publish-pair.py "$RUNNER_TEMP/pair.zip" "$CANDIDATE_SHA256" "$RUNNER_TEMP/pair"
