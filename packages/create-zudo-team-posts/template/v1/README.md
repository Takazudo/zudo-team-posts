# __team_name__

Private single-team preview for Linux x64 and Node 26.15.0. The build also needs pnpm on PATH, even if you use npm: run `npm install -g pnpm` if `pnpm --version` fails. Start with the [zudo-team-posts setup overview](https://github.com/Takazudo/zudo-team-posts/blob/main/docs/setup.md). If you skipped installation, run npm install or pnpm install first. Use the same manager to run scripts.

```sh
npm run setup:local
npm run db:migrate:local
npm run typecheck
npm run dev
```

Setup creates a random BETTER_AUTH_SECRET in ignored .dev.vars with owner-only permissions. Keep this key stable. Changing it signs everyone out. Database and object storage live under .local/state. Never commit these files.

Open the printed loopback URL. BETTER_AUTH_URL is set to this exact origin. While public reading is off, anonymous HTML requests redirect to /account and API requests receive 401. After migration /ready returns 204. Sign in as admin@example.test (the local BOOTSTRAP_EMAIL) with the single-use code from the terminal. Invite another synthetic @example.test address and verify its code in a separate browser profile. MAIL is a local in-memory service. Only synthetic codes print and no mail is sent. Keep the terminal private, stop with Ctrl+C and never expose this preview publicly.

## Own your host

Keep your private package manifest and lockfile, pnpm-workspace.yaml, bindings.ts, cloudflare.config.ts, zfb.config.ts, app.css, pages and local.mjs under version control. The default home, ready and account wrappers pass requests to the runtime. For custom rendering, supply HostViews from bindings.ts as the fourth argument to handle. Keep authorization and form handling in the runtime. Replace branding in app.css. Build with `npm run build` and start that packaged Worker with `npm run preview`. Public assets are the compiled CSS, the route manifest, `favicon.svg` and `img/social-card.png`.

Back up .local/state with the Worker stopped before upgrading. Pin the reviewed runtime version and inspect changes to its SQL and exported route source. Run `npm run routes:check` for a read-only comparison and reconcile changed wrappers manually. The runtime package lists its migrations in order (`@takazudo/zudo-team-posts/migrations`) and local.mjs applies that list, so new ones need no edit. Run `npm run db:migrate:local` twice. An applied step must retain its original checksum. Use `npm run db:rollback:local` only on a disposable local preview with the Worker stopped and a separately verified backup. It reverses every migration and erases Git delivery records, working drafts, checkpoints, publication history, comments, notifications, connections, articles, local accounts, invitations, audit history and sessions. Never run the full rollback on hosted data. Restore the backup if a rehearsal fails. Repeat type checking, build and preview before accepting an upgrade.

## Connected apps

Keep protocol.tsx and the runtime routes plugin in zfb.config.ts together. They serve OAuth discovery, consent, /connections, /api/v1 and /api/mcp. No client is registered by default. For a local test add one line to .dev.vars and restart the preview.

```text
AGENT_CLIENTS=[{"id":"notes","redirect":"https://client.example.test/callback","scopes":["read"]}]
```

Use a separate registration for each approved integration. See the [protocol guide](https://github.com/Takazudo/zudo-team-posts/blob/main/docs/agent-protocol.md). Review or revoke access under Personal settings → Manage connected apps.

## Remote environments

This project supplies local placeholders for DB, MEDIA and ASSETS. Isolated staging must use its own database, storage, origins and access controls with a dedicated signing secret, canonical URL, controlled bootstrap and private MAIL service. Production requires a separate review, resources, secrets and operator approval. Never copy local configuration, cookies or data to either environment. No deployment script is included.

Public reading starts off. Keep migrations 0006 and 0010 and the runtime routes plugin together. Serve /public, /public/articles/[slug] and /public/images/[slug]/[asset] dynamically with fresh D1 reads on GET and HEAD. Preserve no-store, bypass shared caches, keep R2 private and leave member guards in place. In Team settings, an admin can let anyone read every published post. While it is off, signed-out visitors see only a sign-in page.

## Optional site password gate

`cloudflare.config.ts` declares `siteGate.type`, `off` by default. Set it to `password` to require one shared password before any page, image, REST call or static file. MCP clients registered in `AGENT_CLIENTS` connect with OAuth and each member’s own sign-in instead. Password mode moves static files to `SITE_ASSETS`, runs the Worker first and needs the `SITE_PASSWORD` Worker secret (12+ characters) plus the `SITE_GATE_LIMIT` rate limit namespace. For a local check add a synthetic `SITE_PASSWORD=` line to `.dev.vars`, then rebuild and preview. Without it the preview stays closed. The password opens the site and guest-eligible content only. Members still sign in. See the [password gate guide](https://github.com/Takazudo/zudo-team-posts/blob/main/docs/setup.md#optional-site-password-gate).

When upgrading a project generated by 0.1.0, the runtime keeps the gate off. To opt in, copy the new `cloudflare.config.ts` gate block and `local.mjs` from this template version and review the diff.

## Template attribution

Keep TEMPLATE-LICENSE.txt with substantial copies of the original template. Your project stays private. Choose terms for your own work separately. Preserve the runtime and dependency notices when redistributing their code or assets.
