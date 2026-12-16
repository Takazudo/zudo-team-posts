# Isolated installation build

This opt-in Linux build creates two private packages in a new ignored
`.local/isolated-*` directory. Run from the repository root using the pinned
Node and pnpm versions. Leave the local example and generated initializer alone.

## Reproduce the synthetic review

```sh
pnpm install --frozen-lockfile
pnpm exec tsc -p packages/zudo-team-posts
pnpm exec biome lint ops/isolated
bash "$HOME/.codex/scripts/heavy-guard.sh" -- node ops/isolated/build.mjs --fixture
```

On machines without the shared guard, run the final Node command directly.
The script generates the installed runtime's three SSR route wrappers, compiles
the application and packages both Workers in mode `isolated`. It runs only
`cf deploy --prebuilt --mode isolated --dry-run` against synthetic build output.
The CLI runs with a restricted environment and needs no credentials. No project
command creates resources, uploads a version, installs a sender or sends mail.

Inspect both `{app,mail}/.cloudflare/output/v1/workers/default/worker.config.json`
under the printed directory. The app bundle contains the adapter and server.
The only public files are compiled team.css and __zfb/routes.json. The mail
bundle has one self-contained JS module and no assets. Packaging uses the
Cloudflare Build Output utilities pinned through the ZFB adapter. The Node
resolver flag selects those exact dependencies. Recheck them on toolchain upgrades.

The test verifies both manifests, runs the bundled app in Miniflare and
connects MAIL to the packaged handler with an in-memory sender. It exercises
denial, readiness, secure-cookie enrollment, membership, ledger drift, destructive
rollback on ephemeral D1 and a fresh migration. The fake sender exists only in
the test process. Rerun with `node ops/isolated/check.mjs .local/isolated-XXXXX`
using the printed fixture directory. Root CI runs the normal foundation suite.
Run this separate review on changes to host configuration or the binding contract.

## Operator handoff

After target approval, pass an absolute private JSON inventory path instead of
`--fixture` to build only. Follow the object shape in target.mjs. Keep it outside
Git. Inputs contain no credentials. Keep both output directories private too.

- Set distinct app, mail and bucket names beginning with `tp-isolated-`, a
  canonical HTTPS origin without a port, path or trailing slash, and the
  isolated D1 UUID. Supply the production exclusion inventory with app, mail,
  bucket, database and origin. The check rejects exact overlaps. It cannot
  establish account ownership or detect aliases. Stop for missing inventory.
- Set sender and recipient to different approved lowercase test addresses.
  The mail Worker accepts only POST JSON at `https://mail.internal/code`
  over the MAIL Worker binding, with the configured origin, exact recipient
  and a 32-character lowercase hexadecimal code. That URL is internal to the
  service call. Do not register DNS for it.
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
