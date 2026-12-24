# Writing and personal preferences

Authenticated links open `/?view=write` or `/?view=write&id=<encoded post ID>`.
The member lifecycle service checks editing rights again on every load, sync,
checkpoint and publication. Agents never reach these surfaces. The editing
model, storage and publication rules are described in [editing history](history.md).

Preview uses the [article contract](article-contract.md). While the Markdown has
an error, such as a code block that isn't closed yet, it keeps the last article
that could be read and shows the error above it. The toolbar inserts headings, bold, italic,
lists, code blocks and images, and links to the public
[notation page](https://zudo-team-posts.zudolab.dev/notation.html).

Images can be pasted, dropped or chosen with Insert image. PNG, JPEG and WebP
up to 30 MiB work, and the browser shrinks an image over two megapixels before
the upload. The notice shows the new size.

## Working draft, Save and Publish

The writer keeps three operations apart.

| Action | What happens |
| --- | --- |
| Typing | A local recovery copy after about 500 ms, then a server sync of the shared working draft after the chosen pause (1, 3, 10 or 30 seconds, default 10) and at least once a minute while typing. Unchanged text is never sent. |
| Save, Ctrl/Cmd+S or Vim `:w` | Opens the checkpoint dialog. A name (1–100 characters) is required, notes (up to 1,200) are optional and visible only to editors. |
| Publish or Update | Confirms, then promotes the working draft to the team-visible article. Update is disabled while title, topic, summary and body equal the published version. |

The status menu next to Back offers Draft and Published. Choosing Draft for a
published post asks for confirmation and runs Move to draft, which removes team
and guest access at once. Unpublished changes links to the history comparison
(`/?view=history&id=<post>&compare=published`).

The header and the expanded editor show the sync state: Saving (local copy
pending), Saved locally, Syncing, Synced (only after the server acknowledged the
latest edits), Offline and Sync error. The header control opens the sync pause
and Sync now. The writer root carries `data-unsynced` while edits have not
reached the server.

New posts get a local ID (`/?view=write&draft=new-<uuid>`) until their first
sync creates the post; the address then changes to the post ID. Opening
`/?view=write` offers unfinished new posts from this device for recovery.

## Conflicts, retries and recovery

Each sync carries the draft revision it was based on and a request key. After a
network failure the same request is retried with the same key before newer
edits, so a lost acknowledgement never writes twice. The pending request is
stored with the local copy and replayed after a reload. A stale revision (another
tab or co-editor synced first) loads the server draft and merges edits that do
not overlap. Overlapping edits open a review dialog and pause syncing until each
field is resolved. When a version was recorded elsewhere (REST, MCP, sharing)
while the draft had edits, the writer merges that version before a checkpoint
or publication and then syncs with the new base. A revoked member keeps their
edits in the editor and on the device; syncing stops with Access lost.

A session lasts eight hours. When it ends while somebody writes, the editor says
so, keeps the edits on the device and links to the sign-in page in a new tab.
Once the same member has signed in, coming back to the editor, typing or Sync now
goes on without a reload. If somebody else has signed in, the editor sends
nothing, so that a text is never saved under another member's name.

Recovery copies live in local storage under
`team-posts:recovery:<origin>:<member>:<post or new-draft id>:article:<tab>`.
A copy from the same tab is restored on reload with its selection and expanded
state. Copies from other tabs are offered with Recover and Discard. A copy is
removed once the server acknowledged everything it holds.

Leaving the page stores the local copy and, for an existing post, sends the
pending sync with `keepalive`. Navigation that would lose unsynced edits without
a local copy is refused (`beforeunload` and `zfb:before-preparation`).

## Personal settings

Personal settings has two sections. General is the existing `/account` page.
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
sync pause. Its live sample has its own text and undo history and never creates
checkpoints. Reset editor settings restores the defaults and offers Undo.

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
   maximize and restore, press Escape and try Ctrl/Cmd+S. Check that no sync
   runs and no checkpoint dialog opens during composition, and the candidate
   window gets Escape first. Commit the conversion, verify the text appears once
   and syncs, undo and redo. Repeat in Vim insert mode, exit to normal mode and
   use `:w`.
2. On a physical phone, keep the software keyboard visible while selecting
   text, switching Write and Preview, rotating, maximizing and restoring.
   Check caret, selection, scroll, focus, touch targets and keyboard clearance.
   Put the phone offline, edit, reload, reconnect and confirm the edit syncs once.
3. Record device, OS, browser, input method, build revision, observed results
   and matching light and dark screenshots for independent review.
