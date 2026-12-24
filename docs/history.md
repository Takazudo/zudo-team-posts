# Editing history and publication

Typing, saving and publishing are three separate operations.

| Operation | What it records | Visible to |
| --- | --- | --- |
| Typing | The working draft of the post | Owner and active co-editors |
| Save | A checkpoint: a new version with a name and optional notes | Owner and active co-editors. Notes are never shown to readers. |
| Publish, Update, Move to draft | Which version the team reads | Team readers see only the published version |

## Working drafts

The owner and the current co-editors share one draft. Every write names the draft revision it was based on. If someone else wrote in the meantime, the write is refused as stale and the editor merges edits that don't overlap before it tries again. A write that is repeated after a lost answer counts once.

Autosaves from the same person within five minutes become one entry in the history. No keystroke makes a version of its own.

REST and MCP clients record versions outside the draft. A draft without edits follows such a version by itself. A draft with unsynchronized edits doesn't: saving and publishing are refused until the editor has merged it, so no edit is replaced silently.

## Checkpoints

A checkpoint has a name of 1–100 characters and optional notes of up to 1,200. If the draft equals the latest version, that version gets the name instead of a duplicate.

Changing who may edit also adds a version, because sharing and content use the same revision number. The history hides those versions.

## Publication

Publish and Update take the content of the draft. If the latest version already holds it, that version is published. Otherwise one checkpoint is recorded, named `Published to team` or `Updated for team`. Update is refused when nothing changed.

Move to draft takes the post out of feeds, reading, stars, bookmarks and guest pages at once. History, stars, collections and comments are kept.

Publishing such a post again keeps its first position in the feed and sends no second Slack summary. If public reading is on, guests can read it again.

## Restore

Restore puts a checkpoint or an autosave into the working draft. The current draft is kept as an autosave first. Versions are never rewritten, and readers see no change until someone publishes.

## Comments and notifications

Members comment on published posts with 1–3,000 characters. Moving a post to draft hides its comments without deleting them. Revoked members, guests, REST and MCP clients can't read comments, their number or notifications.

Members are notified about comments, co-editor checkpoints and publication changes on posts they own or co-edit. Nobody is notified about their own actions or about autosaves. Notifications about a post stop when the member may no longer edit it.

## Upgrade and rollback

0008 is additive and keeps the checksums of 0001–0007. Existing posts need no data migration: a post without a draft reads its latest version, and existing versions appear in the history. The migration replaces the `tp_commit_revision` trigger; its reverse step restores the 0003 definition exactly and drops the new tables. Rolling back discards drafts, checkpoint names, comments and notifications, and a post moved to draft stays unpublished. Back up D1 before either direction and test the restore separately.

## Git history in Cloudflare Artifacts

A post's owner can have its versions copied to a private Git repository. [Setup](setup.md#optional-git-history) explains how a host turns this on. The database stays the source of truth, for these reasons:

- Writing must not depend on another service being up. Copies wait in the database and are delivered in order later.
- Permissions, publication and drafts change together with the content in one transaction. A second store would need repair whenever the two differ.
- Artifacts limits operations, repository size and the number of repositories, and an active team can reach them. Installations that don't use it need no extra binding.

**What becomes a commit.** One commit per version whose title, summary, topic or body changed, whether it was saved, published or written by a client. Autosaves, restores, renamed checkpoints, sharing changes and Move to draft make none.

**What is never copied.** Names, emails and member ids, roles, credentials, comments, notifications, stars, collections, drafts and the name of an AI author. Image files stay in private storage; a commit lists their ids and checksums. Commit authors use an address under the reserved `.invalid` domain. It is the same for one member within a post and can't be linked to their other posts.

**Who can read a repository.** Only the post's owner and current co-editors, signed in as people. A repository holds versions that were never published, so readers of the post, other administrators and AI clients are refused. Access tokens are read-only and last 15 minutes. **A clone made before someone lost access can't be recalled.**

The same people can download any version as a ZIP with its images. The archive says so when an image file is missing or changed; it never leaves one out silently.

**When delivery is uncertain.** A push without an answer is never simply sent again. The remote is read first, and only a push that is proven absent is repeated. If the remote holds anything unexpected, delivery stops and nothing is overwritten.

**What is kept.** Pausing, moving a post to draft or revoking a member deletes no repository, and nothing here prunes one. When a member deletes their account, the repositories of deleted posts and of posts nobody else edits are deleted with it.

Pushes run inside the Worker. A container would add a requirement and a standing cost for every host, and each push is only a few text files. Reconsider it only if a measured Worker limit blocks delivery.

An image that only a working draft or an autosave uses can still be deleted on the Assets page. A restored autosave may then show a missing image. Images used by any version can't be deleted.
