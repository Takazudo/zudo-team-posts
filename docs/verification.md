# Verification coverage matrix

This inventory covers revision `91c8b64` (the 0.1.0 candidate). It records what the product's own CI already proves, where coverage is partial, and what is missing. Later work under #61 (V3-2 fixtures, V3-3 view verification, V3-4 visual and accessibility baselines, the password gate in #60) should cite rows here instead of re-surveying the suite.

Legend: **✓** covered by an assertion in CI · **◐** partial (one path, one role, or only a smoke check) · **✗** missing · **M** exists but only runs manually.

## Layers and where they run

| Layer | Entry | Runs in | Notes |
| --- | --- | --- | --- |
| Lint | `pnpm lint` (Biome and `@takazudo/mdx-formatter`) | `verify.yml` → `pnpm verify` | packages, scripts, examples/local, tests, Markdown |
| Runtime build + route drift | `pnpm build` (`writer.mjs`, `tsc`, `routes.mjs`, example package) | verify | fails on generated wrapper drift |
| Host type checks | `pnpm typecheck` | verify | examples/local, scripts/writing |
| Docs build | `pnpm run docs` | verify | build only, no content assertions |
| Catalog (zudo-sg stories) | `pnpm run catalog` (`scripts/catalog.mjs`, `scripts/studio.mjs`) | verify | builds stories; story comparisons happen in `tests/browser.mjs` |
| Unit + workerd integration | `pnpm test` = `node --test tests/foundation.test.mjs`, which imports every other `tests/*.test.mjs` except `release` and `oidc-pair` | verify | 51 tests; Miniflare D1/R2 via `scripts/local.mjs` |
| Package boundary | `pnpm boundary` (`scripts/boundary.mjs`) | verify | public assets allowlist, tarball install outside the checkout, exports load |
| Cloudflare dry run | `pnpm dry-run` | verify | `cf deploy --prebuilt --mode preview --dry-run`, no account |
| Browser (Chromium) | `pnpm browser` = `browser.mjs` (+`reading.mjs`), `writing.mjs`, `pictures-browser.mjs`, `history.mjs`, `comments.mjs`, `notifications-browser.mjs`, `transitions.mjs` | verify | Playwright 1.58.2, system Chrome in CI |
| Public before/after diff | `tests/public-visual.mjs` | **M** | needs two built checkouts (`TEAM_POSTS_BASE`); not in any script or workflow |
| Theme/Studio browser | `pnpm themes` = `themes.mjs`, `studio.mjs` | verify | needs `pnpm run catalog`; documented in `scripts/studio.md` |
| Initializer | `pnpm --filter create-zudo-team-posts test`, `packages/create-zudo-team-posts/test/consumer.js` | `initializer.yml` | scaffold + fresh npm consumer |
| Release evidence | `tests/release.test.mjs`, `tests/oidc-pair.test.mjs` | `rehearse.yml` only | not in `pnpm verify` |
| Isolated hosted fixture | `ops/isolated/*` | operator, manual | builds and checks a separate hosted QA installation; not ordinary CI |

## CI duration and stability

From the `foundation` job of [run 50070347004](https://github.com/Takazudo/zudo-team-posts/actions/runs/50070347004) on `91c8b64` (ubuntu-24.04, about 4 min 15 s in total):

| Step | Time |
| --- | --- |
| install | 5 s |
| lint, typecheck, docs, catalog, dry-run | about 6 s together |
| build | 24 s |
| `pnpm test` (51 tests) | 90 s |
| boundary | 11 s |
| browser | 108 s (browser+reading 30 s, writing 44 s, history 17 s, comments 9 s, notifications 9 s) |

Slowest workerd tests: articles "atomic publications, grant attribution, visibility and private R2" 11.5 s, Google "invite-only Google connection, PKCE" 9.9 s, history "restore enforces POST, origin, revision" 7.3 s, lifecycle "external versions fast-forward" 6.8 s, publication-v1 5.9 s. Each test starts its own Miniflare and enrolls through the mail-code flow, which dominates the cost.

Stability: of the last 100 `verify.yml` runs, 96 passed, 3 were cancelled by newer pushes and 1 failed. That failure ([run 49898399501](https://github.com/Takazudo/zudo-team-posts/actions/runs/49898399501)) was a 30 s timeout in `tests/browser.mjs:292` waiting for `.inv-status.accepted`. It did not repeat, so treat it as a suspected flake in the two-context invitation journey. Browser evidence screenshots are written to `dist/evidence/` but CI does not upload them.

## Matrix

Roles: **Adm** admin · **Mem** member · **Inv** invited (pending code) · **Rev** revoked · **Pub** guest/public reader (anonymous, public reading on) · **Agt** agent client (OAuth grant) · **Anon** anonymous on member routes.

### Identity and membership

| Feature | Adm | Mem | Inv | Rev | Pub | Agt | Anon | Surfaces | States | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Bootstrap enrollment, email code sign-in | ✓ | ✓ | – | – | – | – | ✓ | SSR, form POST | success, error, denied | foundation "packaged auth, concurrent enrollment", browser.mjs account forms |
| Mail failure / suppression notices | ✓ | ◐ | – | – | – | – | – | SSR | error | foundation "mail failures and suppression" |
| Invitations: issue, resend, cancel, expiry, races | ✓ | ✓ denied | ✓ | – | – | – | ✓ | form POST, SSR | all | invitations.test (9 tests), browser.mjs two-context |
| Code emails in English and Japanese, preview equals sent, stored copy, emailed link | ✓ | ✓ denied | ✓ | – | – | – | ✓ denied | mail, SSR, form POST | success, denied, gate on and off | mail.test, mail-browser.mjs, `invite` and `sent-email` screens in tests/visual |
| Role change, demotion, last-admin guard | ✓ | ✓ | – | ✓ | – | – | – | form POST | success, denied | foundation "membership changes", invitations "demotion fences the issuer" |
| Revocation drops sessions immediately | ✓ | – | – | ✓ | – | ◐ | – | SSR, REST | denied | foundation, browser.mjs "two-context revocation", autosave/writing revocation, protocol revoked grants |
| Google sign-in (invite-only, PKCE) | ◐ | ✓ | ✓ | ◐ | – | – | ✓ | OAuth, SSR | success, missing config | google.test (simulated provider via Miniflare `outboundService`) |
| Profile and avatar | ✓ | ✓ | – | – | – | – | – | form POST | success, validation | foundation; **✗** visual for profile page (`view=profile` not opened by any browser suite) |
| Readiness `/ready` | ✓ | – | – | – | – | – | ✓ | HTTP | 204, 503, checksum drift | foundation, invitations "readiness rejects missing lifecycle triggers" |
| Anonymous never triggers member lookup | – | – | – | – | – | – | ✓ | SSR | denied | foundation |

### Articles and lifecycle

| Feature | Adm | Mem | Inv | Rev | Pub | Agt | Anon | Surfaces | States | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Article grammar, anchors, tabs, notices (en/ja) | ✓ | ✓ | – | – | ◐ | – | – | parser, SSR | success | articles.test (6) |
| Writing, autosave, IME, offline, two tabs | ✓ | ✓ | – | ✓ | – | – | – | SSR, fetch | success, stale, refused, lost ack | autosave.test (8), writing.mjs |
| Drafts, checkpoints, publish, withdraw, republish | ✓ | ✓ | – | ◐ | ◐ | ◐ | – | form POST, fetch | success, stale | lifecycle.test, publication-v1.test, writing.mjs |
| Co-editing (editors, sharing) | ◐ | ◐ | – | – | – | – | – | form POST | success, stale | lifecycle "external versions", writing.mjs; **✗** dedicated editor-permission matrix |
| History diff and restore | ✓ | ◐ | – | – | – | – | ✓ denied | SSR, form POST | success, denied, Japanese | history.test (4), history.mjs |
| Search | ◐ | ◐ | – | – | ✗ | – | – | SSR | success | writing.mjs opens `view=search`; **✗** empty and long-query states, no permission assertions |
| Feed, post, starred, collections, bookmarks | ✓ | ✓ | – | – | – | ◐ | – | SSR, form POST | success | reading.mjs, articles.test; **✗** `view=collection`, `view=assets` pages unvisited |
| Images: upload, private R2, JPEG/WebP, shrinking large files, companion portrait | ✓ | ✓ | – | ◐ | ✓ public PNG | ◐ | ✓ denied | form POST, fetch, images | success, resized, unsupported, too large, unreadable, in-use, denied | images.test, pictures-browser.mjs (dialog, paste, drop, Assets page), articles.test, reading.mjs, public.test |
| Migrations up/down and upgrade from 0007 | – | – | – | – | – | – | – | D1 | success, rollback | lifecycle "upgrades a populated 0007", "migration 0008 keeps earlier checksums"; **◐** no test applies every migration twice from empty |

### Public reading

| Feature | Adm | Mem | Inv | Rev | Pub | Agt | Anon | Surfaces | States | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Turn public reading on and off; upgrade never opens an article | ✓ | ✓ denied | – | – | – | – | – | form POST | success, denied, paused by upgrade | public.test, publication-v1.test |
| Only published versions and their images are public; nothing before sign-in when off | ✓ | – | – | – | ✓ | – | ✓ | SSR, images | success, withdrawn, denied | public.test |
| Guest sign-in page without JavaScript | – | – | – | – | ✓ | – | ✓ | SSR | default | browser.mjs guest context |
| Public layout and visuals | – | – | – | – | **M** | – | – | SSR | – | public-visual.mjs (manual before/after only) |

### Comments and notifications

| Feature | Adm | Mem | Inv | Rev | Pub | Agt | Anon | Surfaces | States | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Comment posting, idempotency, validation | ✓ | ✓ | – | ◐ | ✗ | – | ✓ denied | form POST | success, validation, denied | comments.test, comments.mjs |
| Notification history, marks, inbox | ✓ | ✓ | – | – | – | – | ✓ denied | SSR, fetch | success, empty | comments.test, notifications-browser.mjs |
| Slack summary policy and simulated outcomes | ✓ | ✓ denied | – | – | – | – | – | form POST, sink | success, failure, lease | notifications.test, publication-v1 "one Slack summary", foundation "mail and Slack are isolated in-memory sinks" |

### Agents, REST and MCP

| Feature | Adm | Mem | Inv | Rev | Pub | Agt | Anon | Surfaces | States | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| OAuth grant, scopes (read/draft/publish) | ✓ | ✓ | – | ✓ | – | ✓ | ✓ 401 | OAuth, REST, MCP | success, denied, revoked | protocol.test (one large test) |
| Grant attribution on publications | ✓ | ✓ | – | – | – | ✓ | – | REST | success | articles "grant attribution" |
| Synthetic client loopback requirement | – | – | – | – | – | ✓ | – | OAuth | denied | foundation "synthetic client requires a loopback origin" |
| Agent/companion display in reader and writer | ◐ | ◐ | – | – | ✗ | ◐ | – | SSR | success | writing.mjs, reading.mjs |
| MCP tool-by-tool error cases | ◐ | ◐ | – | ◐ | – | ◐ | ◐ | MCP | ◐ | protocol.test covers the happy path and denial in one test; **✗** per-tool validation errors |

### Security headers and protocol hygiene

| Concern | Status | Evidence |
| --- | --- | --- |
| CSP per page type, script hashes | ✓ | public.test (exact guest policy), comments.test (one policy for all in-place member pages), articles "typed reader resources match … CSP digest", reading.mjs "Reader CSP", google.test form-action |
| `Cache-Control: private, no-store` on protected and redirect responses | ◐ | foundation, public.test, notifications.test; not asserted for every route |
| Same-origin POST enforcement | ✓ | history.test "enforces POST, origin", comments.test, media |
| HEAD handling | ◐ | asserted on a few routes only |
| Password gate (`siteGate`) | ✗ | not implemented at 91c8b64 (#60) |

### Presentation

| Concern | Status | Evidence |
| --- | --- | --- |
| Signed-in `/` is the team feed | ✓ | browser.mjs, foundation.test; feed screens in tests/visual |
| Writer, comments, notifications: overflow and layout at review widths, light/dark | ✓ | writing.mjs, comments.mjs, notifications-browser.mjs |
| Theme packs (33 zudo-doc entries) and system mode | ✓ | theme.test.mjs and theme-picker.mjs: the app's own picker, kept in the browser for guests and on the account for members; themes.mjs: contrast of text, states, buttons and code in every pack and mode, and the built-in colors against zudo-doc's Graphite, and backgrounds and fonts against the packs, with contrast read from the painted background; studio.mjs: the picker |
| Page transitions and loading cover | ✓ | transitions.mjs: members and guests, kept header and rail, one request per page, 300 ms arrival at 1440 and 390 px in light and dark, cover on held, superseded, handed-over and restored pages, stored layout without an address change or a request, sign-out and public reading turned off mid-visit; inside the feed, Starred, profile, collection, My posts, notifications and history only the changed part moves, with still controls, kept focus and scrolling, and a cover over the whole page |
| Reduced motion | ◐ | transitions.mjs asserts instant swaps and a still loading ring; other contexts only use `reducedMotion: "reduce"` |
| Keyboard and focus | ✓ | reading tabs, writer, comments composer, account link focus |
| Automated accessibility rules (axe or equivalent) | ✗ | none |
| Committed visual baselines | ✗ | only story-vs-worker equality at run time; no reviewed baseline images |
| CI visual evidence (artifacts, gallery) | ✗ | screenshots written to `dist/evidence/`, not uploaded |
| Japanese UI content in browser suites | ◐ | history and notifications use Japanese text; reader/writer suites mostly English |

### Package and installation

| Concern | Status | Evidence |
| --- | --- | --- |
| Public asset allowlist, tarball install outside checkout | ✓ | boundary.mjs |
| Generated installation scaffold and fresh npm consumer | ✓ | initializer.yml |
| Route wrapper drift | ✓ | routes.mjs in build, template `routes:check` |
| Release evidence and OIDC pair rules | ✓ (rehearse only) | release.test, oidc-pair.test |
| Local fixture with deterministic seed and reset | ✗ | `scripts/local.mjs seed()` only enrolls one admin; no reset beyond rollback |

## Gaps for follow-up issues

1. **V3-2 (#63) fixtures:** a deterministic multi-role fixture (admin, members, invited, revoked, agent client; articles in every lifecycle state, comments, stars, collections, notifications, images, public reading with approved releases), a reset command, local-only quick sign-in, mock Slack/Google/MAIL services, an outbound fetch guard, and migration-twice/trigger/pragma tests.
2. **View verification:** browser coverage for `view=profile`, `view=collection`, `view=assets`, search empty and denied states, the public reader at all widths, Japanese content in reader and writer.
3. **Visual and accessibility:** committed, reviewed baselines; an automated accessibility pass; CI artifact upload plus an HTML gallery.
4. **Protocol depth:** per-tool MCP validation and error cases; HEAD and cache headers asserted for every route family.
5. **CI shape:** run `public-visual.mjs` in CI or retire it; consider splitting `pnpm test` and `pnpm browser` into parallel jobs, since together they take about 200 s of the 255 s run.
6. **Password gate** (#60): every row above needs a gate-on variant once the gate exists.
