# Public documentation and styleguide sites

Every push to `main` deploys two assets-only Workers. They have no script, binding, database, bucket or mail access, and they share nothing with an app installation.

| Site | Built by | Config |
| --- | --- | --- |
| Documentation | `pnpm run docs` | [docs/cloudflare.config.ts](docs/cloudflare.config.ts) |
| Styleguide | `pnpm build`, then `pnpm run catalog` | [styleguide/cloudflare.config.ts](styleguide/cloudflare.config.ts) |

## What is published

Only the pages listed in `scripts/docs.mjs` and the synthetic stories in `scripts/catalog.mjs`. `pnpm run sites` refuses an unexpected file, a dead internal link, an unlisted external host, a link into `ops/` and an address outside the example domains. Links to unpublished Markdown become plain text. Wrap maintainer notes in `<!-- site:omit -->` and `<!-- /site:omit -->` to keep them in the repository only.

Story links point to routes of an installed app, so in the styleguide they open its 404 page.

## Check locally

```sh
pnpm build && pnpm run docs && pnpm run catalog
pnpm run sites
pnpm run sites:browser
```

The browser check serves the packaged files as Cloudflare does and opens both sites at 1440 and 390 px in light and dark. Captures go to `dist/evidence/sites`.

## Deployment

`.github/workflows/deploy-sites.yml` builds without credentials, records the archive's SHA-256, and uploads exactly that archive in a separate job. Only the deploy step receives the credentials, which can edit these two Workers and nothing else. The workflow runs on pushes to `main` only. A last job opens both live sites without credentials and requires `/version.json` to name the deployed commit.

An operator created the two Workers and attached their domains once. Deploys never create Workers, domains or routes. To retry, re-run the workflow run of the current `main` commit. Runs of older commits deploy nothing.
