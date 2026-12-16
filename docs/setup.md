# Run a private example locally

Use Linux x64, Node 26.15.0 and pnpm 10.32.1. From a clean checkout run the following commands. No Cloudflare account, credentials, mail server or Slack workspace is needed.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm db:migrate:local
pnpm dev --seed
```

Open the printed loopback address. A fresh browser gets an empty 401. In the browser storage inspector add the printed temporary cookie on that host with path `/`. Reload to see the synthetic member and open **Session details** with Enter or a click. The preview session expires in 15 minutes. Remove the cookie afterward. Leave off `--seed` to start without creating a session. Keep the local cookie out of logs and issues.

Open `/ready` for a bodyless 204 after migration. A missing schema or unavailable binding yields 503. Stop the server before changing the local database. Run `pnpm db:rollback:local` to drop only the local preview sessions, then `pnpm db:migrate:local` to recreate the table. The server and these commands use the same ignored `.local/state` directory. Tests use temporary storage.

## Verify the package

```sh
pnpm exec playwright install --with-deps chromium
pnpm verify
```

The Linux job runs lint, runtime compilation, route drift checks, example and adapter packaging, host type checking, specs, catalog, unit and workerd tests, the CSS and public asset audit, a fresh npm consumer, the Cloudflare dry run and Chromium. For an installed Chromium set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable. On managed workstations run the suite through the shared heavy test guard.

- `pnpm run docs` builds the zudo-doc navigation and installation page under `dist/docs`.
- `pnpm catalog` after the example build generates the zudo-sg registry and independent HTML stories under `dist/catalog`. This fixture panel has no product screen equivalent. Its story defines the expected appearance. The Worker must match in both modes, without clipping, with a keyboard-accessible disclosure.
- `pnpm boundary` permits only the route manifest and compiled stylesheet as public assets. It installs a runtime tarball with its public peer in a temporary project outside the checkout and loads the exports there.
- `pnpm dry-run` reads only the prebuilt preview with the Cloudflare CLI. The example has no deployment workflow or target IDs. Never provision the example or expose its session mechanism to a real team.

## Toolchain

The npm manifests for ZFB, zudo-doc and zudo-sg intersect at Node 26.15.0. Recheck with `npm view @takazudo/zudo-doc@17.0.2 engines peerDependencies` and `npm view @takazudo/zudo-sg@0.15.1 engines peerDependencies` before upgrading.

| Layer | Tested pins |
| --- | --- |
| ZFB, runtime, Cloudflare adapter, MD Wasm | 9.1.0 |
| zudo-react and zudo-wind | ZFB 9.1.0 JSX/server exports and CSS compiler |
| zudo-doc, zudo-sg, zdtp | 17.0.2, 0.15.1, 0.11.2 |
| cf, Miniflare, Worker types | 1.1.0, 5.20261210.0, 4.20260702.1 |
| TypeScript, Playwright | 5.9.3, 1.58.2 |

## Contracts and ownership

| Surface | Owner and rule |
| --- | --- |
| Root manifests, lockfile, CI, runtime exports and route map | F1 until handoff. Coordinate one writer with the integration owner afterward. |
| GET / and GET /ready | F1 fixture and readiness. I1 replaces preview sessions with real membership. U1 owns the product shell. Use literal SSR flags and private, no-store responses. |
| Migrations | F1 reserves 0001 for preview only. I1 owns auth next. P1 coordinates subsequent domain allocations. Add new numbered up/down pairs and register each step in order. Keep released files immutable. Apply SQL and its ledger entry in a D1 batch. Check both directions against the recorded checksum before repeating or undoing. |
| Data and integration routes | Reserve articles and private media for P1, editor for W1, REST and MCP for A1, Slack for S1. Keep credentials and server dependencies outside browser exports. |
| Installation | N1 owns the initializer and generated host. M1 owns isolated bindings. M2 adds a verified operator guide here. Only the runtime and eventual initializer are candidates for publication. The initializer stays private until implemented. |

The browser entry exports TeamPanel. Use `/server` for request handling, `/routes` for route source, `/panel.css` for styling and `/migrations/*` for SQL. After compilation `node scripts/routes.mjs` verifies generated wrappers. Use `--create` only for a new host with no wrappers. It refuses overwrites. Review changes manually before updating existing pages.

| Binding | Type | Purpose |
| --- | --- | --- |
| DB | D1Database | Local schema ledger and temporary sessions |
| MEDIA | R2Bucket | Private objects, no public origin |
| ASSETS | Fetcher | Adapter-owned static assets only |

The example's mail and Slack adapters record messages in memory. M1 must use separate isolated resources and replace the fixture authentication before any remote rollout. Production identifiers, credentials, publication rights, license and release approvals remain operator decisions. Follow the [zudo-doc release sequence](https://github.com/zudolab/zudo-doc/blob/a005fa70308a6393b8d6d7c6091d0e2a368c8726/RELEASE.md) with runtime verification before initializer publication.
