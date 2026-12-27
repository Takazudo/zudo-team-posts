# zudo-team-posts

The runtime package (`packages/zudo-team-posts`), its initializer (`packages/create-zudo-team-posts`) and the public docs and styleguide sites. The demo installation lives in another, private repository.

## Rules

- Use the Node and pnpm versions pinned in `mise.toml`. Another Node fails in confusing ways.
- The product is called "zudo-team-posts" wherever people see its name, not "Team Posts".
- Publish to npm only when Takazudo asks for that release, with the `l-release` skill. One request covers one release.
- Merge nothing to `main` between a release's version bump and its publication: the publish workflow needs `main` to stay at the rehearsed commit.
- This repository is public. Keep real screenshots, member emails and other private data out of files, issues and pull requests. Use the synthetic fixture and `@example.test` addresses.
- `@takazudo/*` packages are exempt from any release-age cooldown. Report their bugs upstream instead of working around them here.

## Things that are easy to get wrong

- A released migration file never changes, because installations compare its checksum. Add a new numbered up and down pair and its entry in `packages/zudo-team-posts/src/migrations.ts`, the only list. `0004` was never used; leave the gap.
- A new `tests/*.test.mjs` runs by itself. A new browser suite must be added to a `browser:*` script in `package.json`.
- Every job in `verify.yml` belongs in the `needs` of `foundation`, which is the required check.
- `foundation`, `initializer` and `pair` are names that branch protection and the release scripts look for.
- Small display preferences live in localStorage, never in the address. Sorting, filters and search live in the address.
- Guests see the members' screens read-only. A private team shows nothing about itself before sign-in, not even whether a post exists.
- Dialogs have square corners.

## Docs

Write what users need, and the reasons and rules that the code can't show. Don't describe how the code works. `scripts/docs.mjs` lists the pages that the public site publishes.

## Workflow

After cutover use `develop` for features, dependencies and back-sync. Reserve `main` for reviewed releases, emergency corrections and the migration itself. Never silently fall back to main when develop is absent. Main pushes update public sites. Demo promotion is a separate operation. Require `foundation`, `initializer` and `pair` on both PR bases. Follow [RELEASE.md](RELEASE.md) for authorization and paired delivery.

Run `pnpm install --frozen-lockfile`, `pnpm build` and `pnpm verify`. Keep the 1440 minute delay outside the scoped exemption and existing exact exceptions. Preserve package allowlists and the separate consumer template. Check workflow edits with `node scripts/agent-workflows/check.mjs` and `node --test scripts/agent-workflows/contract.test.mjs`. Regenerate client entries with the checker’s `--write` option.

Explicitly invoke `l-release` (legacy `l-make-release`), `l-release-audit`, `l-release-recover`, `l-zudo-bump` or `l-deps-bump`. Read `.agents/skills/<name>/SKILL.md` directly if discovery is unavailable. Codex and Grok Build Agents Window use that tree. Claude and Grok entries forward there. Apply common rules only once.
