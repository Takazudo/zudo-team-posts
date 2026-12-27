# Releasing zudo-team-posts

The pair is `@takazudo/zudo-team-posts` followed by `create-zudo-team-posts`, always at the same version. 0.2.0 is the first published version; the 0.1.0 candidate was never published. The initializer pins that runtime exactly. The MIT grant covers original code in these two packages, including the initializer template. It does not extend to the workspace, operator material, user contributions, branding or third-party assets. The package history identifies Takeshi Takatsudo as the author in 2026. Preserve the template notice in generated projects. Their private manifests make no license selection.

The runtime includes NOTICE.txt with Lucide ISC and Feather MIT attribution and the Inter SIL OFL 1.1 text. The theme fonts in team-fonts/ come unchanged from zudo-doc, with their notices in OFL.txt there. Keep the font under OFL and never sell it separately. The editor bundle retains its own notices including MIT and the BSD 3-Clause conditions for diff. Preserve these notices and disclaimers in redistributed copies and avoid implied endorsement. The pack check compares both MIT notices with the reviewed digest and verifies the packaged asset notices. Separately installed dependencies retain their own terms. Before public release confirm asset rights, contributor authority, dependency obligations and name and version eligibility. License selection alone gives no release authority.

## Release in three steps

Use `l-release` (`.agents/skills/l-release/SKILL.md`, legacy alias `l-make-release`). Only Takazudo can request one specific release. The steps can also be done by hand.

Releases run in CI only. No repository variable, receipt, issue comment, deployment approval or operator step is part of a release.

1. **Bump.** In one PR, run `node scripts/release/bump.mjs [patch|minor|major|<version>]`. It sets the same plain `MAJOR.MINOR.PATCH` version in both `packages/*/package.json` files, the template pin (`packages/create-zudo-team-posts/template/v1/package.json.in`) and both READMEs, and starts both changelog entries. Write the notes, then merge normally after CI passes.
2. **Rehearse.** After the push run of **Verify foundation** passes on that main commit, the owner (Takazudo, GitHub user ID 128233) dispatches **Rehearse candidate pair** on main with the exact full SHA. It builds, tests and packs the pair, runs the consumer checks and uploads `pair-<run>-1`. It has no npm write, environment or OIDC permission.
3. **Publish.** After the rehearsal succeeds, the owner dispatches **Publish Team Posts candidate pair** on main. Dispatch from the same commit that was rehearsed; if main has moved, rehearse the new commit first.

"The owner dispatches" includes an agent that uses the owner's GitHub access because the owner asked for that release. The workflows see the owner's account in both cases and can't tell them apart, so the owner's request is what authorizes the agent. An agent never releases on its own initiative or because another agent asked.

An independent review of the rehearsal artifact before step 3 is welcome but is not a gate.

## What the publish workflow checks

Everything is derived from the dispatch itself:

- the run: this repository, `publish-team-posts.yml` on protected `main`, `workflow_dispatch`, attempt 1, dispatched by the owner;
- the commit: the dispatched SHA is protected main, or main has only moved forward from it during the run;
- the rehearsal: the newest successful attempt-1 owner dispatch of `rehearse.yml` for that exact SHA, its push Foundation run, and its unexpired `pair-<run>-1` artifact. Later jobs reuse the rehearsal chosen by the first job;
- the bytes: the downloaded ZIP matches the artifact's SHA-256 digest, holds exactly the manifest and the two tarballs, and every tarball matches its manifest entry. Nothing is rebuilt in the write path;
- the version: both `package.json` files carry the same version, it is absent from npm, and npm `latest` is an older release (or the original reservation);
- the controls: an active tag ruleset protects this version's attempt markers from update and deletion with no bypass, and `npm-release` allows only `main` with no extra protection rules.

Each package gets one create-only annotated tag, `team-posts-attempt/<version>/<runtime|initializer>`. Its message binds the run, commit, rehearsal, archive digest and the npm predecessor recorded at claim time. Only the two publish jobs get `id-token: write`, and they publish with npm trusted publishing, `--provenance` and `--tag latest`. Each verify job reads back the public bytes, checks the signed provenance against this run and commit, and installs from the public registry. The initializer is claimed only after the runtime is verified.

## One-time setup (in place)

| Setting | Value |
| --- | --- |
| npm trusted publisher, both packages | owner `Takazudo`, repository `zudo-team-posts`, workflow `publish-team-posts.yml`, environment `npm-release` |
| GitHub environment `npm-release` | deployment branch policy `main` only, admin bypass off, no reviewers, no secrets or variables |
| Tag ruleset | active, include `refs/tags/team-posts-attempt/**/*` (GitHub needs `/**/*` to match `<version>/<phase>` tags), rules update and deletion, no exclusions, no bypass, creation not restricted |
| Main protection | PR required, checks `foundation`, `initializer`, `pair`, no force push or deletion |

The workflow also accepts a tag ruleset that lists this version's two marker names exactly. No npm token or repository secret is used.

## Interruptions

Never rerun a publish job or delete a marker. A marker means that phase was attempted once. After a failure, inspect the run logs, both markers and the registry read-only:

- If a verify job failed only because the registry was slow, the package may still be correct. Check its bytes and provenance by hand and record the result.
- If uncertain, re-query and stop until resolved. If only the runtime was published and the run ended, do not resume writes. A new paired patch through the three steps above requires a fresh owner request. A published version is never reused or republished.

Deprecation, tag repair and service rollback need a separate decision.

For data recovery stop writers, snapshot the database, media and user-owned config together, rehearse restoration in isolation and verify migration checksums and membership before returning service. Local rollback drops data. The consumer test uses disposable state and checks a restored synthetic row. An npm rollback cannot recover user data.

## Local rehearsal

Use a clean Linux x64 checkout with mise (`mise.toml`: Node 26.15.0, pnpm 12.29.0, npm 11.9.0) and Chrome. Do not use npm credentials.

```sh
pnpm install --frozen-lockfile
pnpm verify
pnpm --filter create-zudo-team-posts test
node --test tests/release.test.mjs tests/oidc-pair.test.mjs
node scripts/release/pack.mjs
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/google-chrome node packages/create-zudo-team-posts/test/consumer.js --candidate --browser
```

The PR checks for main and develop are `foundation`, `initializer` and `pair`. The pair job stages only listed files with normalized permissions, checks every unpacked file, runs npm dry runs against a GET-only loopback registry and installs both archives outside the workspace. A locally packed pair has no run identity and can never be published.

## Branches and cutover

Merge the migration into main after all three PR checks pass. Verify push CI and public site deployment on its exact merge commit. The coordinator creates develop there, protects both branches (PR and the three checks, no force push or deletion), verifies a develop PR runs all three without deployments and switches the default to develop. Retain stronger existing protections. Ensure the two dispatch workflows remain present on the default branch and explicitly select protected main for each dispatch.

Feature and sync PRs target develop. A release PR merges frozen develop history into a temporary branch based on main. Main pushes deploy public sites independently of npm. Check the live job and smoke changed paths. Neither merge nor publication promotes the demo.
