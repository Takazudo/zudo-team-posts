# Writing and personal preferences

Authenticated links open `/?view=write` or `/?view=write&id=<encoded post ID>`.
The member article service checks editing rights again when loading or saving.
An ordinary New post click inside the writer goes through its existing discard
confirmation. Opening a separate tab leaves the current draft intact.

The host pins `@takazudo/zudo-editor` at 0.1.4. It uses the existing article,
version, sharing and private media services. W1 needs no migration 0004 and
changes no migration registrations. Preview uses the [article contract](article-contract.md).
Use headings, fenced code and standalone asset lines. Inline emphasis markers
remain literal text, so the toolbar omits the prototype's bold and italic actions.

On the default authenticated account page a small integrity-checked script
enables the Vim checkbox when JavaScript is available. It uses the same
`team-posts:<member-id>:vim` key as the toolbar, with `on` and `off` values
in local storage. Other tabs for that member receive storage events. Custom
Studio hosts should pass the current member ID as the mount scope and dispose
of the previous mount on viewer changes. Signed-out and custom account pages
receive no additional script permission.

## Interrupted saves

When a response is lost, the writer keeps the attempted snapshot separate
from the current text. The next save checks the original request key against
the signed-in member’s receipts. A recorded revision becomes the new base
only after an authorized revision read. Without a receipt, reuse the key to
prevent a late response from creating a duplicate post. The draft action
never resends a publication. To publish newer text, choose Publish or Update
and confirm the current text in the review dialog. Restoring earlier text
only changes the editor.

Escape and Cancel leave the recovery copy in this tab’s session storage.
Later edits use another slot so both copies can be reviewed on reload.
Recover or discard each deferred copy explicitly. Closing the tab can clear
local recovery data.

## Review on a local packaged Worker

After `pnpm build`, run `node tests/writing.mjs` with Chromium. The composition
events in this suite are synthetic. Use disposable local members and synthetic
text for these separate device checks.

1. With a native Japanese IME, compose in the title, summary and body. While
   the candidate list is open, cross 863 and 864 CSS pixels of editor width,
   maximize and restore, press Escape and try Save. Check that no partial
   revision is stored and the candidate window gets Escape first. Commit the
   conversion, verify the text appears once, undo and redo, then save. Repeat
   in Vim insert mode, exit to normal mode and use `:w`.
2. On a physical phone, keep the software keyboard visible while selecting
   text, switching Write and Preview, rotating, maximizing and restoring.
   Check caret, selection, scroll, focus, touch targets and keyboard clearance.
   Insert a private test image, cancel New post, then save and reload. Confirm
   the image and text remain intact and the published revision is unchanged.
3. Record device, OS, browser, input method, build revision, observed results
   and matching light and dark screenshots for independent review.
