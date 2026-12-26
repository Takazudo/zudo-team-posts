# Writing and personal preferences

Authenticated links open `/?view=write` or `/?view=write&id=<encoded post ID>`.
The member lifecycle service checks editing rights again on every load, sync,
Save and publication. Agents never reach these surfaces. The editing
model, storage and publication rules are described in [editing history](history.md).

Preview uses the [article contract](article-contract.md). While the Markdown has
an error, such as a code block that isn't closed yet, it keeps the last article
that could be read and shows the error above it. The toolbar inserts headings, bold, italic,
lists, code blocks and images, and links to the public
[notation page](https://zudo-team-posts.zudolab.dev/notation.html).

Images can be pasted, dropped or chosen with Insert image, one at a time. One that
is dropped beside the text lands at the cursor. PNG, JPEG and WebP up to 30 MiB
work, and the browser shrinks an image over two megapixels before the upload. The
notice shows the new size.

A photo is stored as JPEG, which takes about a tenth of the space of a PNG.
Screenshots of text and images with transparency stay PNG. The place, the time
and the camera of a photo are not stored.

A text copied from somebody else's post can't be saved with their images. Insert
the images yourself or remove them.

## Typing, Save and Publish

The writer keeps three operations apart.

| Action | What happens |
| --- | --- |
| Typing | A copy on the device after about 500 ms, then a backup on the server after the chosen pause (1, 3, 10 or 30 seconds, default 10) and at least once a minute while typing. Unchanged text is never sent. |
| Save, Ctrl/Cmd+S or Vim `:w` | Saves a new version at once, without a dialog. The message offers to add a comment. "Save with a comment…" in the "…" menu asks first. While a comment for an earlier version is open, adds it, too. |
| Publish or Update | Shows the newest version to readers at once. It is off while anything is unsaved. |

The filled button is the next step. A button that is working shows it inside
itself, and nothing on the page moves.

"Unsaved changes" next to the status opens the comparison with the last Save.
"Not updated yet" opens the one with the published version. The status menu
offers Draft and Published. Choosing Draft for a published post asks for
confirmation and runs Move to draft, which removes team and guest access at once.

The "…" menu also has "Discard autosaved changes" and "Go back to the published
version". Neither asks first; the message offers Undo for 12 seconds.

The author can delete a post, saved or not, in the "…" menu or in My posts. After
a question it goes for everybody, with its comments, versions, stars and places in
collections, and nothing brings it back. Images that the author added stay in the
author's list, because another post may use them. Co-editors can't delete a post.
One who has it open keeps the text on the screen.

The cloud next to the status says whether the text is backed up: a turning ring
while it is sent, a crossed-out cloud when it is offline or failed. It opens the
pause and Back up now. The writer root carries `data-unsynced` while edits have
not reached the server.

New posts get a local ID (`/?view=write&draft=new-<uuid>`) until their first
backup creates the post; the address then changes to the post ID. Opening
`/?view=write` offers unfinished new posts from this device for recovery.

## Conflicts, retries and recovery

Each backup carries the revision it was based on and a request key. After a
network failure the same request is sent again with the same key before newer
edits, so a lost answer never writes twice. The pending request is stored with the
local copy and sent again after a reload. When the same member typed in another
tab, the writer combines edits that do not overlap.

A Save first backs up the text, then asks for the version. If the answer is late,
the same request is sent up to three more times. After that the message says that
it isn't clear whether it was saved, and "Check again" finds out.

While a Save, Publish or Update is on its way, the browser asks before the page
closes. What was already sent, also a comment, is finished even then.

When somebody else saved a newer version, Save combines both texts and goes on.
Overlapping edits open a dialog, and Save goes on after "Use this text". Two
changes of one word, number or address always overlap, because parts of both could
make a new one that nobody wrote.

When a post is deleted or no longer shared, or its writer is revoked, backing up
stops with Access lost. What they typed stays in the editor, and the browser asks
before they leave the page. On iPhones and iPads only New draft and History can
ask. The copy on the device can only be opened again when the access comes back.
An editor that stayed open then goes on with the next change, Save or Back up now.

A session ends 30 days after the last visit, or when somebody signs out. When it
ends while they write, the editor says so, keeps the edits on the device and
links to the sign-in page in a new tab.
Once the same member has signed in, coming back to the editor, typing or
"Back up now" goes on without a reload. If somebody else has signed in, the
editor sends nothing, so that a text is never saved under another member's name.

Recovery copies live in local storage under
`team-posts:recovery:<origin>:<member>:<post or new-draft id>:article:<tab>`.
A copy from the same tab is restored on reload with its selection and expanded
state. Copies from other tabs are offered with Recover and Discard. Recover adds
the copy to the text in the editor and asks when both changed the same part. After
Cancel it is offered again the next time. A copy is removed once the server
acknowledged everything it holds.

Leaving the page stores the local copy and, for an existing post, sends the
pending backup. It arrives even when the page is closed, unless the text has more
than 64 KB. Navigation that would lose unsynced edits without
a local copy is refused (`beforeunload` and `zfb:before-preparation`).

## Your account

"Your account" has two sections. General is the `/account` page.
Editor is `/?view=settings&section=editor`, linked from General and from the
gear in the writer toolbar. Inside the writer the gear opens the same panel in
place and pushes its address, so Back to editor (or the browser Back button)
returns to the same editor instance with its draft, cursor, scroll, undo history
and expanded state intact. Loading the address directly renders the page on its
own; Back to editor then opens the post, whose local copy restores the cursor.

Preferences are stored per member in this browser profile under
`team-posts:<member-id>:editor` and validated on every read. The earlier
`team-posts:<member-id>:vim` value is migrated once. Changes reach other tabs
through storage events. The Editor section covers font family, size (10–24 px),
line height (1.2–2.4), padding, Automatic or Tabs preview layout, line wrapping,
line numbers, status bar, hanging indent, browser spellcheck, Vim mode and the
backup pause. Its live sample has its own text and undo history and never creates
versions. Reset editor settings restores the defaults and offers Undo.

The writer measures its own container: at 864 CSS pixels and wider (with the
Automatic layout) Markdown and Preview sit side by side with a resizable divider.
Narrower containers, or the Tabs layout, switch between Write and Preview.
Expanded mode covers the header and side navigation; Escape returns unless a
dialog, menu, IME composition or Vim normal-mode editing owns the key.

The General section keeps the Vim checkbox; it reads and writes the same stored
preferences.

## Review on a local packaged Worker

After `pnpm build`, run `node tests/writing.mjs` with Chromium and
`node --test tests/autosave.test.mjs`. The composition events in the browser
suite are synthetic. Use disposable local members and synthetic text for these
separate device checks.

1. With a native Japanese IME, compose in the title, summary and body. While
   the candidate list is open, cross 863 and 864 CSS pixels of editor width,
   maximize and restore, press Escape and try Ctrl/Cmd+S. Check that nothing
   is backed up or saved during composition, and the candidate
   window gets Escape first. Commit the conversion, verify the text appears once
   and is backed up, undo and redo. Repeat in Vim insert mode, exit to normal mode and
   use `:w`.
2. On a physical phone, keep the software keyboard visible while selecting
   text, switching Write and Preview, rotating, maximizing and restoring.
   Check caret, selection, scroll, focus, touch targets and keyboard clearance.
   Put the phone offline, edit, reload, reconnect and confirm the edit is backed up once.
3. Record device, OS, browser, input method, build revision, observed results
   and matching light and dark screenshots for independent review.
