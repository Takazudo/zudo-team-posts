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

Changing who may edit adds no version. Before migration 0017 it did, and the history hides those versions.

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

Every saved version is copied to a private Git repository, one per post. [Setup](setup.md#saved-versions-in-git) explains what a host needs. The database is still the source of truth: a copy that is late or wrong never affects writing, and is made again from the database.

**What becomes a commit.** One commit per version, whether it was saved, published or written by a client. Versions with the same text share a commit. Autosaves, restores and Move to draft make none.

**What a commit holds.** `article.md` has the title, summary and topic as JSON strings between two `---` lines, followed by the text. `.zudo-artifacts/assets.json` lists the images with their checksums; the image files stay in private storage. The message is the name and notes of the checkpoint, or `Update "Title"` without a name. These lines at its end make it possible to rebuild the versions from Git:

| Line | Meaning |
| --- | --- |
| `Team-Posts-Version` | Number of the version |
| `Team-Posts-Kind` | `save` for people, `agent` for clients |
| `Team-Posts-Message: auto` | Nobody wrote the first line of the message |
| `Team-Posts-Final-Newline: added` | The text had no line break at its end, and the file got one |
| `Team-Posts-Lost-Image` | Id of an image whose file storage no longer has |

**What is never copied.** Names, emails and member ids, roles, credentials, comments, notifications, stars, collections, drafts and the name of an AI author. Commit authors use an address under the reserved `.invalid` domain. It is the same for one member within a post and can't be linked to their other posts.

**Who can read a repository.** Only the post's owner and current co-editors, signed in as people. A repository holds versions that were never published, so readers of the post, other administrators and AI clients are refused. Access tokens are read-only and last 15 minutes. An administrator becomes a co-editor with "Edit" on a published post whose author deleted the account. **A clone made before someone lost access can't be recalled.**

The same people can download any copied version as a ZIP with its images. The archive says so when an image file is missing or changed; it never leaves one out silently.

**When a push gets no answer.** The database notes the commit before it is sent, and the same version always gives the same commit. Sending it again is therefore safe: a commit that did arrive is found and not added twice.

**When a repository holds something unexpected**, because somebody else wrote to it or the database was restored to an earlier point, nothing is overwritten. The post gets a new repository with all its versions, and the old one stays as it is.

**What is kept.** Moving a post to draft or revoking a member deletes no repository. When a member deletes their account, the repositories of deleted posts and of posts nobody else edits are deleted with it.

An image that only a working draft or an autosave uses can still be deleted on the page “Images and AI companions”. A restored autosave may then show a missing image. Images used by any version can't be deleted.
