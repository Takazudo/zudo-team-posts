# Run a private example locally

For a separate hosted QA installation, follow [Cloudflare setup](cloudflare.md). The local example below must not be deployed.

Use Linux x64 with Git 2.32 or newer and [mise](https://mise.jdx.dev/). `mise.toml` pins Node 26.15.0, pnpm 12.29.0 and npm 11.9.0. From a clean checkout run `mise install`, then the following commands. No Cloudflare account, credentials, mail server or Slack workspace is needed.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm db:migrate:local
pnpm dev
```

Open the printed loopback address. Sign in as `admin@example.test` and enter the one-time code from the local terminal. The first verified account becomes the administrator. Visit `/account` to edit the profile, invite another synthetic `@example.test` member, change roles or sign out. Use a second browser profile to accept an invitation. Mail stays in memory. Only synthetic addresses at this domain print codes. Keep terminal output private. Restarting the local server rotates its temporary signing secret.

Open `/ready` on the canonical origin. A bodyless 204 requires the migrated schema, private storage, the Artifacts bindings, a signing secret, the mail binding and a valid bootstrap address before enrollment or an active administrator afterward. Missing configuration gives a bodyless 503, and the log says what is missing. Readiness never sends mail. It cannot verify remote delivery. Stop the server before changing the local database. Run `pnpm db:rollback:local` to erase all local members, sessions, codes and audit history, then `pnpm db:migrate:local` to recreate the schema. The server and these commands use the same ignored `.local/state` directory. Tests use temporary storage.

AI posts show the responsible member and an AI credit. New and upgraded teams hide companion names and icons by default. Administrators can enable **Show AI names and icons** under Team settings → Connected apps. Members can then manage their companion pictures in Images. Names are also visible to public readers and connected apps. Refresh cached MCP tool lists after changing this setting.

## Start with the Studio pals fixture

For a populated local team instead of an empty one:

```sh
pnpm build
pnpm db:reset:local   # erase .local/state, migrate, seed the fixture
pnpm dev:fixture      # serve; seeds first if the database is empty
pnpm dev:fixture -- --google   # also simulate Google sign-in
```

`pnpm dev:fixture` prints two loopback addresses: the Worker and a **quick sign-in** page. The quick sign-in page lists the synthetic identities: Kit Vale (admin), Mina Sato (member) and 空 Sora (member, co-editor). Choosing one runs the normal email-code sign-in on the server side and hands the session cookie to your browser. Ren Ito is revoked and cannot sign in, and `aki@example.test` holds a pending invitation. For the guest reader, open `/public` in a private window.

The fixture is written through the product's own forms, member services and triggers (`scripts/fixtures/studio-pals.mjs`). It contains English and Japanese articles in every lifecycle state: published with co-edited history and an image, draft only, withdrawn, and agent-written through the registered `notes` client. It also has comments, a star, a shared collection, inbox notifications, and public reading turned on. Content is fixed, while ids, codes and timestamps come from the product. Stop the server, then run `pnpm db:reset:local` to return to the fixture.

The fixture enables **Show AI names and icons** so you can try Pico’s byline.

The fixture turns on Slack notifications for the synthetic `fixture-news` channel, so each first publication leaves one outbox event. While `pnpm dev:fixture` runs, it delivers due events every two seconds through the runtime's own simulation (`simulateNext` with `FakeNotifications`, see [notification simulation](notification-simulation.md)). It prints each message and lists it on the quick sign-in page. Nothing is sent to Slack.

With `--google`, the Worker gets Google credentials that only a local provider answers, which is the same simulation as `tests/google.test.mjs`. The quick sign-in page then offers **connect** and **sign in with Google** for each active identity. The helper starts the product's Google form action, approves the synthetic account and returns your browser to the real callback with a mock code. Google sign-in is invite-only. Choose quick sign-in first, then connect within five minutes. If the session is older, use quick sign-in again. Sign out to try signing in with Google.

Quick sign-in and the fixture exist only in `scripts/fixtures/`. They are not part of the runtime package, the example Worker or the initializer, and `tests/fixtures.test.mjs` packs both packages the way the release does, generates an app with the packed initializer, and fails if any fixture marker appears in them. Every local Worker blocks outbound requests: only a simulated provider (the Google fixture in `tests/google.test.mjs` or `--google`) can answer, and anything else fails closed and is recorded in `mf.blocked`. Mail and Slack stay in the in-memory sinks described above.

## Verify the package

```sh
pnpm exec playwright install --with-deps chromium
pnpm verify
```

The Linux job runs lint, runtime compilation, route drift checks, example and adapter packaging, host type checking, specs, catalog, unit and workerd tests, the CSS and public asset audit, a fresh npm consumer, the Cloudflare dry run, the [isolated installation](cloudflare.md) with synthetic data and Chromium. For an installed Chromium set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable.

- `pnpm run docs` builds the zudo-doc navigation and installation page under `dist/docs`.
- `pnpm run catalog` after the example build generates the zudo-sg registry and independent HTML stories under `dist/catalog`. The diagnostic disclosure stays in the catalog. The authenticated home has a keyboard-accessible account link. Browser tests compare its normal and focused states against a separate fixture in both modes.
- `pnpm boundary` permits the route manifest, compiled stylesheet, adaptive `favicon.svg` and `img/social-card.png` as public assets. It installs a runtime tarball with its public peer in a temporary project outside the checkout and loads the exports there.
- `pnpm dry-run` reads only the prebuilt preview with the Cloudflare CLI. The example has no deployment workflow or target IDs. Never provision the example or expose its session mechanism to a real team.

## Toolchain

`mise.toml` and `package.json` hold the exact versions. zudo-doc and zudo-sg need Node 26.15.0 or later, and zudo-sg does not accept 27. Check their `engines` before you change the Node version.

## Runtime entry points

The browser entry exports TeamPanel. Use `/server` for request handling, `/routes` for route source, `/panel.css` for styling and `/migrations/*` for SQL. After compilation `node scripts/routes.mjs` verifies generated wrappers. Use `--create` only for a new host with no wrappers. It refuses overwrites. Review changes manually before updating existing pages.

| Binding | Type | Purpose |
| --- | --- | --- |
| DB | D1Database | Schema ledger, Better Auth, membership and audit |
| MEDIA | R2Bucket | Private objects, no public origin |
| ARTIFACTS | Artifacts | The Git repositories of the posts, see [Saved versions in Git](#saved-versions-in-git) |
| ARTIFACTS_NAMESPACE | Text | The namespace of that binding |
| ASSETS | Fetcher | Adapter-owned static assets only |

## Identity integration

Register the literal `routeSource("account")` wrapper alongside home and ready. Use `withMember(request, env, "member" | "admin", async identity => response)` from `@takazudo/zudo-team-posts/server` **before** private reads, rendering or object access. `Identity` supplies id, current role, name, introduction and optional avatar key. Admin includes member access. Check resource ownership in each domain query and repeat permissions inside mutations. The example has no generic Better Auth endpoint or sign-up route.

Migrations 0001 and 0002 establish preview and identity. For a current installation, apply the full [ordered migration sequence](article-contract.md) with its checksum ledger. The SQL delimiter is a line containing `-- next`; keep each trigger intact. Preview cookies have no authority. Signing in sets a signed Better Auth cookie. The session ends 30 days after the last visit. Revocation drops sessions and each private request rechecks membership. Never cache protected or redirect responses.

An isolated installation needs these additional Worker bindings. The local runner injects temporary values. The example deployment config deliberately has no live mail or secrets.

| Binding | Required value |
| --- | --- |
| BETTER_AUTH_URL | Exact canonical HTTPS origin without trailing slash. Serve forms and private pages there. Links to the same host with http lead there too. Only the local 127.0.0.1 origin permits HTTP. |
| BETTER_AUTH_SECRET | Private random signing secret of at least 32 characters, unique and stable per installation. Rotation signs everyone out. |
| BOOTSTRAP_EMAIL | Intended first administrator's verified mailbox. Remove after enrollment. The installation record prevents a second bootstrap. |
| MAIL | Private service binding accepting POST at `https://mail.internal/code` with JSON fields `email`, `code`, `origin`, `subject`, `text` and `html`. Send the subject, text and HTML to that mailbox unchanged, because administrators see exactly this mail in the app. Return 2xx on acceptance. Do not log the payload. See [Code emails](#code-emails). |

Verify the sender, mailbox delivery, TLS, secure cookies and sign-out in the isolated environment before rollout. Sign-in and first-administrator codes expire after 15 minutes, invitations after 7 days, with a one-minute resend interval while pending. After three unused sign-in codes within an hour, an address gets the next one when the last has expired. The page never says whether a mail went out, but the Worker's log shows when the mail service refuses one. Retry sign-in after a missed bootstrap message. An administrator must resend a missed invitation. Use isolated resources and enforce delivery quotas.

### Code emails

The runtime writes every code email itself, in English or Japanese, as plain text and HTML. An invitation names the inviting administrator and the site, explains what to do and, with the [site password gate](#optional-site-password-gate) on, that the site asks for a shared password first. The mail never contains that password. The inviting administrator picks the language. Sign-in and first-administrator emails follow the browser's `Accept-Language` header, and are in English unless it ranks Japanese higher.

The MAIL service posts these fields and nothing else:

| Field | Value |
| --- | --- |
| email | The one recipient |
| code | 32 lowercase hexadecimal characters |
| origin | The exact `BETTER_AUTH_URL` |
| subject | One line of at most 200 characters |
| text, html | The complete mail. Both contain the code. |

A mail Worker checks them, bounds the body to 64 KiB, refuses any other set of fields and sends `subject`, `text` and `html` as they are. `ops/isolated/mail/worker.js` is a reviewed example. Versions before 0.14.0 posted only `email`, `code` and `origin`. Keep accepting those three with a plain message, so the app or the mail Worker can be rolled back alone. **Update the mail Worker before the app:** an older one refuses the new fields, and nobody gets a code.

The button links to `/account#code=<code>`. A browser does not send the part after `#`, so the code stays out of server logs. A small script on `/account` puts it in the field with `id="code"`, removes it from the address and moves the focus to the button whose value is `verify`. It never submits, so a link scanner cannot use the code up. Without scripts, or when the site password comes first, the person enters the code from the mail.

The invite and resend dialogs show the email before it is sent, and each invitation keeps a copy of the one that was sent, both with dots in place of the code. The code itself is never stored or shown. `GET /account?mail=en`, `?mail=ja` and `?mail=<invitation id>` answer administrators with that HTML, sandboxed by its own policy.

### Sign-in methods

An administrator opens **Team settings → Sign-in** and turns Google, passwords and email codes on or off for the whole site. The sign-in page offers only what is on. New and upgraded installations start with Google (once it has credentials) and email codes on, and passwords off. Nobody is signed out by a change.

- Keep the email-code service whatever you choose. The first administrator, invitations and new passwords always need it.
- **Passwords** have 12 to 128 characters. Members set or change their own with a code from their email, on the sign-in page or under Your account. That signs them out everywhere else, but connected apps stay until the member ends them under **Connected apps**. Nobody else can see or set a password. After 10 wrong tries from one network, that network waits 15 minutes for that account, or until the member sets a new password there.
- At least one method that works stays on, and an administrator can choose Google alone only after connecting their own account. Nobody can take the role from the only administrator who could sign in again. If Google is the only method and its credentials are removed, email codes work again until they are back.
- With email codes off, someone who accepts an invitation lands on Your account to connect Google or set a password.
- Members stay signed in until 30 days after their last visit. Under **Your account → Devices** they can sign out everywhere else, for example after losing a phone. Revoking somebody's access signs them out everywhere at once.

### Optional Google sign-in

Google signs in existing members only. The first administrator and invited people enroll with an emailed code first. After that:

- Choose **Sign in with Google** with the same email. Confirm the connection with an emailed code or your team password, depending on the methods your team allows. You can cancel and return to sign-in.
- You can also choose **Your account → Connect Google** while signed in. If you have not signed in with an enabled method in the last five minutes, confirm your account with your team password or a separate confirmation code. Review your email, then choose **Connect Google** and finish within five minutes of verification, or **Cancel** to keep your current sign-in. Once connected, sign in directly with Google.
- Before choosing Google alone, make sure members have connected their accounts. Otherwise an administrator needs to enable another method for them to confirm.

A public reader does not become a member by signing in with Google.

1. In Google Auth Platform create an OAuth client of type **Web application**. Register exactly `https://team.example.org/api/auth/callback/google`, replacing the origin with the exact `BETTER_AUTH_URL`. Do not add a trailing slash, wildcards, preview aliases or a JavaScript origin. Authorize the intended test users if the consent screen is in testing.
2. Set both **GOOGLE_CLIENT_ID** and **GOOGLE_CLIENT_SECRET** as secrets on the app Worker only. Never place either value in a browser bundle, a tracked file or logs. The callback is injected by the protocol plugin, so rebuild the site after upgrading the runtime. With either setting missing, the Google controls and endpoint are disabled.
3. Verify in isolation: enroll by code, sign out, then sign in with Google. Confirm a different account, a revoked member and a canceled prompt cannot start sessions. Removing the bindings disables new Google sign-ins without invalidating existing sessions or removing connections.

Only `openid` and `email` are requested. Sign-in checks both the previously connected Google subject and the verified team email, case-insensitively without removing dots or plus tags. No provider tokens are stored. Never log callback query strings. Google does not create team users, change roles or issue API grants.

### Account view contract

The server accepts `handle(request, env, route, views)`. Import `TeamViews`, `AccountProps`, `AccountSubmission` and `Identity` as types from `@takazudo/zudo-team-posts/server`. Supply either or both renderers in `Partial<TeamViews>`. Each returns a synchronous zudo-react node. The server wraps it in the private HTML document and owns authentication, POST handling, redirects and response headers.

- Without a `home` view, `/` is the team feed. A custom `home({ viewer, accountHref })` replaces it and runs only for an active member. Link to `accountHref` for account settings.
- `account({ viewer, members, invitations, mails, back, sent, feedback })` renders sign-in when `viewer` is null. Only an active admin receives roster rows with id, name, role and email. Use `/account?image=<id>` for an existing avatar. Mark profile and membership sections with `id="profile"` and `id="members"`. Keep `/account` as the canonical GET and POST target. Link directly to `/account#profile` for editing and `/account#members` for the roster. Use `/account?section=invitations#members` for invitation status. For administrators `mails` holds the starting language and, for each language, the subject and text of the invitation as it would be sent now; show its HTML with `<iframe sandbox="" src="/account?mail=ja">`.
- Without an `account` view, a member's `/account` has the same header and navigation as the other pages, and so does `/connections`. A custom `account` view is the whole page: the package adds no frame around it and allows it no scripts besides the theme script and the one that fills in an emailed code. Sign-in, codes and the app consent page have no navigation.
- Pass the sanitized `back` through the request and verification forms. Show a generic delivery notice for `sent`. On error, use the supplied message and target, focus an alert summary using `tabindex="-1" autofocus`, and link back to the relevant form. The code input needs `id="code"`. Do not echo codes or show membership hints to guests. Offer only the `methods` that are on, but always the code form, because invitations need it. `step` is `reset` when the page should set a new password, also for a signed-in member, whose `hasPassword` says whether there is one. `sessions` is the number of browsers in which the member is signed in, this one included. With more than one, offer a form with the action `logout-elsewhere`. After a wrong password the target is `#email`, and `email` holds the address that was typed, to keep it in the form. After an unsuitable new one the target is `#new-password`.
- `times` writes a time, given in seconds, in the zone of the reader, such as `times.sent(invitation.issued)`.
- For administrators `people` lists everyone with access, whichever list is shown. It is empty on a 409 response. `roleChanged` is one sentence to show after a role changed. The only administrator needs a form with the action `transfer` to hand over the role.
- `leaving` holds the member's address and the numbers of posts and drafts for a form with the action `leave`, which deletes the account. Show the address and let the member type it. The feedback target is `#delete-account`.

Submit same-origin, URL-encoded forms with an `action` field. Successful writes redirect with HTTP 303. Validation errors return 400, membership conflicts 409 and delivery failures 503. The public request action always returns the same redirect.

| Action | Fields and behavior |
| --- | --- |
| request | email and optional back |
| google | Optional safe back path; signed-out users when `google` is available |
| password | email, password and optional back, while passwords are on. A wrong address or password returns 401, too many tries 429. |
| reset-request | email and optional back, while passwords are on. Emails a code for a new password. Signed in, the code goes to the member's own address. |
| reset | code, the new password and optional back, while passwords are on. Signs the member in and ends their other sessions. |
| connect-google | Signed-in member only, when `google` is available and not connected |
| verify | code and optional back. All invalid, expired or consumed codes receive the same feedback. |
| profile | name trimmed to 1–80 characters, intro up to 400, avatar empty or pine, blue or plum. Applies only to the viewer. |
| invite | Admin only. One valid email up to 254 characters and optional `language`, `en` (default) or `ja`. New accounts enter as members. |
| resend, cancel | Admin only. Confirm the opaque invitation id and expected status. Resend takes the same optional `language`. A stale generation or an expired cancellation returns 409. |
| admin, member, revoked | Admin only. Supply the target id. Promotion is separate from profile editing and invitation. |
| transfer | Admin only. Supply the id of a member. They become administrator and the sender becomes a member, both or neither. |
| restore | Admin only. Supply the id of someone whose access was revoked. They return as a member and sign in again. |
| close | Admin only. Supply the host name of the site as `site`. Closes the team, see [Deleting the team](#deleting-the-team). |
| leave | Deletes the account of the signed-in member. Supply their own `id`, the `email` they typed and `posts`, `keep` or `delete`. A wrong address returns 400, the only administrator gets 403. Afterwards the browser is signed out and `/account` says so. |
| logout | No other fields. Returns to sign-in. |
| logout-elsewhere | No other fields. Ends all other sessions of the signed-in member. |

### Themes

The built-in look is zudo-doc's Graphite. The Graphite entry adds no colors of its own, so a host that sets `--zd-*` tokens keeps its look under it. The Appearance button in the header opens a panel at the side with zudo-doc's themes and a light, dark or system color mode. A visitor's choice stays in that browser's localStorage. A member's choice is saved on the account and follows them to every device. Without scripting, members change it under Your account. Nothing about it appears in an address. The page styled by the site password gate always uses the built-in look.

A theme brings its colors, its heading and text fonts and, for 21 of the 33, a background pattern or gradient. The pattern shows between the boxes; posts, forms, tables and dialogs stay on a plain surface. It is left out in print and with forced colors. Graphite has none of this.

The compiled `/team.css` names the theme fonts as `/team-fonts/*.woff2`, so a host serves that folder beside it. New installations copy it whenever they compile the stylesheet. An existing host adds this after its `zfb css` step and ignores `public/team-fonts/` in Git:

```js
cpSync(
  "node_modules/@takazudo/zudo-team-posts/team-fonts",
  "public/team-fonts",
  { recursive: true },
);
```

A browser downloads only the fonts of the theme that is on, and none for Graphite. They cover Latin letters; Japanese text uses the reader's own fonts. Without the folder everything still works in fallback fonts. All of them are under the SIL Open Font License; keep `OFL.txt` in the folder.

### Times

Pages show times in the reader's zone. The browser reports it in the cookie `tp-zone`. Until then the place that Cloudflare names for the request counts, and without that UTC. Mails, the tools for AI apps, Git copies and the last day of a deleted team use UTC, because more than one person reads them.

### Invitation feedback and host composition

The private mail service returns 2xx for accepted requests. Only a non-2xx with `X-Team-Posts-Handoff: rejected` confirms rejection before sending (HTTP 503, `feedback.code="rejected"`). A lost acknowledgement, transport exception or unmarked non-2xx leaves the handoff unconfirmed (HTTP 503, `feedback.code="delivery"`). Do not automatically retry. The code can still be redeemed until expiry or invalidation. An immediate retry during the one-minute cooldown sends no new request and returns 409 with `feedback.code="suppressed"`. Other ineligible invitations use the same message. Keep both alerts focused and link back to `#members`. For the successful 303 redirect, show the optional `invitationAccepted` notice only to administrators. The server sets a 30-second HttpOnly, SameSite=Strict notice cookie scoped to /account and clears it on the next account page. It contains no identity or code and indicates submission to the mail service. Inbox delivery still needs separate verification. Signed-out requests always use the generic redirect and notice.

The default TeamViews use Studio’s shared mark, portrait, icons and CSS. Both wrappers already receive them from `handle`. Keep `prerender = false` and leave readiness independent. The optional fourth argument is for server-only overrides. Never mount the preview editor on the authenticated forms.

Open Edit profile or Invite member with Enter. Escape and Cancel close without submitting and restore focus. Unsaved fields remain until navigation or reload. The profile dialog shows the current role and offers an avatar preset. Invitations always start as Member. Change roles separately from the roster.

To review locally, run `pnpm verify` with Chromium installed. Inspect `dist/evidence` for profile and invite captures, focused errors, and member and administrator states. For manual review run `pnpm db:migrate:local`, then `pnpm dev`. Use only the printed loopback address, `admin@example.test` and the synthetic code printed locally. Navigate from Your account to Edit profile or Invite member. The local fixture accepts only example.test mail and never forwards delivery.

Compile the shell styles into the existing same-origin `/team.css`. Use classes, server-rendered markup and guarded same-origin images. Keep the default deny policy, same-origin form and asset restrictions, frame protection and private response headers intact. Do not inject inline styles, scripts or serialized account data. If a future enhancement needs a new asset type, review that directive and its exact sources separately and test with the packaged Worker. Check keyboard recovery, native form submission, CSP violations and the public asset inventory before integration.

### Deleting the team

An administrator deletes the team in Team settings. The site closes at once: everybody else is signed out, apps and agents lose their connections, public reading ends, and invitations don't work. Visitors see the ordinary sign-in page. Administrators can sign in and reopen the team for 7 days and the rest of the last day (UTC). Reopening brings everything back except sessions and connected apps.

After that day the next request to the site erases all posts, people, settings and pictures before it is answered. Nothing is served from the old team any more, but until such a request arrives the data is still stored. To have it erased on time, request `/ready` after the last day. If a very large team needs more than one request, the site answers 503 until it is done.

To start again, set `BOOTSTRAP_EMAIL` and enroll the first administrator as on a new installation. Without it the site shows its sign-in page and lets nobody in, and `/ready` answers 503.

What the erasure can't reach:

- D1 Time Travel and exports still hold the old data until they expire or you delete them.
- Git repositories of the old team are deleted when somebody in the new team saves or opens a history. Without a new team, delete them in Cloudflare yourself.
- Objects in the bucket outside `articles/` are not touched.

Migration 0016 (combined up/down SHA-256 `293a4df3da79aa27c3e925077b73ab26fed25991de8d786377187a2e6d238c40`) is required. Reopen a closed team before you reverse it: its down migration forgets that the team was closed, and public reading stays off.

## Optional site password gate

A host can put the whole site behind one shared password, for example on a staging installation reviewed by people outside the team. Configure it in `cloudflare.config.ts` with `siteGate.type`:

| `siteGate.type` | Behavior |
| --- | --- |
| `off` (default) | Unchanged. Static files use the `ASSETS` binding and the platform serves them before the Worker. |
| `password` | Every request needs a site pass first. Static files move to the `SITE_ASSETS` binding and `runWorkerFirst` is on, so the runtime checks the pass before it serves `/team.css`, images, guest pages, account pages and REST. MCP clients connect with [OAuth instead](#mcp-behind-the-gate). |

Password mode needs four Worker bindings, all produced by the generated `cloudflare.config.ts`: `SITE_GATE` (text `password`), `SITE_PASSWORD` (Worker secret, at least 12 characters), `SITE_ASSETS` (static assets) and `SITE_GATE_LIMIT` (a Workers rate limit of 10 attempts per minute per client address, and of 160 for a whole IPv6 network; choose a namespace id that is unique in the account). Never put the password in the config, the repository, a URL or a log. If any binding is missing or unsafe, or an `ASSETS` binding is still present, the gate fails closed: pages answer 503 with a short notice, machine paths answer a JSON 503 and `/ready` returns 503.

What the password grants:

- Entry to the site and, at most, content already eligible for guest reading. Public reading is still a separate administrator decision, and turning it off removes every article and image at once.
- Never a member identity, management rights, drafts, writing, agent permissions, REST tokens or MCP access. Members still sign in with their own code or Google account after passing the gate. A member session without a site pass is still stopped at the gate.

The pass is an `HttpOnly`, `SameSite=Lax`, host-only cookie named `__Host-tp-site-gate` (`tp-site-gate` on the plain-HTTP loopback preview). It lasts 12 hours, is bound to the password and the canonical origin, and becomes invalid when `SITE_PASSWORD` changes or when presented to another environment. The pass is a bearer value: **Lock site** removes it from that browser only and cannot revoke a copy taken elsewhere before its 12-hour expiry. To revoke every outstanding pass at once, rotate `SITE_PASSWORD`. Gate responses and every gated response are `private, no-store` with `Vary: Cookie`, with two exceptions. A browser may keep the app's own scripts, stylesheets and font, because their address changes with their content. It may also keep the images of a page, but has to ask each time before it shows them.

Apart from the [MCP flow](#mcp-behind-the-gate), only four paths answer without a pass: the form at `/__site-gate` (GET shows it, POST checks the password), its stylesheet `/team.css`, the adaptive `/favicon.svg`, and `/ready`, which reports readiness only. `POST /__site-gate/logout` clears the pass; signed-in or not, Your account shows **Lock site** while the gate is on. Login and logout accept only same-origin form posts, and the return address is limited to a path on the same site. Browsers asking for HTML receive the form with status 401; REST, image and other non-HTML requests receive `401 {"error":"site_password_required"}` and never interactive HTML. Requests for any other host name, such as `workers.dev`, receive 403.

Google sign-in keeps working because the Lax pass accompanies the top-level callback navigation. Custom host pages that do not go through `handle` or `handleProtocol` must wrap their response with `siteGate(request, env, next)` from `@takazudo/zudo-team-posts/server`, also without a site password: it closes them when the team is deleted. Prefer keeping all routes on the runtime wrappers.

### MCP behind the gate

An MCP client cannot type a shared password, so its connection is protected by OAuth instead. These exact requests skip the site pass, and nothing under or beside them does:

| Request | What still protects it |
| --- | --- |
| `/api/mcp` | A valid, unexpired, unrevoked MCP token on every call, then the scope of each tool. Cookies are ignored. |
| `GET /.well-known/oauth-protected-resource/api/mcp` and `GET /.well-known/oauth-authorization-server` | Public metadata only. |
| `GET` and `POST /oauth/authorize` when `resource` is this site's `/api/mcp` | A registered client, exact callback, PKCE, then the member's own sign-in and consent. |
| `POST /oauth/token` | A one-time code with its PKCE verifier, or a refresh token. Requests for the REST resource still need the pass. |

A member without a site pass signs in with an email code on the authorization page itself. With passwords on, it takes those too. It accepts existing members only: invitations, first enrollment, new passwords and Google sign-in stay on Your account, behind the password. Code requests and attempts there are limited by `SITE_GATE_LIMIT`, 10 per minute per client address, counted apart from password attempts. A code request always takes at least two seconds, so its timing does not reveal which addresses are members. The member session it creates does not open any other page without the site password. `/connections` also stays behind the password, so a member needs the password to revoke a connection. Otherwise the app can renew its access for 30 days after approval. To stop it from outside, remove the client from `AGENT_CLIENTS` or revoke the member. Register each client in `AGENT_CLIENTS` as described in [Connect a zudo-team-posts client](agent-protocol.md). With the default empty list no client can connect.

For a local check, set `type: "password"`, add `SITE_PASSWORD=` with a synthetic value of at least 12 characters to `.dev.vars`, then rebuild and preview. `node --test tests/mcp-gate.test.mjs` covers the MCP flow. The workspace test `node --test tests/site-gate.test.mjs` covers disabled mode, correct and incorrect passwords, the missing secret, expiry, rotation, logout, redirects, assets, images and caching.

## Saved versions in Git

Every installation needs a namespace in [Cloudflare Artifacts](https://developers.cloudflare.com/artifacts/). Every post has a private Git repository there, and a version is saved once its commit is in it. Without the namespace nothing can be saved. [Editing history](history.md#git-history-in-cloudflare-artifacts) says what a commit holds, what never leaves the database and who has access.

1. Choose a namespace, and a separate one for every environment. Artifacts creates it with the first repository. Create it yourself beforehand if the data has to stay in one jurisdiction.
2. Give the Worker two bindings: `ARTIFACTS`, the Artifacts binding, and `ARTIFACTS_NAMESPACE`, a text binding with the name of the same namespace. `/ready` answers 503 without them. A project made with a version before 0.18.0 also needs the `local.mjs` of a newly generated project, because its own refuses these bindings.
3. Give the credential that deploys the Worker the right **Account → Artifacts → Write**.
4. Use the exact text of `routeSource("home")` for `pages/index.tsx` and of `gitRouteSource` for `pages/git.tsx`, both from `@takazudo/zudo-team-posts/routes`. New projects have them, and `npm run routes:check` compares them.

Saving takes about half a second longer than the database alone. Versions from before Git was needed are copied after the response when somebody opens the editor, a post's History or Team settings. This takes several such visits. A host with its own Worker entry can also call `scheduledGitDelivery(env)` from a `scheduled` handler, so that copying goes on, and Saves that were cut off are finished, while nobody is there.

**Team settings → Saved versions** shows administrators how many versions are in Git and checked. Each one is read back and compared with the database. A problem is shown there with the id of the post, and is tried again after a while or with **Try again**.

`pages/git.tsx` serves a read token for `git clone` (`POST /git?action=access&id=<post>`) and single versions as a ZIP (`GET /git?action=export&id=<post>&version=<n>`). Only the owner of the post and its co-editors can use it, signed in as people. A member gets 5 tokens per repository every 10 minutes. The site gate applies.

The repository of a deleted post is deleted too, the next time copying runs. When a member deletes their account, that also happens to the repositories of kept posts without a co-editor. Copies that people downloaded or cloned stay with them.

**After restoring the database to an earlier point**, Git has versions that the database lost. The app doesn't notice it by itself: Team settings lists a post only once somebody tried to save it, and saving stops for that post. The last step [below](#backups) brings the versions of all posts back. Unsaved text, comments, publication and the list of images are only as new as the restored database, so an image that was uploaded later has to be uploaded again.

### Backups

The data of an installation is in three places. A backup needs all three, in this order, so that everything the database mentions is in the other two:

1. **D1** has members, unsaved text, comments, publication and the list of versions. Time Travel goes back 30 days on a paid plan and 7 days on a free one. For anything longer, export it: `npx wrangler d1 export <database> --remote --output=team-posts.sql`. Other requests wait while an export runs.
2. **R2** has the images. Copy the whole bucket, for example with [rclone](https://developers.cloudflare.com/r2/examples/rclone/).
3. **Artifacts** has the text of every version. Clone each repository of the namespace: list them with `cf artifacts namespaces repos list --namespace <namespace>` (50 at a time; go on with `--cursor`), create a read token for each with `cf artifacts namespaces tokens create <namespace> --repo <name> --scope read --ttl 3600`, and run `git -c http.extraHeader="Authorization: Bearer <token>" clone --mirror <remote>`.

These copies hold unpublished posts and personal data. Keep them private, and delete them when somebody who deleted their account must be gone from backups too.

To restore, stop writing first and try it on separate resources. **Before importing an export**, read “Check saved text before importing an export” below. The export can change code samples that contain both real line breaks and literal `\n` escapes.

1. Restore the database. **Time Travel** is the exact way as long as it reaches back far enough. An export goes into an empty database in two steps, because D1 refuses SQL statements over 100,000 bytes and a long post makes one: download [split-export.mjs](https://github.com/Takazudo/zudo-team-posts/blob/main/ops/split-export.mjs), run `node split-export.mjs team-posts.sql > restore.sql` with Node 24 or newer, and then `npx wrangler d1 execute <database> --remote --file=restore.sql`.
2. Put back missing images.
3. Put back missing repositories. For each, create it under its old name with `cf artifacts namespaces repos create <namespace> --name <name>`, create a token as above but with `--scope write`, and push the clone with `git -c http.extraHeader="Authorization: Bearer <token>" push --mirror <remote>`.
4. Deploy the app version that fits the migrations in that database.
5. Bring back the versions that are only in Git, before people write again. Open **Team settings → Saved versions**, and choose **Copy now** until every version in the database is in Git. Then have every post compared with Git: run `UPDATE tp_repositories SET problem='diverged' WHERE problem IS NULL` with `cf d1 query <database-id> --sql "…"`, and choose **Try again** until no post is listed.

#### Check saved text before importing an export

An export can turn a literal `\n` into a line break when the same field also contains a real line break. The same applies to `\r` and carriage returns. For example, a code sample inside a post can change. **Try again** brings back missing versions. It can find the expected Git commit even when the text of an existing version changed in the export.

With migration 0019 or later and the local Git mirrors, use this in place of the first step’s split command. Keep each bare mirror under its original repository name with the `.git` suffix in `mirrors/`. Use only a trusted export and mirrors from the same installation. Write to a new file.

```sh
node split-export.mjs team-posts.sql --with-git ./mirrors > checked-restore.sql
```

The command checks every saved version whose text is in D1, including the latest and published versions. It reads the recorded commit of each version and verifies the article checksum, title, summary, topic and final newline marker. It corrects body text only when the change is explained by the export.

The editor opens your own working copy first. The command also corrects it when the Save receipt confirms that exact revision. A later edit can look identical in the export. If the command reports similar drafts left unchanged, compare the editor with History before saving again.

Check the exit status and the counts before importing `checked-restore.sql` into an empty database. If a copy is missing or unverified, the checksum differs, or another change is found, stop and check the backup. Never import output from a failed command. Versions stored only in Git still need their repositories. Unsaved text and comments have no Git copy and can still be affected. Prefer Time Travel while it reaches back far enough.

A post that was created after the backup isn't in the database, so its repository stays without a post. One that was never saved until then is listed once somebody tries to save it.

### Make the database smaller

Two kinds of old data are no longer needed once every version is in Git: autosaves from before 0.19, and the text of old versions. Nothing removes them by itself. An operator decides it, and runs the SQL below with `cf d1 query <database-id> --sql "…"`.

Make a [backup](#backups) first, and check in Team settings that all versions are in Git without a problem. **Removed autosaves can't be brought back** other than from that backup.

| Step | SQL |
| --- | --- |
| Count old autosaves | `SELECT count(*), sum(bytes) FROM tp_old_autosaves` |
| Delete them | `DELETE FROM tp_saves WHERE id IN (SELECT id FROM tp_old_autosaves)` |
| Count the texts of old versions | `SELECT count(*), sum(bytes) FROM tp_old_texts` |
| Remove them from the database | `UPDATE tp_versions SET body='',in_git=1 WHERE seq IN (SELECT seq FROM tp_old_texts)` |

The two views list only what may go. An autosave stays while somebody has unsaved text for the post and the autosave is newer than the last change that was saved. A text stays while it is the newest or the published version, isn't in Git and checked, or Slack is still to quote it. The database refuses to change any other version.

On a large installation, add `LIMIT 1000` inside the brackets and repeat the command until it changes nothing.

Afterwards History reads those texts from Git, which takes a moment longer. When Git doesn't answer, History says so, and everything else goes on. From then on the repositories are the only place with those texts, so back them up. Deleting an account first brings back the texts of posts that stay, and is refused while Git doesn't answer.

**To bring the texts back**, run `INSERT OR IGNORE INTO tp_text_return VALUES(1)`. The app copies them from Git after its responses, or in `scheduledGitDelivery`. It is done when `SELECT count(*) FROM tp_versions WHERE in_git=1` answers 0. Then the app takes that row out of `tp_text_return` again, and until then no text can be removed. When Git gives nothing back, the app tries again after 15 minutes. To stop earlier, run `DELETE FROM tp_text_return`.

### Upgrade from 0.20

Apply migration 0020 (combined up/down SHA-256 `241904947fac288379be5d6cb89c6058adc76f8b1ee426a3613e2a45045dad85`) and deploy the app. The migration only adds indexes, so the site works in between, and 0.20 works with them too. To go back to a version before 0.20, apply the down migration 0020 first: the one of 0018 is refused while the indexes exist.

Pages and autosaves then read far fewer rows. This matters most on Cloudflare's free plan: once the [daily limit of D1](https://developers.cloudflare.com/d1/platform/pricing/) is used up, the site doesn't work until midnight UTC.

### Upgrade from 0.19

Apply migration 0019 (combined up/down SHA-256 `13eb78352ab1f8e329e6c2cdfa6ac228136d366d2a09253b7054e7e79c7715b3`) and deploy the app right after it. In between, deleting an account or the whole team fails without deleting anything. The migration removes the unused queue of the optional Git copies, and prepares the commands above. It deletes no autosave and no text.

To go back, bring all texts back first, as above. Then apply the down migration 0019 and deploy the earlier app. The down migration fails, and changes nothing, while a text is only in Git. The queue comes back empty.

### Upgrade from 0.18

Apply migration 0018 (combined up/down SHA-256 `9a4b92abc7d3991418c0ea98322b95206ea38294e2768fab0d40e97cb6950cfd`) and deploy the app right after it. In between, the earlier app can't back up what people type. An editor that stays open during the update keeps its text and can save, but **Update** fails there until the page is reloaded. You don't have to wait until every old version is copied. [Editing history](history.md#upgrade-and-rollback) explains what happens to drafts, and how to go back.

### Upgrade from optional Git history

Copying used to be optional and per post. From migration 0017 (combined up/down SHA-256 `8f7ce822d37f4759e89460ee6941719ec80c41ec2a7822b7de14f2aced15d9d6`) it covers every post and all of its versions.

- A post that had a repository gets a new one, because the old one can lack versions. The old repository stays as it is, and nothing reads it any more.
- `@takazudo/zudo-artifacts-store` is a dependency of the runtime now. Remove it from the host's own dependencies.
- The switches on the History page are gone.
- Changing who may edit a post no longer adds a version.

Going back to the earlier version is possible: apply the down migration 0017 and deploy the earlier app. No version is lost, and the repositories stay in Artifacts. Posts that had optional copies go on with their old repositories. Versions saved in the meantime are missing there.

## Optional guest reader

Apply the complete [migration sequence](article-contract.md) and verify /ready before serving traffic. Preserve the runtime routes plugin and its matching protocol.tsx wrapper in every host. Forward the original request and bindings to handleProtocol. Keep prerender disabled. The only guest reader paths are `/public`, `/public/articles/[slug]` and `/public/images/[slug]/[asset]`. Match both GET and HEAD. Leave the signed-in home, account, private asset and agent routes under their existing guards.

Use the canonical origin and primary D1 reads for every request. Bypass host, CDN and service-worker caches on these paths, including redirects and errors. Preserve the Cache-Control, Vary and CSP headers. Never map an R2 bucket to a public origin or publish static copies. Each image URL requires public reading to be on and an exact reference from the published version. Do not rewrite an unavailable URL to another article.

An administrator opens Team settings → Public reading, confirms that anyone can read every published post, and turns it on. Links to posts and to the feed that members copy from the address bar then open for guests too. Verify `/`, an article and an image signed out. Turn public reading off and fetch those URLs again. The article and image should return 404, and `/` should ask for sign-in. Use synthetic data in a disposable local host for this rehearsal.

### Admin invitation lifecycle

Choose the email language in the dialog and check the email under it before sending. The next invitation starts with the language used last.

From Manage members, open Invitations to filter the latest invitation per address. Invitation codes expire after 7 days. **View email** shows the mail as it was sent. Resend issues a new code and invalidates every other outstanding invitation for the address. Cancel removes outstanding codes immediately. Wait 60 seconds between sends, including after cancellation or a failed handoff. An uncertain handoff may still result in a usable code. Check the current status before explicitly resending. The service never retries automatically. Provider acceptance does not confirm inbox delivery. Only redemption and enrollment mark an invitation Accepted. New users enter as members.

Migration 0007 (combined up/down SHA-256 `80822ae95406bd41e6c884db49a832b4161f844a18a3921240635ece0f03bf96`) projects existing invitation codes into one row per recipient. Historic handoff is unknown. Overlapping old codes keep their own deadlines until one is redeemed or the group is replaced or cancelled. Status rows disappear after 30 days from issuance and are pruned on the next invitation. The separate authentication ledger and membership audit are unchanged. Stop writers before reversing 0007. Its down migration discards status and handoff metadata, preserves live codes and cannot restore deleted codes. Reapplying starts historical handoff at unknown again. Do not restore an older database snapshot over current cancellation state.

Migration 0013 (combined up/down SHA-256 `987135dda28e2bdd44ed875d4e78f9fe8d7952d75b9aff3001d1740838449353`) adds the language, subject, text and HTML of the sent email to `tp_invitations`, and records the sending time directly so that invitations can work for longer than other codes. Existing invitations keep their end time and have no email to view. Its down migration discards the stored emails and keeps the invitations.

Migration 0014 (combined up/down SHA-256 `76f0f4822672f84ddabb60ce86b4da1c85391870f39fa83660b3d5a947432626`) adds the sign-in methods and the recent password attempts. Its down migration forgets the choice of methods. Passwords stay stored, and work again when it is reapplied.

### Deleted posts and accounts

Authors delete their own posts, in My posts or in the editor. Members delete their own comments, and administrators any comment. A collection can be renamed and deleted by its owner only, on its page, and the posts in it stay. The table `tp_audit` notes who deleted a post or somebody else's comment, and when, without the title or text.

Members delete their own account at the end of Your account. Nobody can undo it, and administrators can't do it for somebody else. Kept posts and comments show "Former member", which nobody can choose as a display name. What people wrote inside a post or comment is not changed, so a name in the text stays.

Administrators can edit, unpublish or delete the published posts that stay. "Edit" on such a post makes the administrator a co-editor for good, who sees all its versions, also those that were never published. What somebody else typed since the last Save stays private. "Move to draft" in the editor unpublishes it. An unpublished post is open only to its co-editors. If the only one loses access, restore that member to get to the post; if they delete their account, the post goes too. Drafts that a deleted member shared stay with their co-editors, and administrators can't open them.

Backups are not touched: D1 Time Travel and exports made before still hold deleted posts and the data of deleted people until they expire or you delete them. After restoring an older copy of the database, delete the post or account again.

Migration 0015 (combined up/down SHA-256 `872b4870936557660eba2891bfa01aa70f7a251262eb0137b02ee698b162ca53`) is required. It lets a deletion, and nothing else, remove stored versions. Its down migration keeps deleted accounts deleted, but shows them as "Former member" under Revoked.
