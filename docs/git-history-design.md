# Git checkpoint history: domain mapping and access isolation (design)

Status: **design draft**. Nothing here is implemented, and nothing changes the 0.2.0 candidate. This page maps Team Posts editing history onto optional, private, Git-backed history in Cloudflare Artifacts. It also states what the shared package `@takazudo/zudo-artifacts-store` must provide. The schema, routes and UI are proposals for a later implementation change. They need their own review, migration and release gates.

It extends [Editing history and publication](./history.md), whose section on Cloudflare Artifacts kept D1 as the history store. That decision still stands: **D1 remains the source of truth**. Git is an asynchronous, read-only mirror of the permanent checkpoints, and editing never waits for it.

## Summary

| Question | Decision |
| --- | --- |
| Unit of history | One private Artifacts repository per **opted-in post**. Each installation has its own namespace. |
| What becomes a commit | Every `tp_versions` row whose content differs from the previous version of the same post. |
| What never becomes a commit | Working drafts, autosaves (`tp_saves`), restores, permission-only versions, checkpoint renames, publication pointer changes, comments and notifications. |
| Atomic capture seam | A delivery-intent row inserted in the same `DB.batch` as the version. An `AFTER INSERT` trigger on `tp_versions` refuses a content version for an opted-in post that has no intent. |
| Snapshot source | Immutable `tp_versions` rows (made immutable by triggers) and immutable R2 asset objects. Delivery never reads `tp_drafts` or `tp_posts`. |
| Asset model | Asset bytes stay in private R2 and stay out of Git. The commit tree carries a manifest of `{id, sha256, bytes, mime}`. |
| Raw repository access | Owner and current co-editors who are active human members get a short-lived read-only token for one repository. Team readers, guests, agents and revoked members get nothing. |
| Container | **Not needed.** The Worker already pushed with in-process Git on the simulator. A permanent container needs a demonstrated gap and a cost comparison first. |
| Disabled or unavailable | The feature is inert without a binding. If Artifacts is unavailable, editing, checkpoints and publication behave exactly as today, and the backlog waits. |

## Current model (0.2.0)

Migration 0008 defines the lifecycle. The relevant writers are:

| Operation | Code path | Rows written in one `DB.batch` |
| --- | --- | --- |
| Autosave | `memberLifecycle().sync` | `tp_drafts` (revision bump); `tp_saves` grouping by trigger (5-minute window per actor) |
| Save, Ctrl/Cmd+S, Vim `:w` | The checkpoint dialog calls `memberLifecycle().checkpoint` | New `tp_versions` row plus a `tp_checkpoints` row (`named`). If the draft already equals the head version, only the name is attached to it. |
| Publish / Update | `memberLifecycle().publish` | A new `tp_versions` row with `live=1` (or `tp_posts.published=head` when the head already matches), an implicit `tp_checkpoints` row (`publish`, only if the version has none), and `tp_publications` |
| Move to draft | `memberLifecycle().withdraw` | `tp_publications` (`withdraw`), `tp_posts.published=NULL` |
| Restore | `memberLifecycle().restore` | The current draft is sealed into `tp_saves`, and the restored content becomes a new draft revision. No version is recorded. |
| Sharing change | `tp_sharing` insert, then the `tp_change_editors` trigger | A **permission-only** `tp_versions` row with content identical to the previous version |
| Agent / REST / MCP `create_draft`, `update`, `publish` | `agentArticles` in `domain.ts` | A `tp_versions` row (`live` = publish flag) and `tp_requests`. An agent can write only posts it created. |

`tp_versions` rows are never updated or deleted by application code. `tp_references` rows are never deleted. An `article` asset can be deleted only while no version references it.

## Mapping onto one repository per post

### Repository identity

- Name: `tp-` followed by a lowercase hex HMAC-SHA-256 of the post id, keyed by a per-installation secret. Post ids are already random UUIDs. The HMAC also keeps one installation's repository names unlinkable to another's and to the app's internal ids.
- Namespace: one per installation, configured with the binding. Two installations never share one.
- Lifecycle: the app creates the repository (idempotent ensure) on the first delivery after opt-in. Deleting a repository is an explicit owner or admin decision, and the app records it. Withdrawing a post, revoking a co-editor or revoking the owner never deletes it.

### Opt-in

- An installation admin enables Git history for the installation. This needs a configured binding. With no binding, the setting is not offered.
- The **post owner** opts each post in. Co-editors cannot opt a post in or out.
- Opting in enqueues a deterministic backfill of the existing content versions, oldest first, using the same delivery path. Opting out stops new intents. Queued intents stay recorded and visible as paused. They are not discarded.

### Branch and refs

| Ref | Meaning | Written by |
| --- | --- | --- |
| `refs/heads/main` | The linear chain of content versions, version order | Every delivered commit |
| `refs/heads/published` (optional, recommended) | Points at the commit of the currently published version. Deleted on Move to draft. | A ref-only update with an expected old value. It never creates a commit. |

Publishing a version whose commit has not been delivered yet queues the ref move behind it in the same per-repository order. If the shared package cannot move or delete a ref without a commit, publication stays D1-only. No synthetic commit is created to represent it.

### What becomes a commit

A commit is created for a `tp_versions` row **when its title, summary, topic or body differs from the previous version of the same post**, whatever path recorded it: the checkpoint dialog, publish, or REST/MCP. This rule:

- keeps every explicit Save as one commit, and reuses the head version when the draft already equals it,
- gives Publish and Update at most one commit, because `publish` already reuses an equal head version,
- skips the permission-only versions recorded by `tp_change_editors`,
- keeps `tp_versions` (version N maps to commit N, in order) as the single authority.

Agent `update` calls are explicit writes that already appear as versions in the timeline, so they become commits too. An agent that writes very often uses Artifacts operations. Capacity handling below covers that, and grouping several intents into one push reduces it.

**Never a commit:** autosaves and the working draft, restores (they create a draft state), renaming an existing checkpoint (the label update on `tp_checkpoints`), Move to draft, guest approvals, sharing changes, comments, stars, collections and notifications.

### Commit content

The tree is fixed and small:

```text
article.md                  front matter (title, summary, topic) + body, LF, UTF-8
.team-posts/snapshot.json   {schema, version, assets:[{id, sha256, bytes, mime}]}
```

- `article.md` is generated canonically: fixed key order, YAML-safe quoting, one trailing newline. Asset references stay as written in the body (`asset:<id>`).
- Commit message: line 1 is the checkpoint name at capture time, or `Published to team` / `Updated for team`, or `Version N` for an unnamed version. Then come the checkpoint notes, if any, and the trailers `Team-Posts-Version: N`, `Team-Posts-Kind: named|publish|agent|version` and `Team-Posts-Snapshot: sha256:<hex>`. A later rename of the checkpoint changes D1 only.
- Author and committer: `Team Posts member <m-<hmac>@members.invalid>`, where the HMAC of the member id is keyed per installation. The display names, emails and avatars stay in D1. Time is the version's `recorded` value, in UTC.
- Parent: the commit of version N−1 from the delivery receipts (no parent for the first content version). The same inputs always give the same commit id, so a retry is byte-identical.

## Exclusions

None of the following enters a repository, a commit message, a trailer, a ref name, an export, a log or an Actions output:

| Excluded | Where it lives |
| --- | --- |
| Credentials and sessions: `BETTER_AUTH_SECRET`, `session`, `account`, `verification`, sign-in codes, OAuth grants and tokens, `AGENT_CLIENTS`, Artifacts tokens | D1 / secrets |
| Member identity: names, emails, avatars, introductions, roles, the founder, `tp_audit`, invitations | D1 |
| Authorization metadata: `tp_editors`, `tp_sharing`, the post's agent client id, `tp_requests` and `tp_draft_requests` keys and digests | D1 |
| Comments (`tp_comments`) and notifications (`tp_inbox`, `tp_outbox`, the Slack policy) | D1 |
| Guest reading: `tp_public_site`, `tp_public_log`, `tp_public_releases` slugs and approvals | D1 |
| Working drafts and autosaves (`tp_drafts`, `tp_saves`) and local recovery copies | D1 / browser |
| Personal organization: stars, collections, bookmarks, the editor settings | D1 / browser |
| Asset library metadata (labels, folders) and companion portraits | D1 / R2 |
| Asset bytes | Private R2 only. The tree carries the manifest. |

The agent display name shown in a byline (`tp_posts.agent`) is also left out. Commit kind `agent` records only that an agent wrote the version.

## Atomic capture

### Seam

Proposed migration 0009 (additive; its down step restores 0008 exactly):

1. `tp_git_repos(post PRIMARY KEY, name, state, opted_by, opted_at, head_version, head_oid)`.
2. `tp_git_intents(post, version, digest, kind, state, attempts, lease, retry_at, oid, PRIMARY KEY(post, version))`, with states `pending`, `leased`, `delivered`, `unknown`, `failed`, `conflict`, `repo-full`, `account-full`, `paused`.
3. `BEFORE UPDATE` and `BEFORE DELETE` triggers on `tp_versions` that `RAISE(ABORT)`. Snapshot immutability then becomes a database rule rather than a convention.
4. A check in `tp_commit_revision`, or a sibling `AFTER INSERT` trigger: when the post has an active `tp_git_repos` row and the new version's content differs from version−1, an intent `(post, version)` must exist or the insert aborts with `missing delivery intent`.

Each writer that can record a content version (`checkpoint`, `publish`, `agentArticles` save) computes `digest = sha256(canonical snapshot)` in the Worker before the batch. It then puts `INSERT INTO tp_git_intents ... SELECT ... WHERE EXISTS(active repo) AND <content differs>` **before** the version insert in the same `DB.batch`. D1 batches are transactional, so the version, its checkpoint row and its intent commit or roll back together. A writer that forgets the intent fails loudly in tests instead of silently leaving a gap. The `tp_change_editors` path needs no intent because its content always equals the previous version.

The asset manifest is resolved from `tp_references` and `tp_assets` at capture. Both are append-only for referenced assets.

### Delivery

- The driver runs in bounded slices: after a checkpoint or publish response through `ctx.waitUntil`, as a sweep on later authenticated requests, and from a cron trigger if the host configures one. Generated hosts have no cron today, and none is required.
- A slice leases one repository: a conditional `UPDATE ... RETURNING` with an expiry, the same pattern as `tp_outbox`. It rebuilds each pending commit from the immutable version row, re-verifies its digest and pushes the ready commits in order in one push, with an expected head of `head_oid`. Any `published` ref move comes last.
- An expired lease or a lost response moves the intent to `unknown`. Before any retry, the next slice reads the remote refs. If the intended commit is the head or an ancestor of it, the intent is marked delivered. If the remote head is neither the expected head nor the intended commit, the state is `conflict`: nothing is force-pushed and delivery stops for that repository.
- A digest mismatch or a missing R2 object is an integrity failure. That intent is never delivered, and the failure is reported.

### User-visible states

The history timeline gains one per-version badge and one per-post banner. They never block editing:

| State | Shown |
| --- | --- |
| Working draft saved | Existing Synced indicator |
| Checkpoint saved | Existing timeline entry |
| Git delivery pending / succeeded / failed | Badge on the version |
| Git destination conflict | Post banner (owner) |
| Repository capacity exceeded / account capacity exceeded | Post banner (owner) or installation banner (admin) |

## Raw repository access

The repository holds every content version, including versions that were never published, so access follows **current editing rights**, which are the same rule as the history timeline:

- **Allowed:** the post owner and current co-editors (`tp_editors`) whose role is `member` or `admin`, signed in through a human session.
- **Denied:** team readers (they see only the published version), admins who are not owner or co-editor, guests, agent grants (they cannot read history today), and revoked members.
- **Mechanism:** an authenticated route re-checks the rule, then mints a **read-only** Artifacts token for that one repository with a short lifetime (target 15 minutes), and returns the remote URL and expiry. Tokens are never stored, logged or exposed to the client after the response. Write tokens never leave the delivery driver.
- **Cost:** minting a token is a billed Artifacts operation, so the route rate-limits per member and repository and reuses nothing across members.
- **Limit:** a clone made before access was revoked cannot be recalled. The UI says so when sharing is changed.
- **Ejection:** the same rule allows a per-post export: a Git bundle or archive, the asset bytes from R2 verified against the manifest, and a manifest of hashes. An installation-wide export for admins is a separate, later decision and also uses the exclusion table.

## Assets

- Article images are re-encoded PNG objects stored at `articles/<uuid>` in the private bucket. The id is new for each upload and objects are never overwritten, so an id names immutable bytes.
- A referenced asset cannot be deleted, so every committed manifest entry stays resolvable.
- **Gaps to close in the implementation:**
  1. `tp_assets` has no content hash. Add `sha256` (nullable), fill it at upload, and fill historic rows on first read by delivery. The bytes are immutable, so hashing later is sound.
  2. Assets referenced only by a working draft or autosave are not protected and can be deleted. This does not affect Git, because only versions are committed. A restored autosave can still show a broken image. Track it separately.
  3. An upload whose D1 insert fails deletes its object, and `remove` deletes the R2 object after the D1 row. A missing object for a referenced id is treated as an integrity failure, never as an empty file.
  4. Portraits (`purpose='portrait'`) and the library labels and folders stay out of scope.

## Retention

- `tp_versions` and checkpoints are permanent and unchanged.
- `tp_saves` keeps today's 5-minute grouping and has no pruning. The new tiered autosave retention applies only to newly introduced temporary storage. Any pruning of existing `tp_saves` needs its own explicit, documented decision and never happens silently.
- Repositories are never pruned by the delivery driver.

## Container decision

Not needed. Every Git operation here is a small push of a few text objects, or a ref read. The earlier spike did this in a Worker with in-process Git against the Artifacts remote. A permanent container would add a Team Posts host requirement and standing cost without a demonstrated gap. Revisit only if a measured Worker limit (CPU, memory or subrequests per push) blocks a realistic backfill, and document the cost comparison then.

## Requirements for the shared package

1. A Worker-safe default entry with no Node built-ins, and Git transport over the Artifacts binding inside the Worker.
2. A pure `snapshotDigest` and canonical serializer that the app can call before its D1 batch.
3. No package-owned schema: a storage port (enqueue, claim with lease, finish, mark unknown, reconcile) implemented by the app on D1.
4. App-supplied deterministic commit inputs (author, committer, time, message, trailers). The parent comes from the previous receipt.
5. Ordered per-repository delivery with several commits per push, an expected head and no force. Optional ref-only move or delete with an expected old value.
6. Reconciliation of uncertain pushes by reading the remote refs before any retry.
7. Bounded, resumable driver slices that work from `waitUntil`, a request sweep or cron.
8. Manifest-only asset trees. Export reads bytes through an injected reader, and historic assets are hashed on first read.
9. Error classes: repository capacity, account capacity, conflict, auth expired, transient and integrity.
10. Backfill of an existing version chain through the same path.
11. Short-lived per-repository read tokens behind an app authorization callback.
12. App-supplied opaque repository names, idempotent ensure and app-driven delete.
13. Optional `cf.artifacts.repo.pushed` handling.
14. An in-memory Artifacts and Git simulator for `node --test` and workerd.
15. Fully inert when no binding is configured.

## Open questions

- Whether the `published` ref is worth the extra delivery step, or publication stays D1-only.
- Whether to group frequent agent `update` versions into fewer pushes, or also to cap them per post. They stay one commit per version either way.
- Where the per-installation HMAC secret comes from. A new secret is cleaner than deriving it from `BETTER_AUTH_SECRET`.
- Whether the owner of a post can still request export or deletion after being revoked.
