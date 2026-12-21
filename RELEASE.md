# Distribution is on hold

The current test pair is `@takazudo/zudo-team-posts@0.2.0` followed by `create-zudo-team-posts@0.2.0`; the 0.1.0 candidate was superseded and never published. The initializer pins that runtime exactly. The MIT grant covers original code in these two packages, including the initializer template. It does not extend to the workspace, operator material, user contributions, branding or third-party assets. The package history identifies Takeshi Takatsudo as the author in 2026. Preserve the template notice in generated projects. Their private manifests make no license selection.

The runtime includes NOTICE.txt with Lucide ISC and Feather MIT attribution and the Inter SIL OFL 1.1 text. Keep the font under OFL and never sell it separately. The editor bundle retains its own notices including MIT and the BSD 3-Clause conditions for diff. Preserve these notices and disclaimers in redistributed copies and avoid implied endorsement. The pack check compares both MIT notices with the reviewed digest and verifies the packaged asset notices. Separately installed dependencies retain their own terms. Before public release confirm asset rights, contributor authority, dependency obligations and name and version eligibility. License selection alone gives no release authority.

## Rehearse without publication

Use a clean Linux x64 checkout with mise (`mise.toml`: Node 26.15.0, pnpm 12.29.0, npm 11.9.0) and Chrome. Do not use npm credentials. Use a fresh directory for every candidate. Never overwrite a candidate to repair evidence.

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

### Initializer-only recovery

Use this only when the original pair run did all of the following:
- verified the public runtime;
- claimed the initializer marker;
- stopped before its initializer recheck and submission steps ran. For example, protected main moved while the job waited for deployment approval.

It publishes the original rehearsed initializer bytes once. It reuses the original setup, acceptance and authorization, and adds one owner line. It never re-runs the original run, creates or moves a tag, or republishes the runtime. It also changes no npm trusted publisher, because it runs from `publish-team-posts.yml` under `npm-release`.

The recovery runs from a later protected main. The initializer's provenance therefore names that commit and the recovery run, while the bytes stay the original rehearsed archive. The runtime keeps its original provenance.

1. Merge the reviewed recovery code. From then until verification ends, keep main frozen at that merge commit `<recovery-sha>`. Keep both packages' `version` unchanged.
2. Set the repository variable `TEAM_POSTS_RECOVERY` to compact JSON: `{"release":<the exact original TEAM_POSTS_RELEASE object>,"run":<interrupted run id>,"sha":"<recovery-sha>","approval":<#14 comment id>}`.
3. Before the owner posts the line, an operator runs the read-only preflight. It makes no writes.
   1. Download the original pair archive and run `python3 -I scripts/release/unpack-publish-pair.py pair.zip <archive> pair`.
   2. Run `bash scripts/release/pinned-publish-npm.sh` with `RUNNER_TEMP`, `GITHUB_ENV` and `GITHUB_PATH` set to scratch paths, and export the printed `PINNED_NPM`.
   3. With `TEAM_POSTS_RECOVERY` set (any positive placeholder `approval`) and authorized read-only `gh` access, run `node scripts/release/recover-initializer.mjs preflight pair <artifact-id>`.

   The preflight verifies:
   - protected main and its descent from the candidate;
   - the tag rule, the environment, the #12 acceptance and the #14 authorization;
   - the rehearsal and the archive bytes;
   - that the interrupted run never reached the initializer submission;
   - both original markers;
   - the public runtime, including its signed provenance from the original run;
   - that the initializer version is still absent.

   It prints the owner line.
4. After reviewing that result, the owner personally posts one unedited line on #14:

```text
authorize-initializer-recovery <full-sha> <rehearsal-run>.1 <receipt-sha256> <artifact-zip-sha256> <interrupted-run>.1 <recovery-sha> create-zudo-team-posts@<version>
```

5. Update `TEAM_POSTS_RECOVERY.approval` to that comment ID. The owner dispatches `publish-team-posts.yml` once on main with `mode: initializer-recovery`, then approves the `npm-release` deployment.
   - The gate refuses if any other publish run exists apart from the interrupted one, so a recovery is never retried.
   - On any doubt, reconcile read-only and stop.
6. `verify-recovered-initializer` reads back the public bytes and the signed provenance of this run, then installs and generates a project from the public registry. Afterwards, clear both `TEAM_POSTS_RECOVERY` and `TEAM_POSTS_RELEASE`.

For data recovery stop writers, snapshot the database, media and user-owned config together, rehearse restoration in isolation and verify migration checksums and membership before returning service. Local rollback drops data. The consumer test uses disposable state and checks a restored synthetic row. An npm rollback cannot recover user data.

### OIDC publication setup (inactive until N2/V1/N3)

`publish-team-posts.yml` publishes whichever version the reviewed
`package.json` files carry at the dispatched SHA. Both packages must carry the
same plain `MAJOR.MINOR.PATCH` version; a mismatch, a prerelease suffix or a
setup naming another version fails closed before any write. Nothing in the
workflow names a version, so each release reuses the same reviewed workflow
under the same gates. The first release and every later release follow this
section in full.

`publish-team-posts.yml` never runs on a merge or push. An owner-only first
dispatch from protected main is the only ingress, and execution fails closed
without `TEAM_POSTS_RELEASE`. Do not configure this variable, tag rules,
environment or npm trust simply to test this workflow. Do not activate until
the existing rights, independent V1 and explicit N3 gates are satisfied for the
exact version being released. Clear the variable after each release so a stale
setup can never meet a later candidate; a leftover value still fails closed
because its `sha` and `version` cannot match a new candidate.

Use the **same** trusted publisher entry for each of
`@takazudo/zudo-team-posts` and `create-zudo-team-posts`:

| Setting | Exact value |
| --- | --- |
| Owner | `Takazudo` |
| Repository | `zudo-team-posts` |
| Workflow filename | `publish-team-posts.yml` |
| Environment | `npm-release` |
| Allowed additional actions | Direct `npm publish` only; no dist-tag administration |

For the first release both names must already have an independently reviewed
first-use reservation. The registry must hold only the approved reservation,
except that npm's untagged, registry-generated `0.0.0-stage` marker may coexist
with `0.0.0-reserved` when it predates the reservation and matches the expected
staging metadata. The marker never substitutes for that approved reservation:
`latest`, maintainer, and the reviewed reservation integrity still have to match.
For a later release the registry's `latest` must be the reviewed previous release,
and no version newer than or equal to the candidate may exist. This workflow
will neither reserve names nor send a staged version. A name reservation,
including any public placeholder, requires separate explicit scope. Do not
overwrite any preexisting name/version. Save npm trust only once
the reviewed workflow exists in the repository and an activation time within
npm's first-use two-day window is realistic. No repository npm secret is used.

Before recording the setup, independently confirm classic main, both exact npm
entries, the full GitHub tag rule with no bypass actors, and the deployment
environment. Use one active tag ruleset whose include list holds **only** exact
attempt markers of the form `refs/tags/team-posts-attempt/<version>/runtime`
and `refs/tags/team-posts-attempt/<version>/initializer`. It must include both
markers of the version being released; it may keep earlier versions' markers
so they stay protected, but no pattern, wildcard or other ref. Require
restrictions on update and deletion, no exclusions and no bypass. Do not
restrict initial ref creation. Adding the new version's markers updates the
ruleset, so record its new `updated_at` in the setup. Create `npm-release` with an exact `main` branch deployment policy,
the sole owner as its required reviewer, self-review allowed, and admin bypass
disabled, as required by N3 above. Every release retains these explicit
approval gates; retiring one requires a separate reviewed policy change, not an
environment toggle.

The JSON below specifies the **schema**, not a value to copy live. Populate
only from the independent record. Retain the original approval and the exact
variable with that record, including the directly observed npm setup and
verified N3 authorization, with any signatures required by the above policy.
A repository variable is not an alternative to the owner decision.

```json
{
  "sha": "<full exact current main after workflow integration>",
  "rehearsal": 0,
  "manifest": "<exact manifest SHA-256 from the rehearsal summary>",
  "archive": "<exact Actions ZIP SHA-256 from the same summary>",
  "acceptance": 0,
  "approval": 0,
  "receipt": "<independently retained exact N2 receipt SHA-256>",
  "environment": 0,
  "tagRule": 0,
  "ruleUpdated": "<exact tag ruleset updated_at>",
  "version": "<the exact version in both reviewed package.json files>",
  "previous": [
    {"version": "<runtime placeholder, or the runtime release currently on latest>", "integrity": "<its exact npm SHA-512 integrity>"},
    {"version": "<initializer placeholder, or the initializer release currently on latest>", "integrity": "<its exact npm SHA-512 integrity>"}
  ]
}
```

Use attempt 1 of the approved same-SHA rehearsal. The workflow reads the #12
owner acceptance by numeric comment ID. As a separate N3 commitment, the
owner must personally record the unedited line below on #14, only after
reviewing the approved exact candidate and publication consequences:

```text
authorize-release <full-sha> <rehearsal-run>.1 <receipt-sha256> <artifact-zip-sha256> latest @takazudo/zudo-team-posts@<version> create-zudo-team-posts@<version>
```

`<version>` is the exact release version, the same in both package names and in
the setup. A line for one version never authorizes another.

Neither a rehearsal acknowledgement nor an environment approval alone is
sufficient. The workflow downloads the original Actions ZIP
and checks the three expected entries and their SHA-256/SHA-512 proofs. There
is no build in the write path. The protected environment remains an
independent GitHub gate for each publish job. Never copy one release's setup,
acceptance or authorization to a subsequent release, or renew it to bypass a
changed candidate; each release needs its own fresh N2, V1 and N3 records.

Each package gets one durable create-only annotated tag per version, tied to
the run and setup. Publishes of any version share one concurrency group, so
two releases can never run at once. Only the isolated publish jobs receive `id-token: write`; claim and
registry verification cannot obtain OIDC. Publishing sets `latest` directly.
Separate readback verifies public download bytes, signed provenance and GitHub
identity, then performs a fresh public-registry installation. The initializer
cannot claim or submit until runtime readback and installation are successful.
Keep downstream demo adoption and V2 consumer checks separate. On uncertainty
or interrupted publication, preserve both markers and perform read-only
reconciliation; **never rerun the job or reserve another attempt**. A 404
during readback does not authorize another write. No automated recovery,
GitHub release creation, or demo deployment is enabled by this workflow.
