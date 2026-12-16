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

## Solo ownership and independent evidence

Takazudo is the sole GitHub owner. Moya reviews separately from the implementation and Cloud verification work. This replaces the additional collaborator and enrolled signing key requirement. Never submit a self-approval, represent a shared GitHub login as another reviewer or bypass a rule.

### Main protection

Before dispatch, verify the three PR jobs on an ordinary PR. For this personal repository use classic main protection requiring a PR with zero required GitHub approving reviews, admin enforcement, dismissal of stale reviews, strict up-to-date checks (foundation, initializer and pair from GitHub Actions app 15368), no bypass, no force pushes and no deletion. Avoid requiring another last-push or code-owner approval on a new solo policy. Keep any existing stronger requirements and satisfy them normally. Never reduce an existing approval count. A missing PR rule fails even with all checks enabled. A new commit requires new independent review and CI. Keep Moya’s review and the owner decision separately in the private ledger before a normal PR merge.

Only authenticated metadata matching the pinned personal repository and owner permits [omitted bypass lists](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches). When present require exactly three empty lists for users, teams and apps. Check the full policy using an authorized read-only session before dispatch and again during review. From the reviewed checkout run `node --input-type=module -e 'import {checkProtection} from "./scripts/release/review.mjs"; checkProtection()'`. Missing access, including 403, blocks verification. Never elevate build permissions.

### Rehearsal review only

1. Download the exact successful Actions ZIP using authorized access. Preserve original bytes and extract safely into an empty directory. Cloud records its exact candidate, tests, expected and actual results, inventory and synthetic comparisons in a private report.
2. Moya independently checks the run, manifest, both archives, consumer results and matched visual evidence in a separate workspace. Record the same candidate identifiers, reviewer, findings, evidence references and explicit disposition in a second private report. Any gap or unresolved required finding blocks acceptance. No build job may write either decision.
3. After acceptance Moya stores both reports and a write-once receipt in the private review ledger. The receipt is UTF-8 JSON with exactly these fields. Keep the literal summary object as `record`. Hash the exact file bytes with SHA-256 (lowercase hex).

```json
{
  "decision": "accept-rehearsal",
  "reviewer": "Moya",
  "record": {},
  "cloudReportSha256": "<Cloud report digest>",
  "moyaReportSha256": "<Moya report digest>"
}
```

4. Takazudo checks the original decision and receipt digest directly against the independently retained ledger and the actual artifact. For explicit rehearsal acceptance the owner personally posts one unedited line on #12, `accept-rehearsal <full-main-sha> <run-id>.1 <receipt-sha256>`. Publish only this commitment. Do not post reports or private identifiers. No automation or delegated account action may stand in for the owner's decision.
5. From the trusted reviewed checkout, using the digest obtained independently from the ledger and the numeric issue comment ID, run

```sh
node scripts/release/review.mjs record.json pair.zip extracted-pair receipt.json cloud-report moya-report "$LEDGER_SHA256" "$COMMENT_ID"
```

The verifier checks the current protection, run, artifact and package bytes, exact receipt and distinct report hashes, and the live owner account acknowledgement. Hashes establish integrity only. GitHub cannot distinguish a human from delegated use of their account. Separately confirm authorship, independent custody, owner intent and absence of revocation directly with the original sources. Preserve the owner decision, receipt digest and verification result together. Any doubt, changed evidence, expiry or missing record holds admission. This permits only V1 entry after all N2 checks. For V1 a separate Cloud verifier executes independent automated and clean-install QA while Moya owns connected browser, guide, migration and rollback checks. Record each sign-off separately.

## N3 activation needs a separate authorized change

1. Resolve distribution rights, license, name and version eligibility first. Repeat N2 and independent V1 on the final revision. Obtain specific owner authority for each public effect, including bootstrap, staging, creation of protected immutable tags and channel changes. Even a placeholder can be public.
2. For future publication use a protected environment restricted to the release source with Takazudo as sole required reviewer and administrator bypass disabled. For an owner-dispatched job GitHub must permit the owner to approve their own deployment. This is explicit owner approval only. Preserve independent Moya evidence separately. If existing rules prohibit that combination, keep them intact and hold activation pending a reviewed alternative such as a separately authenticated custom deployment protection rule verifying owner consent and the exact evidence. Check the effective policy at execution. Missing or unverifiable policy or approval must block activation. Bind signed approval to each distinct phase, package, version, channel, immutable tag, source, actor, triggering actor, event, workflow identity, run and attempt, pair artifact, expiration and digests. Never repurpose a rehearsal approval.
3. A future reviewed implementation must use GitHub-hosted Linux, SHA-pinned actions, a protected environment and [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) with provenance. Grant short-lived OIDC only to the separately authorized publisher. Never use static tokens or rebuild the tested bytes. Configure each identity separately and require fresh owner authority for any bootstrap.
4. Publish the runtime first only under that future authority. Independently authenticate signed provenance for the exact repository, workflow and source, verify ownership, registry bytes, channel and exports before authorizing the CLI. Repeat verification for the CLI and templates. A provenance metadata field cannot establish signer identity. V2 separately tests public installation.

## Interruptions and recovery

After any timeout inspect run logs, registry records, both tags, attestations and tarball hashes before retrying. Unknown state or an occupied name holds both phases. For an exact, independently verified runtime and absent CLI, authorize only the initializer against the original valid pair. If both match, verify and record instead of republishing. If evidence expired or bytes differ, stop for a reviewed corrective version plan and repeat N2 and V1. Never reuse a published version. Deprecation, tag repair and service rollback require separate authorization.

For data recovery stop writers, snapshot the database, media and user-owned config together, rehearse restoration in isolation and verify migration checksums and membership before returning service. Local rollback drops data. The consumer test uses disposable state and checks a restored synthetic row. An npm rollback cannot recover user data.
