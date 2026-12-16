# Deploy Team Posts to an isolated Cloudflare environment

This guide is for the person setting up a team. Start with an isolated QA installation. A regular installation starts in **Members only** mode. Turning on public reading is a separate administrator decision, not a deployment step.

## Choose an installation source

**Released installation:** after both release packages are available, use the exact compatible runtime and initializer versions listed in the release notes. Run `npm create zudo-team-posts@VERSION -- my-team` from a parent directory, replacing `VERSION` with the verified initializer version. The package pair is `create-zudo-team-posts` and `@takazudo/zudo-team-posts`. Do not run the initializer on top of an existing installation. Use the generated README for local startup, keep its lockfile, and verify a clean local install first.

**Pre-release QA:** use a reviewed source revision or the matched private runtime and initializer artifacts from its release rehearsal. Do not substitute the example’s loopback sign-in mechanism or assume the public command already works. The [local installation](setup.md) page covers source verification. Follow the [isolated build README](https://github.com/Takazudo/zudo-team-posts/blob/main/ops/isolated/README.md) for the exact revision. The source build below is not a command to run inside the generated installation.

## Create the isolated resources

In the intended Cloudflare account, choose **Workers & Pages** for a dedicated app Worker and a separate private mail Worker, **D1 SQL Database** for an empty database, and **R2 Object Storage** for a private bucket. Use clearly different names and a different origin for QA and production. Never copy a production database, bucket, Worker token or signing secret into QA.

On the app Worker, use **Settings → Domains & Routes** to check the sole QA custom domain. The prebuilt deployment can bind that domain; do not also create a competing DNS record or route. Disable the default `workers.dev` URL and preview URLs on both Workers. The mail Worker has no public hostname, HTTP route or scheduled job. In R2 leave both the public development URL and custom domains disabled. Confirm the account, host, database ID and bucket from the dashboard before making changes.

| App binding | Expected target |
| --- | --- |
| ASSETS | Only the static files in the reviewed app bundle |
| DB | The dedicated D1 database |
| MEDIA | The dedicated non-public R2 bucket |
| MAIL | The dedicated internal mail Worker, only for sign-in-enabled deployments |
| BETTER_AUTH_URL | The exact canonical HTTPS origin without a trailing slash |
| BETTER_AUTH_SECRET | A stable, unique random secret of at least 32 characters |
| BOOTSTRAP_EMAIL | First administrator's verified address, present only during first enrollment |

Use **Settings → Variables and Secrets** or the equivalent secret input of the verified deploy command. Never use a public variable, log, repository secret dump, or example file for a real signing secret. A no-enrollment QA build deliberately omits MAIL and BOOTSTRAP_EMAIL; this is not a full installation.

## Build, review and deploy

1. Check out the reviewed SHA and install the pinned Node and pnpm versions listed in [local installation](setup.md). From a clean source checkout run `pnpm install --frozen-lockfile` and `pnpm exec tsc -p packages/zudo-team-posts`. Run `node ops/isolated/build.mjs --fixture-qa` and `node ops/isolated/build.mjs --fixture` with the repository's command guard, if installed. These two rehearsals use synthetic resource identities and never write to Cloudflare.
2. Keep the real target inventory outside Git. With the approved inventory use `node ops/isolated/build.mjs "$PRIVATE_INVENTORY_PATH"` from the compiled checkout. Review both app and mail manifests, domain, expected bindings, mail isolation and included assets. Private inventory must use distinct names beginning with `tp-isolated-` for the app, mail Worker and bucket, the dedicated D1 UUID and the canonical HTTPS origin. Declare production absent only after checking the account inventory; otherwise supply its complete inventory to the exclusion check. For a no-enrollment build set `mailMode` to `disabled` and `bootstrap` to false, omitting sender and recipient. Confirm the app has exactly one approved domain, with preview URLs and `workers.dev` disabled, and confirm the mail bundle has no public route. Do not deploy the synthetic build. In each required app or mail build directory, run `cf deploy --prebuilt --mode isolated --no-provision --dry-run` using the pinned CLI. A dry run does not verify permissions, secrets, domain availability or email deliverability.
3. Review the numbered migration set and SHA-256 ledger for the exact source. A first-install database should contain no app tables. For an existing installation create and verify a private backup first; reconcile the existing ledger against the release, and stop on an unknown step or checksum. The repository's `ops/isolated/ledger.mjs` exports the new-database `ledger` statement and `plan(rows)`. Pass existing `tp_migrations` `id` and `checksum` rows ordered by `id` to `plan`, or an empty array only for a verified empty database. The reviewed migration list is 0001, 0002, 0003, 0005 and 0006 in the current source; do not invent a missing 0004. Apply pending statements and their ledger entries together to the verified D1 database. Read back the ledger after the batch. Do not use the destructive local rollback on an occupied database.
4. Use the existing authorized operator or CI path, not a broad token just to make a command work. Deploy only the reviewed prebuilt bytes with no resource provisioning. For a sign-in-enabled installation, create and verify the private mail Worker first, then connect it from the app. Record the prior and new versions and exact build SHA. Do not retry a release of uncertain outcome before inspecting active versions, domain and bindings.

If you later wire GitHub Actions, use **Settings → Environments** to give QA and production distinct environments. Limit deployment branches, use required review for production and use narrow environment secrets for the dedicated account/Worker workflow. The example has no live deploy automation. Do not reuse the hosting credential as an npm publisher credential. Follow the repository's verified release procedure for that separately.

## Enable email sign-in

1. Open **Compute → Email Service → Email Sending**. Use a dedicated QA sending subdomain, not the existing production sender. Check the provider's DNS readiness and verify the one intended test mailbox. Do not change the parent domain's existing email records. Check the account plan before enabling anything billed.
2. Bind `OUTBOUND` only to the private mail Worker, with a **single destination address** and explicit allowed sender address. The sender and recipient must be distinct; use the verified recipient for the initial administrator. In cf config this is a Send Email binding; the isolated reference intentionally ships without it. Review the operator-owned binding before deploying. Confirm that the deployed mail Worker has no public route or previews.
3. Configure `BOOTSTRAP_EMAIL` only for the first authorized administrator, and keep `BETTER_AUTH_SECRET` stable across upgrades. Open `/account` at the canonical HTTPS host, request one code and check it reached the intended inbox. Enter it on the same origin. Do not share or record codes. If delivery is uncertain, confirm readiness, settings and inbox first rather than repeatedly requesting it.
4. Once the first admin can open the members-only area, rebuild with `bootstrap: false` and remove the bootstrap secret. Verify the existing signed-in browser still works, and verify that an unrelated signed-out browser cannot see member content. Renew access through the supported invitation flow, not by re-adding bootstrap. From the members-only home select **New post**. Enter a synthetic title and body and select **Save draft**, not **Publish**. Reload to confirm the draft remains available to its author; do not use a real article for this check. Exercise signed-in and signed-out reads with separate profiles, including a real synthetic image if testing media access.

| Check | Expected outcome |
| --- | --- |
| `GET /ready` before enrollment is configured | Empty 503; expected with the no-enrollment build |
| `GET /ready` when sign-in prerequisites are present | Empty 204; this still does not prove email delivery |
| Signed-out member home, HTML | Redirect to account |
| Signed-out member home, JSON | 401 with `private, no-store` |
| Signed-in member | Private app renders; user can sign out |
| Optional guest reading | Off initially; test only approved article revisions and associated media if enabling it |

## Troubleshooting, rollback and optional Slack

For readiness failures, verify exact origin, ledger, mail binding, private R2 and admin or bootstrap state, without dumping values. A 503 is not an invitation to disable a guard. On a failed release, preserve the current logs and compare version IDs before retrying. For a code-only recovery use **Deployments** to restore the known compatible version and repeat read-only checks. Do not restore an older binary over an incompatible schema. Rehearse any database restoration on separate resources; keep R2 recovery separate. Never destroy an occupied database to make a release pass.

Keep separate QA and production signing secrets, and protect the one-time bootstrap value. Rotating the signing secret forces existing sessions to sign in again, so schedule it deliberately. Rotate deploy credentials through their approved account/workflow and verify the replacement before retiring the old one; do not print credentials or retain plaintext copies.

Slack is **off by default**. The committed simulation is a local check of policy and first-publication behavior, not a delivery setup. Do not point it at a real channel or enter a live secret. If separately approved later, verify the dedicated private destination, installation scope, one synthetic message, emergency disable behavior and receipt before allowing further delivery. A timeout or ambiguous acceptance is not permission to resend.

**Operator evidence, December 17, 2026:** Verified on an isolated Cloudflare installation: dedicated custom host, private R2, D1 migration ledger, no-public-route mail Worker with provider-enforced single recipient, real sign-in code receipt and authentication, bootstrap removal, continued session, anonymous denial and readiness. This does not attest a public npm installation, hosted public-content/media isolation on the final candidate, external Slack, a full backup restore, physical IME or production rollout. Repeat those checks where applicable on the final candidate.
