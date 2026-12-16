# __team_name__

Private single-team preview for Linux x64 and Node 26.15.0. Start with the [Team Posts setup overview](https://github.com/Takazudo/zudo-team-posts/blob/main/docs/setup.md). If you skipped installation, run npm install or pnpm install first. Use the same manager to run scripts.

```sh
npm run setup:local
npm run db:migrate:local
npm run typecheck
npm run dev
```

Setup creates a random local-only placeholder in ignored .dev.vars with owner-only permissions. The preview runtime does not use it for login. Database and object storage live under .local/state. Never commit these files. No external mail or Slack transport is configured. The local delivery adapter keeps messages in memory.

Open the printed loopback URL. A guest gets an empty 401 and /ready returns 204 after migration. Stop with Ctrl+C. For a synthetic member start with `npm run dev:seed` and set the printed temporary preview cookie in browser storage at path /. Delete it afterward and keep it out of logs. This fixture expires after 15 minutes. First-admin enrollment is pending the membership runtime. Never expose this preview publicly.

## Own your host

Keep your private package manifest and lockfile, bindings.ts, cloudflare.config.ts, zfb.config.ts, app.css, pages and local.mjs under version control. Replace branding in app.css. Build with `npm run build` and start that packaged Worker with `npm run preview`. Only static CSS and the route manifest belong in public assets.

Back up .local/state with the Worker stopped before upgrading. Pin the reviewed runtime version and inspect changes to its SQL and exported route source. Run `npm run routes:check` for a read-only comparison and reconcile changed wrappers manually. Register new numbered migration pairs in local.mjs in order. Run `npm run db:migrate:local` twice. An applied step must retain its original checksum. The preview rollback script `npm run db:rollback:local` drops local sessions. Restore the backup if a rehearsal fails. Repeat type checking, build and preview before accepting an upgrade.

## Remote environments

This project supplies local placeholders for DB, MEDIA and ASSETS. Isolated staging must use its own database, storage, origins and access controls after real membership is integrated. Production requires a separate review, resources, secrets and operator approval. Never copy local configuration, cookies or data to either environment. No deployment script is included.
