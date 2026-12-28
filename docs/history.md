# Editing history and publication

Typing, saving and publishing are three separate operations.

| Operation | What it records | Visible to |
| --- | --- | --- |
| Typing | Your own unsaved text, backed up by itself | You |
| Save | A new version: a commit in the Git repository of the post | Owner and active co-editors |
| Publish, Update, Move to draft | Which version the team reads | Team readers see only the published version |

## Unsaved text

Everybody who may edit a post has their own unsaved text. It is backed up in the database while they type, so it is there after a crash or on another device, and nobody else can read it. It isn't history: the backups are deleted as soon as a Save that contains them is confirmed.

"Discard autosaved changes" goes back to the last Save. A post that was never saved goes away completely.

## Save

A Save is done when its commit is confirmed in Git. Until then the editor says that it is still saving, and typing can go on. If Git can't take the commit, nothing is saved, the unsaved text stays, and the message says why.

A comment is optional, has up to 100 characters, and can be added or changed later in History. Without one, History says what changed, such as "Edited “Print schedule”". The comment in the commit stays the first one, because a commit never changes.

Saving text that equals the newest version makes no new version.

If somebody else saved in the meantime, the editor combines both texts and saves the result. When both changed the same part, it asks which text to keep.

REST and MCP clients save the same way: each write is a version of its own.

Changing who may edit adds no version. Before migration 0017 it did, and the history hides those versions.

## Publication

Publish and Update show the newest saved version to readers at once. They are off while anything is unsaved, and when readers have that version already.

The date of a post is the time of its last Publish or Update, not of the Save.

Move to draft takes the post out of feeds, reading, stars, bookmarks and guest pages at once. History, stars, collections and comments are kept.

Publishing such a post again keeps its first position in the feed and sends no second Slack summary. If public reading is on, guests can read it again.

## Restore

Restore puts an older version into the editor as unsaved text. Save to keep it, or choose Undo in the message. Versions are never rewritten, and readers see no change until someone publishes.

## Comments and notifications

Members comment on published posts with 1–3,000 characters. They can delete their own comments, and administrators can delete any. Such a comment goes for everybody, with the notifications about it, and nothing brings it back. Moving a post to draft hides its comments without deleting them. Revoked members, guests, REST and MCP clients can't read comments, their number or notifications.

Members are notified about comments, versions that a co-editor saved with a comment, and publication changes on posts they own or co-edit. Nobody is notified about their own actions or about autosaves. Notifications about a post stop when the member may no longer edit it.

## Upgrade and rollback

**0019** prepares the removal of old data from the database, and removes nothing itself. [Setup](setup.md#upgrade-from-019) has the steps.

**0018** gives everybody their own unsaved text. A draft that was shared goes to the member who edited it last. Apply it, then deploy the app; the earlier app can't back up typing in between. Going back is possible: apply its down migration and deploy the earlier app. Every version stays. Of several people's unsaved texts the latest becomes the shared draft, and the others become autosaves.

**0008** is additive and keeps the checksums of 0001–0007. Existing posts need no data migration: a post without a draft reads its latest version, and existing versions appear in the history. The migration replaces the `tp_commit_revision` trigger; its reverse step restores the 0003 definition exactly and drops the new tables. Rolling back discards drafts, checkpoint names, comments and notifications, and a post moved to draft stays unpublished. Back up D1 before either direction and test the restore separately.

## Git history in Cloudflare Artifacts

Every post has a private Git repository, and it is where the versions are saved: a version exists once its commit does. [Setup](setup.md#saved-versions-in-git) explains what a host needs. The database keeps a copy of each version for reading and search. An operator can remove the copies of old versions; History then reads them from Git. [Setup](setup.md#make-the-database-smaller) explains how, and how to bring them back.

Versions from before the upgrade are copied in the background. Until a post is complete in Git, its new versions are saved in the database first and copied after the others.

**What becomes a commit.** One commit per version, whether it was saved, published or written by a client. Versions with the same text share a commit. Autosaves and Move to draft make none.

**What a commit holds.** `article.md` has the title, summary and topic as JSON strings between two `---` lines, followed by the text. `.zudo-artifacts/assets.json` lists the images with their checksums; the image files stay in private storage. The message is the comment, or `Update "Title"` without one. These lines at its end make it possible to rebuild the versions from Git:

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

**When a push gets no answer.** The database notes the commit before it is sent, and the same Save always gives the same commit. The app looks for it, or sends it again, before it does anything else with the post. A commit that did arrive is found and not added twice. This also finishes a Save that was cut off, the next time somebody opens or saves the post.

**When Git has versions that the database doesn't**, for example after the database was [restored to an earlier point](setup.md#backups), nothing is overwritten, and the next Save of that post is refused. **Team settings → Saved versions** then lists it, and **Try again** adds the missing versions from Git. If the two have no version in common, the post gets a new repository with the versions of the database, and the old one stays as it is.

**What is kept.** Moving a post to draft or revoking a member deletes no repository. Deleting a post deletes its repository. When a member deletes their account, the repositories of posts that go and of posts nobody else edits are deleted with it.

Turning off **Show AI names and icons** hides existing companion names and pictures without changing past versions or the words in a post. Turning it back on restores them. Posts created while off keep their unnamed AI credit.

An image can be deleted on the Images page when no version and nobody's unsaved text uses it.
