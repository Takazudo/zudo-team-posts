---
name: l-release-recover
description: Recover an interrupted release by PR, run or version under original authority.
disable-model-invocation: true
---

Read RELEASE.md and l-release. Resolve the input against remote PR commits, current refs, reviews, checks, rehearsal and publish runs, artifact digests, attempt markers and both npm records. Reconstruct the ledger including target, frozen SHAs, version, permissions, confirmation, site and sync. Stop on ambiguity, missing access or provenance mismatch. Re-query unknown registry state once then park. Resume only missing steps within original authority. Retry transient PR checks once only at unchanged head and base. Never rerun attempt-one dispatch jobs. Source corrections require fresh tests and review on the candidate, or a corrective PR after merge.

An active workflow alone may advance to initializer after runtime verification. Resume observation or readback of the missing phase only. A terminal partial publication follows Interruptions in RELEASE.md. Never send either package again, move markers or silently change versions. Retry a failed sync alone. Record evidence and remaining holds per target.
