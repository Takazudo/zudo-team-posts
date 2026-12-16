# Distribution is on hold

The first test pair is `@takazudo/zudo-team-posts@0.1.0` followed by `create-zudo-team-posts@0.1.0`. The initializer pins that runtime exactly. Both packages remain UNLICENSED. Owner review must resolve distribution rights, contributor permissions, Inter OFL and embedded editor notices, dependency licenses, package names and version availability before release. Update both licenses, READMEs, changelogs and manifests through review, then repeat the entire rehearsal. A 404 does not establish ownership.

## Rehearse without publication

Use a clean Linux x64 checkout with Node 26.15.0, pnpm 10.32.1, npm 11.9.0 and Chrome. Do not use npm credentials. Use a fresh directory for every candidate. Never overwrite a candidate to repair evidence.

```sh
pnpm install --frozen-lockfile
pnpm verify
pnpm --filter create-zudo-team-posts test
node --test tests/release.test.mjs
node scripts/release/pack.mjs
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/google-chrome node packages/create-zudo-team-posts/test/consumer.js --candidate --browser
```

The preparation PR requires the exact head pair job, ordinary CI, workflow review and independent visual review. The pair job stages only listed files with normalized permissions, checks every unpacked file, runs npm dry runs against a GET-only loopback registry and installs both original archives outside the workspace. The registry redirects only unrelated dependency reads to npm. No deploy or registry staging is involved. The external app builds from its own dependencies. The harness supplies synthetic fixtures and compares it with the private host.

Review the synthetic artifact in pairs, reference and generated. Frame 0 is sign-in. Then light and dark each cover 360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281 and 1440 pixels in order. Each width has six states in order (home keyboard focus, account, connections, return focus, profile dialog, invitation dialog). Record SHA, route, theme, width, reviewer and differences. Confirm focus, contrast, text, clipping and overflow. This checks packaging parity with the same-revision host. Keep prototype acceptance and independent integrated QA separate.

## Only reviewed main can produce a receipt

The owner must protect main, preconfigure the **npm-rehearsal** environment with required reviewers, prevent self-review and allow only protected branches. Missing or unreadable policy stops the run. Review artifact visibility on this public repository before dispatch. Artifacts contain only the allowlisted product packages, manifest or synthetic screenshots. Do not put operator files or private captures there.

After merge and successful push Foundation including docs, dispatch **Rehearse candidate pair** on main with its full SHA. Review the exact run and attempt before approving the receipt job. Retain the run URL, attempt, Foundation ID and attempt, immutable pair artifact ID, archive digest, actual expiration, manifest digest and per-package inventories, bytes, SHA-256 and SHA-512 integrity. The workflow requests seven days of storage. Only a successful manual run with an approved receipt qualifies for V1. Repeat on final main. A changed SHA, rerun, expired artifact, digest discrepancy or failed check invalidates the proof. Never promote a PR build.

## N3 requires separate authority for each phase

1. Complete independent V1 and obtain specific owner approval for the public names, scope, licenses, provenance, versions, source, tags, digests and release channel. This first-pair workflow accepts stable versions on latest only. Future versions, occupied names or prereleases require a reviewed change. Keep prereleases on a separate channel.
2. Check current [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) support and configure both packages separately for GitHub owner Takazudo, repository zudo-team-posts, workflow promote.yml and protected environment **npm-publish** with the same approval rules. Use GitHub-hosted Linux and OIDC only. Never supply a token. If setup requires initial publication or [staging](https://docs.npmjs.com/staged-publishing/), stop for separate bootstrap authority. Even a placeholder can be public. Record the owner, 2FA decision, deadlines and provenance outcome. A pre-existing placeholder blocks this first-pair workflow.
3. Under explicit release authority only, protect the distinct lightweight tags runtime-v0.1.0 and initializer-v0.1.0 at the exact main commit. Independently verify both tags and source. Set the environment approval variable APPROVED_PAIR to the colon-joined phase, SHA, rehearsal run ID, attempt, artifact ID, archive SHA-256 and manifest SHA-256, with lowercase hex and no digest prefixes. Dispatch **Promote an approved package** on main using those same fields. No rebuild. The runtime phase requires both names absent.
4. Before authorizing the initializer, independently verify runtime bytes, ownership, latest, exported interface and signed provenance for this repository, commit and workflow. The automated registry check verifies integrity, downloaded bytes and presence of provenance metadata. It does not authenticate the signer. Record that independent check before changing the approval variable to the initializer phase. Repeat verification for the CLI, including executable and templates. Clear the approval afterward. V2 must separately exercise public installs.

## Interruptions and recovery

After any timeout inspect run logs, registry records, both tags, attestations and tarball hashes before retrying. Unknown state or an occupied name holds both phases. For an exact, independently verified runtime and absent CLI, authorize only the initializer against the original valid pair. If both match, verify and record instead of republishing. If evidence expired or bytes differ, stop for a reviewed corrective version plan and repeat N2 and V1. Never reuse a published version. Deprecation, tag repair and service rollback require separate authorization.

For data recovery stop writers, snapshot the database, media and user-owned config together, rehearse restoration in isolation and verify migration checksums and membership before returning service. Local rollback drops data. The consumer test uses disposable state and checks a restored synthetic row. An npm rollback cannot recover user data.
