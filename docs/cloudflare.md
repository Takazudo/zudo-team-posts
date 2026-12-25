# Deploy zudo-team-posts to an isolated Cloudflare environment

This guide is for the person setting up a team. Start with an isolated QA installation. A regular installation starts in **Members only** mode. Turning on public reading is a separate administrator decision, not a deployment step.

## Choose an installation source

**Released installation:** after both release packages are available, use the exact compatible runtime and initializer versions listed in the release notes. Run `npm create zudo-team-posts@VERSION -- my-team` from a parent directory, replacing `VERSION` with the verified initializer version. The package pair is `create-zudo-team-posts` and `@takazudo/zudo-team-posts`. The build also needs pnpm on PATH, even in an npm project. Do not run the initializer on top of an existing installation. Use the generated README for local startup, keep its lockfile, and verify a clean local install first.

**Pre-release QA:** use a reviewed source revision or the matched private runtime and initializer artifacts from its release rehearsal. Do not substitute the example’s loopback sign-in mechanism or assume the public command already works. The [local installation](setup.md) page covers source verification. Follow the [isolated build README](https://github.com/Takazudo/zudo-team-posts/blob/main/ops/isolated/README.md) for the exact revision. The source build below is not a command to run inside the generated installation.

## Create the isolated resources

In the Cloudflare account selector, confirm the account that owns the intended DNS zone and that the approved hostname is not already serving another app. Use an operator identity scoped to this account: read the zone and existing resources, edit only the approved Workers and routes, and use separate D1 or R2 permissions when creating or migrating those resources. If the correct account or zone is unavailable, stop and ask its administrator; do not select the first matching name.

Cloudflare's free plan is enough to try the app by yourself. For a team, take the Workers Paid plan. On the free one, [Email Sending](https://developers.cloudflare.com/email-service/platform/pricing/) only reaches addresses that are verified in your account, and a request may use [10 ms of CPU time](https://developers.cloudflare.com/workers/platform/limits/), while checking a password takes about 60 ms and storing a PNG image 200 ms or more.

1. Open **D1 SQL Database → Create database**. Create the approved dedicated database, open its details, record its UUID privately and check that no application tables are present.
2. Open **R2 Object Storage → Create bucket**. Open the new bucket’s **Settings** and confirm neither a public development URL nor a custom domain is active.
3. Choose the dedicated Artifacts namespace and check that it has no repositories. Artifacts creates it with the first one, unless you create it beforehand to choose a jurisdiction. Never share one between QA and production.
4. Reserve the two approved Worker names. The reviewed deployment below creates the app and, if enabled, the private mail Worker. There is no need to deploy a starter Worker, unless CI will deploy with credentials limited to these Workers. In that case follow [Deploy from CI](#deploy-from-ci). Under **Workers & Pages**, verify the exact names, active versions, bindings and routes after deployment. Use clearly different names and a different origin for QA and production. Never copy a production database, bucket, Worker token or signing secret into QA.

On the app Worker, use **Settings → Domains & Routes** to check the sole QA custom domain. The prebuilt deployment can bind that domain; do not also create a competing DNS record or route. Disable the default `workers.dev` URL and preview URLs on both Workers. The mail Worker has no public hostname, HTTP route or scheduled job. In R2 leave both the public development URL and custom domains disabled. Confirm the account, host, database ID and bucket from the dashboard before making changes.

| App binding | QA value and where to verify it |
| --- | --- |
| ASSETS | Only the static files in the reviewed app bundle |
| DB | The dedicated D1 database |
| MEDIA | The dedicated non-public R2 bucket |
| ARTIFACTS | The dedicated Artifacts namespace |
| ARTIFACTS_NAMESPACE | Text with the name of that namespace |
| MAIL | The dedicated internal mail Worker, only for sign-in-enabled deployments |
| BETTER_AUTH_URL | The exact canonical HTTPS origin without a trailing slash |
| BETTER_AUTH_SECRET | A stable, unique random secret of at least 32 characters |
| BOOTSTRAP_EMAIL | First administrator's verified address, present only during first enrollment |

For a sign-in-enabled installation, check the mail Worker's bindings separately:

| Mail binding | QA value and where to verify it |
| --- | --- |
| APP_ORIGIN | Copy the canonical app origin from its custom-domain record; compare it with the app manifest and mail Worker variables. |
| FROM | Copy the approved sender from Email Sending; confirm the exact sending domain is ready. |
| TO | Copy the one verified test recipient; compare it to the transport's destination and the initial admin's address privately. |
| MAIL_MODE | Set to `disabled` only in the non-enrollment mail manifest; do not deploy that mail bundle. Omit it from sign-in-enabled inventories. |
| OUTBOUND | The authorized [Send Email binding](https://developers.cloudflare.com/email-service/configuration/send-bindings/) belongs only on this private Worker. Review the single destination and allowed sender before serving auth traffic. |

A site protected by the [optional password gate](setup.md#optional-site-password-gate) replaces `ASSETS` with these app bindings. Use it only where the environment plan asks for it, for example staging, and keep it off elsewhere:

| Gate binding | Value and where to verify it |
| --- | --- |
| SITE_ASSETS | The same static files as ASSETS. `ASSETS` must be absent. |
| SITE_GATE | Text `password`. |
| SITE_PASSWORD | Worker secret of at least 12 characters, unique to this environment. Share it with reviewers privately. |
| SITE_GATE_LIMIT | Rate limit binding, 10 requests per 60 seconds, with a namespace id unique in the account. |

The manifest must also show `runWorkerFirst: true`. Changing SITE_PASSWORD signs every visitor out of the gate without a redeploy. This is the only way to revoke passes: Lock site clears one browser's cookie, but a copied pass stays valid until its 12-hour expiry. Rotate after removing a reviewer or suspecting a leak. To lift the gate, rebuild with `siteGate` off and delete the SITE_PASSWORD secret.

Use **Settings → Variables and Secrets** or the equivalent secret input of the verified deploy command. Never use a public variable, log, repository secret dump, or example file for a real signing secret. A no-enrollment QA build deliberately omits MAIL and BOOTSTRAP_EMAIL; this is not a full installation.

## Build, review and deploy

This inventory shows the shape for sign-in-enabled QA. Its placeholder values are intentionally not deployable. Keep real values in a separate private file; never add it to Git. For an account with an existing production installation, replace `production` with its full separate inventory as shown in the [operator reference](https://github.com/Takazudo/zudo-team-posts/blob/main/ops/isolated/README.md).

```json
{
  "app": "tp-isolated-example-app",
  "mail": "tp-isolated-example-mail",
  "origin": "https://team-qa.example.test",
  "database": "00000000-0000-4000-8000-000000000001",
  "bucket": "tp-isolated-example-media",
  "artifacts": "tp-isolated-example-artifacts",
  "bootstrap": true,
  "sender": "login@example.test",
  "recipient": "admin@example.test",
  "production": { "status": "absent" }
}
```

1. Check out the reviewed SHA and install the pinned Node and pnpm versions listed in [local installation](setup.md). From a clean source checkout run `pnpm install --frozen-lockfile` and `pnpm exec tsc -p packages/zudo-team-posts`. Run `node ops/isolated/build.mjs --fixture-qa` and `node ops/isolated/build.mjs --fixture` with the repository's command guard, if installed. These two rehearsals use synthetic resource identities and never write to Cloudflare.
2. Keep the real target inventory outside Git. With the approved inventory use `node ops/isolated/build.mjs "$PRIVATE_INVENTORY_PATH"` from the compiled checkout. If sign-in is enabled, add the restricted mail binding in the private generated copy using the next section before final review. Review both app and mail manifests, domain, expected bindings, mail isolation and included assets. Private inventory must use distinct names beginning with `tp-isolated-` for the app, mail Worker, bucket and Artifacts namespace, the dedicated D1 UUID and the canonical HTTPS origin. Declare production absent only after checking the account inventory; otherwise supply its complete inventory to the exclusion check. For a no-enrollment build set `mailMode` to `disabled` and `bootstrap` to false, omitting sender and recipient. Confirm the app has exactly one approved domain, with preview URLs and `workers.dev` disabled, and confirm the mail bundle has no public route. Do not deploy the synthetic build. From the repository root set `CF_BIN="$PWD/node_modules/.bin/cf"` and check `"$CF_BIN" --version` against the project pin. In each required app or mail build directory run `"$CF_BIN" deploy --prebuilt --mode isolated --no-provision --dry-run`. A dry run does not verify permissions, secrets, domain availability or email deliverability.
3. Pause writes and back up the approved database if it is not empty. In D1, record a recoverable Time Travel point or export and validate a restore on a separate database before changing an occupied target. Review the numbered migration set and SHA-256 ledger for the exact source. A first-install database should contain no app tables. For an existing installation create and verify a private backup first; reconcile the existing ledger against the release, and stop on an unknown step or checksum. The repository's `ops/isolated/ledger.mjs` exports the new-database `ledger` statement and `plan(rows)`. Pass existing `tp_migrations` `id` and `checksum` rows ordered by `id` to `plan`, or an empty array only for a verified empty database. The reviewed list is every numbered pair in `packages/zudo-team-posts/src/migrations.ts`. Using an approved operator path with the exact D1 binding, execute the plan with Cloudflare’s [transactional D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch): prepare each complete SQL statement from `plan(rows).apply` and submit the array in one `DB.batch`. For a new database, prepend the exported `ledger` table-creation statement. Do not split a trigger body on semicolons; let the repository plan split only on its migration delimiter. Use a private, authenticated operator context; do not expose an HTTP migration route. If you lack this access, hand the plan to the database operator rather than sending a series of partial statements. Afterward, read `SELECT id, checksum FROM tp_migrations ORDER BY id` and check that `plan(rows).apply` is empty. If the batch failed or its result is unclear, inspect the live ledger and exact target before any retry. Do not use the destructive local rollback on an occupied database.
4. Use the existing authorized operator or CI path, not a broad token just to make a command work. Confirm the approved account with `"$CF_BIN" accounts list` in the intended scoped profile. From each reviewed build directory, use `"$CF_BIN" deploy --prebuilt --mode isolated --no-provision` only after the target is approved. First deployment of the app also requires `--secrets-file "$PRIVATE_APP_SECRETS"` with the approved values in a local mode-0600 file, supplied separately from the artifact. Do not overwrite stable secrets on routine deploys. For a sign-in-enabled installation, create and verify the private mail Worker first, then connect it from the app. Record the prior and new versions and exact build SHA. Do not retry a release of uncertain outcome before inspecting active versions, domain and bindings.

If you later wire GitHub Actions, use **Settings → Environments** to give QA and production distinct environments. Limit deployment branches, use required review for production and use narrow environment secrets for the dedicated account/Worker workflow. The example has no live deploy automation. Do not reuse the hosting credential as an npm publisher credential. Follow the repository's verified release procedure for that separately.

## Deploy from CI

The steps above deploy an isolated installation by hand. If your own CI deploys instead, the order and the credentials differ. This project ships no such workflow.

**Order**

1. Create the empty database and the private bucket.
2. Create the app and mail Workers once as closed placeholders. A placeholder answers every request with 503 and has no bindings, routes, `workers.dev` address or preview URLs. Use a short-lived operator sign-in and end it afterward. The Workers have to exist first, because a credential can only be limited to Workers that exist.
3. Set the Worker secrets on the placeholders. They stay in place when CI deploys the real code.
4. Create the CI credentials below and store them as CI secrets.
5. Let CI migrate the database and then deploy the mail Worker and the app.
6. Attach the hostname by hand only after that deployment has succeeded. Check `/ready` and the signed-out pages before you let anyone in.

**Credentials**

Use separate credentials for QA and production, and give each one only to the CI step that needs it.

| Credential | Rights | Used for |
| --- | --- | --- |
| Workers | Editor on the named app and mail Workers only, plus D1 Read and Artifacts Write on the account | Deploying new versions. The CLI looks up the database by name before it uploads, and the Artifacts binding needs its right. |
| D1 | D1 Edit on the account | The migration step only. Cloudflare can't limit this right to one database, so keep it out of every other step. |

Limiting a credential to named Workers needs an account-owned API token. Neither credential needs rights for DNS, routes, R2 or account settings. The Workers credential can't create a Worker or attach a hostname, which is why a person does both.

**Mail**

The next section binds the mail Worker to exactly one recipient. That fits an isolated installation with one administrator. A team needs several recipients, so its mail Worker has to check each address against an explicit list, stored as a secret of the mail Worker, and refuse every other address. Keep the sender fixed in the Send Email binding, and keep the mail Worker without a public route. Review that change separately. The Worker sends the subject, text and HTML it receives [unchanged](setup.md#code-emails). When an upgrade changes those fields, deploy the mail Worker before the app.

## Add the approved mail transport

Run this only for a sign-in-enabled build after the exact sender domain and recipient have been approved and verified. Work with the fresh, private build directory printed by the operator build, not the committed fixture or a previously deployed artifact. Set `MAIL_BUILD_DIR` to that build's `mail` directory. In its `.cloudflare/output/v1/workers/default/worker.config.json`, add this entry **inside the existing `env` object**:

```json
"OUTBOUND": {
  "type": "send-email",
  "destinationAddress": "admin@example.test",
  "allowedSenderAddresses": ["login@example.test"]
}
```

Use the exact approved mailbox from the existing `env.TO.value` for `destinationAddress` and the exact approved `env.FROM.value` as the only sender. Do not change the other values or add other destinations. Stop if the input already has an `OUTBOUND` entry you cannot verify or if `workersDev` or `previewUrls` is not false. Save the file in the private build; do not commit it. Review the finished mail manifest and artifact anew, including its SHA-256, then dry-run it with the pinned CLI. Deploy the mail Worker first. In **Workers & Pages → the mail Worker → Settings → Bindings**, check that `OUTBOUND` is a Send Email binding for the exact destination and sender. Check **Domains & Routes** contains no public route or previews. If the dashboard omits restrictions, check the active version's binding metadata with the approved account tool before connecting the app. An active Worker by itself does not prove the restrictions or delivery.

Each rebuild starts without `OUTBOUND`. Repeat this restricted overlay and dry run on the new output instead of assuming the deployed binding survives. Retain the private reviewed configuration beside the matching version. If no QA email was approved, use the disabled build and do not install this binding.

## Enable email sign-in

1. Open **Compute → Email Service → Email Sending**. Use a dedicated QA sending subdomain, not the existing production sender. Check the provider's DNS readiness and verify the one intended test mailbox. Do not change the parent domain's existing email records. Check the account plan before enabling anything billed.
2. Complete the restricted transport procedure above. The sender and recipient must be distinct; use the verified recipient for the initial administrator. Confirm the active private Worker has no public route or previews before deploying the app that binds `MAIL` to it.
3. Configure `BOOTSTRAP_EMAIL` only for the first authorized administrator, and keep `BETTER_AUTH_SECRET` stable across upgrades. Open `/account` at the canonical HTTPS host, request one code and check it reached the intended inbox. Enter it on the same origin. Do not share or record codes. If delivery is uncertain, confirm readiness, settings and inbox first rather than repeatedly requesting it.
4. Once the first admin can open the members-only area, rebuild with `bootstrap: false`, retaining sender and recipient and leaving `mailMode` omitted, then remove the bootstrap secret. Keep the signing secret unchanged. Verify the existing signed-in browser still works, and verify that an unrelated signed-out browser cannot see member content. For an existing active admin, return to the canonical `/account` in a separate profile and request a fresh sign-in code for the same mailbox. Do not invite an existing member or re-add bootstrap. The single-recipient QA transport cannot deliver to a second mailbox; another recipient needs a separately reviewed transport change. From the members-only home select **New post**. Enter a synthetic title and body, wait until the ring around the cloud in the header has gone, and don't publish. Reload to confirm the draft remains available to its author; do not use a real article for this check. Upload a synthetic image as the test author, put it in the draft and inspect its asset URL as that member. Request the same URL from a fresh signed-out profile and confirm it does not return image bytes. Keep guest reading off for this rehearsal and verify that `/public` is not available.

| Check | Expected outcome |
| --- | --- |
| `GET /ready` before enrollment is configured | Empty 503; expected with the no-enrollment build |
| `GET /ready` when sign-in prerequisites are present | Empty 204; this still does not prove email delivery |
| Signed-out `/`, public reading off, HTML | Redirect to account |
| Signed-out `/`, public reading off, JSON | 401 with `private, no-store` |
| Signed-in member | Private app renders; user can sign out |
| Optional guest reading | Off initially; when it is on, `/` shows the feed and every published article and its images are open |

## Troubleshooting, rollback and optional Slack

| Symptom | Inspect | Retry or escalate |
| --- | --- | --- |
| `/ready` returns 503 after enrollment | The log of the app names the first problem, for example `Not ready: MAIL binding is missing`. On the active app version compare DB, MEDIA, ARTIFACTS, ARTIFACTS_NAMESPACE, MAIL, exact origin and secret presence to the reviewed inventory; check the ledger and active admin. Never print values. | Fix only the verified mismatch, then repeat read-only readiness and privacy checks. If a resource cannot be verified, stop and ask the account or database operator. |
| Host does not resolve, TLS fails, or sending domain/recipient is pending | Check the app’s Domains & Routes and exact zone for collisions. For mail use Email Sending’s DNS and verification status plus the exact destination. | Wait for the actual readiness signal. If ownership or DNS is uncertain, ask the zone owner. Do not change existing email records, broaden the binding, or resend a code to test readiness. |
| Deploy is rejected, or the CLI result is unclear | Save the error with identifiers and credentials redacted. Inspect the scoped account, deployment events and active version, bindings and route ownership. | Retry only after a concrete correction and proof the prior attempt did not activate the candidate. Ask the account administrator about permissions or a route owner about collisions; do not widen credentials to get a green result. |
| Migration errors, or checksum and order do not match | Pause writes. Read back the exact target’s ordered ledger and compare with the reviewed batch and confirmed backup. | Retry only when the prior batch is proven unapplied and the corrected plan validates. On unknown or changed history, hand off to the database operator; never reset the database to make the check pass. |
| Sign-in code is missing despite readiness 204 | Check the private mail Worker's active binding, Email Sending logs/suppression state and the approved inbox. A 204 does not check delivery. | Do not retry an ambiguous send. Request one fresh code only after confirming the previous request failed or expired and the transport is ready. |
| An AI app can't connect, and the log of the app shows no request from it | In the zone, open **Security → Settings** and filter by **Bot traffic**. [The policy for AI agents](https://developers.cloudflare.com/bots/additional-configurations/block-ai-bots/) and [Bot fight mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/) can stop AI apps before they reach the site. | Ask the zone owner to allow agents and to turn Bot fight mode off. The site itself only lets in AI apps that a member connected. |

For code-only recovery, take a read-only snapshot of current versions and bindings first. In **Deployments**, choose the last version compatible with the current schema, matching the previously reviewed private app and mail configurations. Restore those versions and reconcile routes/bindings with the retained manifests. If a config change is not covered by the version rollback, restore only the matching reviewed settings via the same authorized operator path, retaining the stable signing secret. Check exact active versions, host/TLS, private R2, mail restriction, signed-out denial and readiness before reopening traffic. If there is no compatible binary, stop and rehearse restoring D1 to separate resources; handle R2 restoration separately. Never destroy an occupied database to make a release pass.

Keep separate QA and production signing secrets, and protect the one-time bootstrap value. Rotating the signing secret forces existing sessions to sign in again, so schedule it deliberately. Rotate deploy credentials through their approved account/workflow and verify the replacement before retiring the old one; do not print credentials or retain plaintext copies.

Slack is **off by default**. To exercise the fake transport only, run `pnpm build` followed by `node --test tests/notifications.test.mjs` from the source checkout. The committed simulation is a local check of policy and first-publication behavior, not a delivery setup. Do not point it at a real channel or enter a live secret. If separately approved later, verify the dedicated private destination, installation scope, one synthetic message, emergency disable behavior and receipt before allowing further delivery. A timeout or ambiguous acceptance is not permission to resend.
