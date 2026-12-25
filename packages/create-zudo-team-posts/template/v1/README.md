# __team_name__

A private team blog made with [zudo-team-posts](https://github.com/Takazudo/zudo-team-posts). This project runs on your computer as it is. Putting it online is a separate step.

It needs Linux x64, Node 26.15.0 or later, Git 2.32 or newer, which keeps the versions of your posts, and pnpm. The build uses pnpm even in an npm project; `npm install -g pnpm` installs it. The [setup overview](https://github.com/Takazudo/zudo-team-posts/blob/main/docs/setup.md) explains every option.

## Start

If you skipped installation, run `npm install` or `pnpm install` first. Use the same manager for the scripts.

```sh
npm run setup:local
npm run db:migrate:local
npm run typecheck
npm run dev
```

1. Open the printed address. `/ready` answers 204 when the database is ready.
2. Sign in as admin@example.test, the local BOOTSTRAP_EMAIL, with the single-use code from the terminal.
3. To try a second member, invite another @example.test address and enter its code in a separate browser profile.

No mail is sent: codes are printed in the terminal, only for synthetic @example.test addresses. Keep the terminal private, stop with Ctrl+C and never expose this preview publicly.

## Files to keep and files to keep out

Keep these under version control: the package manifest and lockfile, pnpm-workspace.yaml, bindings.ts, cloudflare.config.ts, zfb.config.ts, app.css, protocol.tsx, pages and local.mjs.

Never commit these:

- `.dev.vars` holds BETTER_AUTH_SECRET, which `setup:local` creates. Changing it signs everyone out.
- `.local/state` holds the local database, images and Git repositories.

## Change the look and the pages

Replace branding in app.css. For custom rendering, supply HostViews from bindings.ts as the fourth argument to `handle`. Leave authorization and form handling to the runtime.

`npm run build` builds the Worker and `npm run preview` starts that build. Its public files are the compiled CSS and its fonts, the route manifest, `favicon.svg` and `img/social-card.png`.

## Back up and upgrade

1. Stop the Worker and back up `.local/state`.
2. Pin the new runtime version. Read its changelog and the changes to its SQL and route source.
3. Run `npm run routes:check`. It only compares. Update changed route files by hand. Compare `local.mjs` and `cloudflare.config.ts` with those of a newly generated project, and take over what is new.
4. New migrations need no edit: local.mjs applies the list of the runtime package, `@takazudo/zudo-team-posts/migrations`. An applied migration must keep its original checksum.
5. Run `npm run db:migrate:local` twice. The second run must change nothing.
6. Repeat type checking, build and preview. If anything fails, restore the backup.

`npm run db:rollback:local` is only for a disposable local preview, with the Worker stopped and a backup you have checked. It reverses every migration and erases everything: articles, drafts, history, comments, notifications, records of the Git copies, connections, accounts, invitations, audit history and sessions. Never run the full rollback on hosted data.

## Connect apps

Keep protocol.tsx and the runtime routes plugin in zfb.config.ts together. They serve OAuth, `/connections`, `/api/v1` and `/api/mcp`. No client is registered by default. For a local test add one line to `.dev.vars` and restart the preview.

```text
AGENT_CLIENTS=[{"id":"notes","redirect":"https://client.example.test/callback","scopes":["read"]}]
```

Register each integration separately. See the [protocol guide](https://github.com/Takazudo/zudo-team-posts/blob/main/docs/agent-protocol.md). Members review and revoke access under Your account → Manage connected apps.

## Put it online

No deployment script is included, and DB, MEDIA, ARTIFACTS and ASSETS here are local placeholders. Follow the [Cloudflare setup](https://github.com/Takazudo/zudo-team-posts/blob/main/docs/cloudflare.md). Staging and production each need their own database, storage, Artifacts namespace, address, signing secret, first administrator and private MAIL service. Never copy local configuration, cookies or data to them.

## Public reading

It starts off, and signed-out visitors see only a sign-in page. In Team settings, an administrator can let anyone read every published post.

Serve /public, /public/articles/[slug] and /public/images/[slug]/[asset] dynamically with fresh D1 reads on GET and HEAD. Keep the `Cache-Control` and `Vary` headers, bypass shared caches and keep R2 private. Otherwise pages and images stay readable after public reading is turned off.

## Site password

Set `siteGate.type` in `cloudflare.config.ts` to `password` to ask for one shared password before any page, image, REST call or static file. The password opens the site and what guests may read. Members still sign in, and MCP clients in `AGENT_CLIENTS` connect with OAuth instead.

It needs the `SITE_PASSWORD` Worker secret (12 or more characters) and the `SITE_GATE_LIMIT` rate limit namespace. Without them the site stays closed. For a local check add a synthetic `SITE_PASSWORD=` line to `.dev.vars`, then rebuild and preview. See the [password gate guide](https://github.com/Takazudo/zudo-team-posts/blob/main/docs/setup.md#optional-site-password-gate).

A project generated by 0.1.0 keeps the password off after an upgrade. To use it, copy the gate block of `cloudflare.config.ts` and `local.mjs` from a newly generated project and review the diff.

## License

Choose the terms for your own work. Keep TEMPLATE-LICENSE.txt with substantial copies of the original template, and the notices of the runtime and dependencies when you redistribute their code or assets.
