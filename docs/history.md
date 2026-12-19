# Editing history and publication

Migration 0008 separates three operations that earlier revisions combined in one save.

| Operation | Storage | Visible to |
| --- | --- | --- |
| Working draft | `tp_drafts` (one row per post) and the grouped autosave log `tp_saves` | Owner and active co-editors |
| Checkpoint (Save) | A `tp_versions` row plus `tp_checkpoints` name, notes and kind | Owner and active co-editors; notes are never shown to readers |
| Publish, Update, Move to draft | `tp_posts.published` pointer plus the `tp_publications` log | Team readers see only the published version |

## Working drafts

The draft is a logical private branch shared by the owner and current co-editors. Each write carries the draft `revision` it was based on and a request key. A different revision is a conflict (409 `stale`) and the client reconciles non-overlapping edits before retrying. A repeated key with the same payload returns the original result without a second write, which covers lost acknowledgements. Unchanged content performs no write. Request keys are retained for one day.

Autosaves from the same person within five minutes collapse into one `tp_saves` entry. Every new version seals the open entries, so checkpoints group the autosaves before them and no keystroke produces a visible commit.

When a version is recorded outside the draft (REST, MCP or an older client), a clean draft follows it automatically. A draft with unsynchronised edits keeps its old `base`; checkpoint and publish refuse until the editor reconciles, so no edit is replaced silently.

## Checkpoints

A checkpoint name has 1–100 characters and optional notes up to 1,200 characters. If the draft already equals the latest version, the name is attached to that version instead of recording a duplicate.

Permission changes still append a version so that sharing uses the same base revision as content. The history timeline hides those rows because their content equals the previous version.

## Publication

Publish and Update take the draft content. If the latest version already holds it, that version becomes the published one. Otherwise exactly one implicit checkpoint (`Published to team` or `Updated for team`) is recorded. Update is refused when the draft equals the published title, topic, summary and body.

Move to draft clears `published`. Team feeds, reading, stars, bookmarks and guest pages stop immediately, and the existing `tp_public_expire` trigger deletes any guest approval. History, stars, collections and comments are kept.

First publication is detected by `first_seq`, which is never cleared. Republishing therefore keeps the original feed position, sends no second Slack summary, does not recreate the AI companion and never revives a guest approval. Admins approve the new version again if guests should read it.

## Restore

Restore replaces the working draft with a checkpoint or autosave. The current draft is first recorded as a sealed autosave, then the restored content becomes a new draft state marked as a restore. Existing versions are never rewritten, and the published article does not change until someone publishes.

## Comments and notifications

`tp_comments` holds member comments on published posts (1–3,000 characters, one per author and request key). A withdrawn post hides its thread without deleting it. Revoked members, guests and agent grants cannot list comments, counts or notifications; REST and MCP do not expose them.

`tp_inbox` holds per-member notifications for comments, co-editor checkpoints and publication changes on posts a member owns or co-edits. The actor is never notified, a unique key prevents duplicates and autosaves never notify. Listing re-checks the current editing rights. Slack delivery is unchanged and separate.

## Upgrade and rollback

0008 is additive and keeps the checksums of 0001–0007. Existing posts need no data migration: a post without a draft reads its latest version, and existing versions appear in the history. The migration replaces the `tp_commit_revision` trigger; its reverse step restores the 0003 definition exactly and drops the new tables. Rolling back discards drafts, checkpoint names, comments and notifications, and a post moved to draft stays unpublished. Back up D1 before either direction and test the restore separately.

## Cloudflare Artifacts

Migration 0009 adds the capture side of optional Git history: versions become immutable, and posts opted in to Git history record a delivery intent with each content version. D1 remains the source of truth. See [Git checkpoint history](git-history-design.md). Its down step drops only the 0009 tables and triggers.


Artifacts (Git-compatible versioned storage with a Workers binding) was evaluated as the checkpoint history store. A feasibility Worker on the Wrangler 4.175 local simulator created a repository through `env.ARTIFACTS.create`, pushed commits with isomorphic-git over the returned remote and a scoped write token, and read them back with `log`, `readCommit` and `readFile`. Commit identifiers are content-addressed and immutable, parents form the expected chain, a second writer from the same base is rejected as a non-fast-forward push and a retried push of an already accepted commit succeeds.

D1 remains the history store for this release:

- Ordinary editing must not depend on a service that was only verified on the local simulator. No deployed repository, quota or failure mode was exercised.
- Each checkpoint needs a token, a clone and a push from the Worker. The Free plan allows 1,000 operations per day, 32 MB per repository and 1,000 repositories per account, which a team with one repository per post can exhaust. Paid plans bill per operation.
- Every installation would need an extra binding, a namespace, Wrangler 4.163 or later and Git on developer machines, which the generated host does not require today.
- D1 already owns authorization, publication and synchronization in one transaction. A second store adds repair and divergence handling without changing what users see.

The D1 layout keeps every checkpoint as an immutable row with its parent version, actor and time, so an optional export or mirror to Artifacts can be added later without changing the product contract. Revisit when Artifacts limits and pricing are verified on a deployed account.
