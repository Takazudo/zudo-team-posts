# 0.3.1 (unreleased)

`routeSource("home", { gitHistory: true })` and `gitRouteSource` give the exact `pages/index.tsx` and `pages/git.tsx` a host copies to turn on Git history, so the generated route check accepts them. In 0.3.0 the documented wrapper failed `npm run routes:check`.

The runtime depends on `diff` 9.0.0.

HTML pages emit the adaptive `/favicon.svg` icon and Open Graph tags for `/img/social-card.png` (`twitter:card=summary_large_image`, `og:site_name`). Hosts ship those files from `public/`. With the password gate on, `/favicon.svg` is served without a pass so the gate page can show the icon.

# 0.3.0

Optional Git checkpoint history. Migration 0009 records a delivery intent for each saved checkpoint of an opted-in post, and the optional `./delivery` entry delivers it to a private Cloudflare Artifacts repository through the optional peer `@takazudo/zudo-artifacts-store` ^0.1.0. Owners turn it on, pause, resume and retry from History. Owners and co-editors get read tokens and per-version ZIP export. Autosaves never push, and posts that are not opted in record nothing.

# 0.2.0

Supersedes the unpublished 0.1.0 candidate.

The runtime peer pin moves from `@takazudo/zfb` 9.1.0 to 10.0.1. Rebuild hosts after the upgrade. ZFB 10 writes static output under decoded UTF-8 paths.

The runtime depends on `better-auth` 1.7.31.

Optional site password gate (`SITE_GATE=password` with the `SITE_PASSWORD` secret, `SITE_ASSETS` and `SITE_GATE_LIMIT`). The gate runs before every route and static file, grants entry only, fails closed when misconfigured and stays off when `SITE_GATE` is unset. A catch-all route lets the runtime serve unclaimed static files behind the gate; with the gate off it answers a bare 404 as before.

Fixes: HEAD answers like GET without a body, `GET /oauth/token` returns 405 with `Allow: POST`, and REST/MCP check token scope before validating arguments. Missing posts and hidden views share one not-found page, and the assets view counts referencing posts. Layout, control, font and accessibility fixes from the screen gallery review.

# 0.1.0 (never published)

First candidate with team SSR, identity, writing, REST/MCP and notifications. Migration 0006 adds opt-in guest access to individually approved revisions.

License original package code under MIT and include third-party notices.
