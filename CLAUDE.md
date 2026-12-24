# zudo-team-posts

The runtime package (`packages/zudo-team-posts`), its initializer (`packages/create-zudo-team-posts`) and the public docs and styleguide sites. The demo installation lives in another, private repository.

## Rules

- Use the Node and pnpm versions pinned in `mise.toml`. Another Node fails in confusing ways.
- The product is called "zudo-team-posts" wherever people see its name, not "Team Posts".
- Publish to npm only when Takazudo asks for that release, with the `l-make-release` skill. One request covers one release.
- Merge nothing to `main` between a release's version bump and its publication: the publish workflow needs `main` to stay at the rehearsed commit.
- This repository is public. Keep real screenshots, member emails and other private data out of files, issues and pull requests. Use the synthetic fixture and `@example.test` addresses.
- `@takazudo/*` packages are exempt from any release-age cooldown. Report their bugs upstream instead of working around them here.

## Things that are easy to get wrong

- A released migration file never changes, because installations compare its checksum. Add a new numbered up and down pair. `0004` was never used; leave the gap.
- `git grep` the number of the newest migration to find every place that lists it.
- A new `tests/*.test.mjs` runs by itself. A new browser suite must be added to a `browser:*` script in `package.json`.
- Every job in `verify.yml` belongs in the `needs` of `foundation`, which is the required check.
- `foundation`, `initializer` and `pair` are names that branch protection and the release scripts look for.
- Small display preferences live in localStorage, never in the address. Sorting, filters and search live in the address.
- Guests see the members' screens read-only. A private team shows nothing about itself before sign-in, not even whether a post exists.
- Dialogs have square corners.

## Docs

Write what users need, and the reasons and rules that the code can't show. Don't describe how the code works. `scripts/docs.mjs` lists the pages that the public site publishes.
