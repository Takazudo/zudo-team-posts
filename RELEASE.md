# Distribution is on hold

The first test pair is `@takazudo/zudo-team-posts@0.1.0` followed by `create-zudo-team-posts@0.1.0`. The initializer pins that runtime exactly. The MIT grant covers original code in these two packages, including the initializer template. It does not extend to the workspace, operator material, user contributions, branding or third-party assets. The package history identifies Takeshi Takatsudo as the author in 2026. Preserve the template notice in generated projects. Their private manifests make no license selection.

The runtime includes NOTICE.txt with Lucide ISC and Feather MIT attribution and the Inter SIL OFL 1.1 text. Keep the font under OFL and never sell it separately. The editor bundle retains its own notices including MIT and the BSD 3-Clause conditions for diff. Preserve these notices and disclaimers in redistributed copies and avoid implied endorsement. The pack check compares both MIT notices with the reviewed digest and verifies the packaged asset notices. Separately installed dependencies retain their own terms. Before public release confirm asset rights, contributor authority, dependency obligations and name and version eligibility. License selection alone gives no release authority.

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

The stable GitHub Actions PR checks for main are `foundation`, `initializer` and `pair`. The initializer runs on every such PR and retains its path filter on pushes. The preparation PR requires the exact head pair job, ordinary CI, workflow review and independent visual review. The pair job stages only listed files with normalized permissions, checks every unpacked file, runs npm dry runs against a GET-only loopback registry and installs both original archives outside the workspace. The registry redirects only unrelated dependency reads to npm. No deploy or registry staging is involved. The external app builds from its own dependencies. The harness supplies synthetic fixtures and compares it with the private host.

Review the synthetic artifact in pairs, reference and generated. Frame 0 is sign-in. Then light and dark each cover 360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281 and 1440 pixels in order. Each width has six states in order (home keyboard focus, account, connections, return focus, profile dialog, invitation dialog). Record SHA, route, theme, width, reviewer and differences. Confirm focus, contrast, text, clipping and overflow. This checks packaging parity with the same-revision host. Keep prototype acceptance and independent integrated QA separate.

## Manual rehearsal produces unapproved evidence only

This revision contains no promotion workflow, npm write command, deployment environment or OIDC permission. The only npm publication simulation uses dry-run against loopback. A green workflow, environment approval, admin override or repository variable cannot approve the pair.

The owner must protect main, disallow administrative bypass and independently confirm branch rules before dispatch. The protected flag alone cannot attest the full policy. Verify the visibility of artifacts in this public repository. No operator files or private data belong in the run.

After merge and successful push Foundation including docs, only repository owner Takazudo (GitHub user ID 128233) may dispatch **Rehearse candidate pair** on protected main with its exact full SHA. This restriction applies to evidence collection only. Both the original actor and triggering actor must match. Start a fresh dispatch instead of rerunning a job. The read-only workflow checks the repository, active workflow, dispatch, attempt, current protected main and Foundation attempt before building and before recording the artifact. A PR can only run the test path.

Keep the final summary JSON, run URL, exact artifact ZIP, manifest and archives. The summary binds both digests and the actual expiration. Requested retention is seven days. Recheck the two package inventories, byte counts, SHA-256 and SHA-512 integrity and the independent consumer results. Any changed SHA, rerun, missing proof, expiration or digest discrepancy requires fresh evidence.

## Independent review remains blocked until enrollment

No reviewer is enrolled. No workflow input, team membership, environment approval or administrator may replace the independent signature. A separate owner-approved policy PR must pin one non-admin reviewer's verified GitHub ID, login and Ed25519 public key in scripts/release/review.mjs. Verify the fingerprint independently, require separate custody of the private key outside GitHub and repeat rehearsal on that reviewed revision. Changes to the policy or key invalidate earlier evidence. Verification also requires readable main protection evidence showing admin enforcement, at least one required review, stale review dismissal and no bypass actors. [GitHub limits bypass lists to organization-owned repositories](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches). Only authenticated metadata matching the pinned repository and personal owner IDs and names permits an omitted bypass object. When present it must contain exactly three empty lists for users, teams and apps. A transfer, malformed evidence or unreadable permissions blocks verification. Do not infer these rules from a protected flag or grant the workflow elevated access.

An independent reviewer must verify the complete record and artifact against the successful run before signing. Use compact UTF-8 JSON with no final newline, in the exact property order generated by verifyReview. The signed object contains decision `accept-rehearsal`, reviewer (id then login) and record (the entire summary JSON). Verify the detached raw signature from a trusted checkout of the reviewed revision with read-only GitHub access.

```sh
node scripts/release/review.mjs record.json pair.zip extracted-pair review.sig
```

The verifier rechecks live identities, current main, workflow, attempt, checks, expiration and artifact bytes. A successful signature applies only to this rehearsal. Moya retains the independent review and V1 entry decision. No release credential or permission follows from this result.

## N3 activation needs a separate authorized change

1. Resolve distribution rights, license, name and version eligibility first. Repeat N2 and independent V1 on the final revision. Obtain specific owner authority for each public effect, including bootstrap, staging, creation of protected immutable tags and channel changes. Even a placeholder can be public.
2. Before adding a publisher, independently establish an enforceable non-bypassable policy for exact reviewers and check it at execution. Missing or unverifiable policy or approval must block activation. Bind signed approval to each distinct phase, package, version, channel, immutable tag, source, actor, triggering actor, event, workflow identity, run and attempt, pair artifact, expiration and digests. Never repurpose a rehearsal approval.
3. A future reviewed implementation must use GitHub-hosted Linux, SHA-pinned actions, a protected environment and [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) with provenance. Grant short-lived OIDC only to the separately authorized publisher. Never use static tokens or rebuild the tested bytes. Configure each identity separately and require fresh owner authority for any bootstrap.
4. Publish the runtime first only under that future authority. Independently authenticate signed provenance for the exact repository, workflow and source, verify ownership, registry bytes, channel and exports before authorizing the CLI. Repeat verification for the CLI and templates. A provenance metadata field cannot establish signer identity. V2 separately tests public installation.

## Interruptions and recovery

After any timeout inspect run logs, registry records, both tags, attestations and tarball hashes before retrying. Unknown state or an occupied name holds both phases. For an exact, independently verified runtime and absent CLI, authorize only the initializer against the original valid pair. If both match, verify and record instead of republishing. If evidence expired or bytes differ, stop for a reviewed corrective version plan and repeat N2 and V1. Never reuse a published version. Deprecation, tag repair and service rollback require separate authorization.

For data recovery stop writers, snapshot the database, media and user-owned config together, rehearse restoration in isolation and verify migration checksums and membership before returning service. Local rollback drops data. The consumer test uses disposable state and checks a restored synthetic row. An npm rollback cannot recover user data.
