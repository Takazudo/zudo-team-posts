# Isolated installation build

This opt-in Linux build creates two private packages in a new ignored
`.local/isolated-*` directory. Run from the repository root using the pinned
Node and pnpm versions. Leave the local example and generated initializer alone.

## Reproduce the synthetic review

```sh
pnpm install --frozen-lockfile
pnpm exec tsc -p packages/zudo-team-posts
pnpm exec biome lint ops/isolated
bash "$HOME/.codex/scripts/heavy-guard.sh" -- node ops/isolated/build.mjs --fixture-qa
bash "$HOME/.codex/scripts/heavy-guard.sh" -- node ops/isolated/build.mjs --fixture
```

On machines without the shared guard, run both Node commands directly.
The script generates the installed runtime's SSR route wrappers, compiles
the application and packages both Workers in mode `isolated`. It runs only
`cf deploy --prebuilt --mode isolated --dry-run` against synthetic build output.
The CLI runs with a restricted environment and needs no credentials. No project
command creates resources, uploads a version, installs a sender or sends mail.

Inspect both `{app,mail}/.cloudflare/output/v1/workers/default/worker.config.json`
under the printed directory. The app bundle contains the adapter and server.
The public files are compiled team.css, __zfb/routes.json, favicon.svg and
img/social-card.png. The mail
bundle has one self-contained JS module and no assets. Packaging uses the
Cloudflare Build Output utilities pinned through the ZFB adapter. The Node
resolver flag selects those exact dependencies. Recheck them on toolchain upgrades.

The --fixture test verifies both manifests, runs the bundled app in Miniflare and
connects MAIL to the packaged handler with an in-memory sender. It exercises
denial, readiness, secure-cookie enrollment, membership, ledger drift, destructive
rollback on ephemeral D1 and a fresh migration. The fake sender exists only in
the test process. Rerun with `node ops/isolated/check.mjs .local/isolated-XXXXX`
using the printed synthetic directory. Append `--fixture-qa` when checking the disabled build. Root CI runs the normal foundation suite.
Run this separate review on changes to host configuration or the binding contract.

Google sign-in is off by default. On an enrolled, mail-enabled installation
set `"googleSignIn": true` in the private inventory to declare the two app
secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` together. The inventory
accepts only the boolean, never credential values or individual secret
names. Set the two values separately using the platform's protected secret
controls. Never add them to the mail Worker. See the [Google sign-in guide](../../docs/setup.md#optional-google-sign-in)
for the exact callback and enrollment rules.

For credential-free review, run `node ops/isolated/build.mjs --fixture-google`
for Google-on and `node ops/isolated/build.mjs --fixture` for the default-off
rollback. Each command renders and verifies the exact binding names and runs
`cf deploy --prebuilt --mode isolated --dry-run`; neither accepts credentials.
When rebuilding a prior compatible version, preserve the same inventory flag
to retain both secret declarations. For a deliberate Google-off rollback,
use the off inventory and remove both app Worker secrets through the
authorized operator workflow. Omitting them from a manifest alone does not
prove already provisioned secrets were removed. Email-code access is unchanged.

The optional site password gate is off by default. Set `"siteGate": "password"`
together with `"siteGateLimitNamespace"` (an account-unique decimal id) in the
private inventory to declare `SITE_ASSETS`, `SITE_GATE`, the `SITE_PASSWORD`
secret and the `SITE_GATE_LIMIT` rate limit, and to run the Worker first. The
inventory never carries the password. Run `node ops/isolated/build.mjs --fixture-gate`
for the credential-free gated review: it checks the manifest, the form, the
secure `__Host-` pass cookie and then repeats the full fixture behind the gate.

## Operator handoff

Use a fresh, private inventory outside Git. Only after target approval, run
`node ops/isolated/build.mjs "$PRIVATE_INVENTORY_PATH"` from the compiled checkout.
With a file input this builds only, suppresses tool output and prints the
generated directory on success. Keep target.json and build manifests private.
They contain resource identifiers. Supply secrets separately to the Worker.
Never pass real artifacts to the fixture checks or publish build output.

Supply distinct names for the app, the mail Worker, the bucket and the
Artifacts namespace (`artifacts`), each beginning with `tp-isolated-`,
an exact HTTPS origin without port, path or trailing slash, and the dedicated
D1 UUID. Reserve the mail name even when the adapter is disconnected.

### Production exclusion

For a verified first installation set `"production":{"status":"absent"}` exactly.
This is a positive declaration following account inventory review. Missing
access or uncertainty cannot establish absence. If production exists, supply
the complete production object with app, mail, bucket, artifacts, database and origin as
shown in target.mjs. Never mix the two forms. Omitted fields, nulls, partial
inventories, extra keys and exact overlaps fail validation. The offline check
cannot identify aliases or verify the operator's declaration. Reconcile the
approved account inventory again before any live action.

### QA without enrollment

Use the firstInstall shape in target.mjs, replacing the synthetic resource
values privately. Set `"mailMode":"disabled"` and `"bootstrap":false`. Omit
sender and recipient entirely. This choice is independent of production status.
Inspect the app's prebuilt output and hand off only its private
`app/.cloudflare/output/v1` tree to the authorized operator. Do not use the
loopback example or a fixture artifact.

| Check | Expected result |
| --- | --- |
| App | One approved domain, workersDev and previewUrls false, ASSETS, DB, MEDIA, ARTIFACTS, ARTIFACTS_NAMESPACE, BETTER_AUTH_URL and BETTER_AUTH_SECRET only |
| Mail | No domain, triggers or public previews, only MAIL_MODE=disabled, no OUTBOUND. No mail Worker installation needed. Its handler returns empty 503 before reading the request. |
| GET / with JSON accept | 401 unauthorized |
| GET / with HTML accept | 303 to /account?back=%2F |
| GET /account | 200 generic sign-in form without member data |
| GET /ready | Empty 503 even after migrations because MAIL and BOOTSTRAP_EMAIL are absent |

Require private, no-store and no session cookie on those guest responses.
The synthetic test also checks that a generic code-request redirect creates
no codes, members or enrollment record. Do not submit live requests for codes.
The sign-in form is not evidence of a working sender. Supply a unique stable
Worker signing secret even in QA. Do not ignore a readiness alarm or promote
this build to a login-capable environment.

### Separately authorized enrollment

Recheck the exclusion inventory. Remove mailMode, supply both mailboxes and
rebuild with bootstrap true. Never edit the disabled artifact in place.
Review the transport change and its private binding before connecting the app.

- Set sender and recipient to different approved lowercase test addresses.
  The mail Worker accepts only POST JSON at `https://mail.internal/code`
  over the MAIL Worker binding, with the configured origin, exact recipient
  and a 32-character lowercase hexadecimal code. It sends the subject, text and
  HTML from the app unchanged, and a plain message when an app before 0.14.0
  posts none. Bodies over 64 KiB and any other fields are refused. Deploy it
  before the app. That URL is internal to the service call. Do not register DNS
  for it.
- Both Workers disable workers.dev and preview URLs. Only the app declares a
  domain. Check actual routing, aliases, previews, private R2 access, D1 identity
  and callers of MAIL independently before authorizing any deployment.
- Set bootstrap to true for initial enrollment. Moya supplies BOOTSTRAP_EMAIL
  matching the approved recipient and a unique, stable BETTER_AUTH_SECRET of
  at least 32 characters as Worker secrets. After enrollment rebuild with
  bootstrap false and remove the bootstrap secret. A dry run cannot attest to
  secret presence. Keep the exact canonical BETTER_AUTH_URL and app origin aligned.
- The checked-in configuration deliberately has no OUTBOUND binding. The mail
  Worker returns 503 without an installed transport. A separate approved change
  could bind a restricted SendEmail transport named OUTBOUND on that Worker only.
  Verify sender onboarding, single-recipient and sender restrictions, quotas,
  logging and permission to send first. No real provider is required for review.
- GET /ready checks the app's service binding shape, configuration, migration
  state and storage. A 204 cannot establish transport availability or delivery.
  Keep real sign-in on hold until separately verified. There is no schedule,
  Slack integration, release workflow or production traffic change here.

## Migration and recovery

Use ledger.mjs as a read-only plan generator. The operator verifies the target,
backup and existing ledger before any separately approved database change.
Use the exported ledger statement for a new database, then pass the rows
ordered by id to plan. Review apply as one D1 batch. The checksum covers both
SQL files, with triggers preserved by the line delimiter. Unknown steps,
out-of-order rows or changed checksums stop the plan. Extend the reviewed list
with P1 before accepting later schema revisions.

The test's rollback drops data. Never use it for recovering an occupied database.
Retain the last compatible app and mail bundles and redacted binding inventory.
Rehearse revision restore separately from D1 backup recovery and R2 object
recovery. Verify private access, readiness and session behavior after recovery.
