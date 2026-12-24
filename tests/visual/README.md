# Visual regression, accessibility and screen gallery

Screen-level checks of the real routes on the local Miniflare installation (issue #65).

- `fixture.mjs` loads the shared Studio pals fixture (`scripts/fixtures/studio-pals.mjs`: admin, members, a co-editor, a revoked member and a pending invitation; en/ja articles, a draft, a withdrawn post, an agent-written post, checkpoints, an image, comments, stars, a shared collection and public reading turned on). Post and media ids are made sequential while it seeds, every visible timestamp is moved onto 2025-03-14 12:00 UTC, keeping its hourly spacing, and the browser clock is frozen. A second local worker runs with the password site gate for the gate screens. Captures are byte-identical across runs.
- `screens.mjs` is the data-only screen matrix (66 screens, light and dark, 440 captures), including the search panel in three layouts, the Appearance panel, three theme packs with their backgrounds and fonts, an article with every notation, the site gate (initial, wrong password, after locking), the shared not-found page, private images with and without images, profile, collection and starred views. Core screens use every breakpoint side (360, 390, 768, 1023, 1024, 1279, 1280, 1440), the editor adds the compact action bar boundary (741, 800, 820, 821); the rest use 390, 768 and 1440. A different fixture only has to provide the same `paths` keys.
- `run.mjs` captures each screen (reduced motion, animations off, caret hidden), compares it with `baselines/`, runs axe-core (pinned, WCAG 2.0/2.1/2.2 A and AA tags) at the narrowest and widest width per scheme, walks the first 12 Tab stops checking for a visible `:focus-visible` ring, checks horizontal overflow and asserts role refusals by status.
- `known-issues.json` lists accepted findings with their tracking issue. Anything else fails.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm visual:container` | Runs the suite in the pinned Playwright image that CI uses, then builds the gallery. Use this locally; host fonts differ. |
| `pnpm visual` | Runs the suite with the current machine's Chromium (CI calls this inside the image). |
| `pnpm gallery` | Builds `dist/visual/index.html` (baseline, actual and diff side by side, plus a11y, keyboard and refusal tables). |
| `pnpm visual:container --update` | Rewrites every baseline from the current build. |
| `node scripts/gallery/accept.mjs <dir> [screen...]` | Lists new or changed captures from a run or an unzipped CI artifact. Add `--reviewed` to copy them into `baselines/`. |

Run `pnpm build` first. `VISUAL_SHARD=2/3` runs one shard; the gallery merges every `report-*.json` in the folder.

## Fonts

Latin text uses the bundled Inter. Japanese falls back to system fonts, so `fonts.sh` installs the pinned `fonts-noto-cjk=1:20230817+repack1-3` (Noto Sans CJK JP), removes the image's Chinese default and runs in both CI and `visual:container`. The run records the matched font in the report and gallery, and fails if any fixture kanji renders as a missing-glyph box.

## Tolerance policy

A pixel differs when any colour channel moves by more than 16 of 255. A capture fails when more than 8 pixels differ, or when its size changes. The pinned image renders identically, and a single changed glyph moves about 90 pixels, so this catches text changes while ignoring isolated rasterisation noise.

## Changing baselines

Baselines change only in a reviewed PR. CI runs three shards, each with its own `visual-gallery-<shard>-*` artifact. Download the one of the failing shard, open `index.html`, check every changed capture, then run `accept.mjs` with `--reviewed` (or `--update` in the container) and commit the PNGs in their own commit. The PR records who reviewed which screens. The reviewer must not be the author of the change.

## Why not the existing harnesses

The rehearsal pairs prove parity between two builds for a few routes and keep no baselines. The zudo-sg catalog renders component stories, not routed screens with data. This suite reuses `scripts/local.mjs` and the Studio pals fixture and leaves those checks unchanged.
