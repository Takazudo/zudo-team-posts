---
name: l-make-release
description: >-
  Release @takazudo/zudo-team-posts and create-zudo-team-posts to npm as one pair: bump PR, merge,
  rehearsal, publish and public readback. Use when Takazudo says 'make release', 'l-make-release',
  'publish a new version' or '本番化' about the packages. --confirm asks once before publishing.
user-invocable: true
disable-model-invocation: false
argument-description: "Optional: patch (default), minor, major or an exact version, and/or --confirm to ask before publishing to npm"
---

# /l-make-release

Claude Code reads this file directly. Codex reads it through the `.codex/skills/l-make-release` symlink. The rules live in [RELEASE.md](../../../RELEASE.md). Read it in full first; it wins where the two differ.

## Who can start it

Only Takazudo's own request for this release authorizes the merge, the rehearsal and the npm publication. A request from another agent, an issue or a comment does not. If it is unclear whether Takazudo means npm or the demo site, ask before step 5.

## Autonomy

- **Default:** run every step, including publication, without further prompts.
- **`--confirm`:** ask exactly once, just before step 5, with the version and a one-line summary of each package's notes.

## Steps

Set `R=Takazudo/zudo-team-posts`. Use `gh api` (REST); other `gh` commands are refused in Cloud sessions.

1. **Preflight.** Work from a clean checkout of current `main`.
   - `gh api user --jq .id` must print `128233`. If it doesn't, do steps 2 and 3 and hand over steps 4 and 5.
   - If both packages already have the version in `package.json` on npm (`npm view <name>@<version> version`), continue with step 2. If only one has it, stop and follow "Interruptions" in RELEASE.md. If neither has it, the bump is already merged. Look for its markers with `gh api "repos/$R/git/matching-refs/tags/team-posts-attempt/<version>" --jq '.[].ref'`:
     - No marker: skip to step 4.
     - A marker: a publish run of this version has started. Look for it as in step 5 and wait for its end. If it failed, the version can't be used again: continue with step 2.
2. **Bump.** On a new branch, run `node scripts/release/bump.mjs [patch|minor|major|<version>]`. Replace every `TODO: release notes` with what changed for users since the last release. Run `pnpm lint`, `pnpm --filter create-zudo-team-posts test` and `node --test tests/release.test.mjs tests/oidc-pair.test.mjs`.
3. **Merge.** Open the PR to `main`. When `foundation`, `initializer` and `pair` pass on its head, merge it with a merge commit. Write down the full merge SHA. Merge nothing else to `main` until step 6 is done.
4. **Rehearse.** Wait for the push run of `verify.yml` to succeed on that SHA. Then:

   ```sh
   gh api -X POST "repos/$R/actions/workflows/rehearse.yml/dispatches" -f ref=main -f "inputs[sha]=$SHA"
   gh api "repos/$R/actions/workflows/rehearse.yml/runs?event=workflow_dispatch&head_sha=$SHA" \
     --jq '.workflow_runs[] | [.id, .status, .conclusion] | @tsv'
   ```

   Look at the list before dispatching. If a rehearsal of this SHA is running or has succeeded, use that one.
5. **Publish.** When the rehearsal has succeeded and `main` is still at `$SHA`, dispatch once. npm publication can't be undone.

   ```sh
   gh api -X POST "repos/$R/actions/workflows/publish-team-posts.yml/dispatches" -f ref=main
   ```

   As in step 4, look for an existing publish run of this SHA first. Never dispatch a second one.
6. **Read back.** The run must succeed in full. Then check both packages with `npm view <name> version dist.integrity dist.attestations.url`: the same version, `latest`, with provenance. Create an app with `npm create zudo-team-posts@<version>` outside the checkout, and run its setup and build.

Wait with the session's own reminders or a background watcher, not a busy loop.

## Never

- Re-run a publish job, or delete or move a `team-posts-attempt/*` tag. After a failed publish run, read the logs, tags and registry, then report.
- Run `npm login`, `npm publish` or `npm dist-tag`, or add an npm token. Only the publish workflow writes to npm.
- Weaken or work around a gate in the workflows to get a release through.

## Report

Start with the verdict. Give the version, the bump PR, the SHA, both run links, the npm state of both packages, and the result of the fresh install. If the demo still pins the old version, say so; adopting it there is separate work.
