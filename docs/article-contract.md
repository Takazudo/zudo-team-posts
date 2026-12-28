# Article contract

Apply the migrations in the order of the list that `@takazudo/zudo-team-posts/migrations` exports. Each entry has `id`, `up`, `down` and `checksum`, the SHA-256 of the up file followed by the down file. Split a file only on a line containing `-- next`, so that each trigger stays whole.

`GET /ready` answers 204 when every listed migration is registered with its checksum and the identity, configuration and media checks pass. Otherwise it answers an empty 503. Keep a deployment out of service until then.

The down migrations destroy article data and leave the R2 objects. Migration 0008 adds drafts, checkpoints, comments and notifications; 0009 makes saved versions immutable; 0017 adds the Git copies of every version; 0018 gives everybody their own unsaved text and makes Git the place where versions are saved; 0019 lets an operator remove old texts that Git has. They are explained in [editing history](history.md). Saving never sends mail, Slack messages or anything else.

## Member services

Import `memberArticles`, `memberMedia` and `parseArticle` from `@takazudo/zudo-team-posts/server`. Instantiate the services with the current bindings and original request on each call. A write requires a same-origin POST and active membership. Pass generated opaque operation keys unchanged across retries.

```ts
const articles = memberArticles(env, request)
const input = { title: "Release notes", topic: "News", summary: "Two changes", body: "## Changes\n日本語" }
const draft = await articles.save(input, {key: "draft-1", expected: 0, publish: false})
const saved = await articles.save(input, {id: draft.id, expected: draft.version, key: "publish-1", publish: true})
```

A successful write returns the post ID and next integer version. Content, title, topic and summary are a complete replacement. Keep the user's edits on a stale result. Fetch history, compare the latest version, then submit an intentional retry with a fresh key. The read methods return the current publication via `read(id)` and editor-only snapshots via `read(id, revision)`. The highest history entry is the current editing head. To restore an older version, save its snapshot as a new one.

Use `drafts(cursor?)` for the viewer's unpublished changes, including documents shared with that viewer. It returns up to 20 items in descending head sequence with a nullable `next` cursor. A row includes id, owner, version, published revision or null, title, recorded time and seq. Fetch the editing snapshot with `read(row.id, row.version)`. The article's `first_seq` stays null until first publication. The page My posts is at `/?view=drafts`.

Call `editors(id)` to see who may edit a post. It returns `{owner, head, sharing, coEditors: [{id, name}]}` to the owner and active co-editors, who see all versions of the post. Only the owner can change editors, with `share(id, memberId, allow, expected)`. `expected` is the `sharing` just read, not the version, because such a change adds no version. Refresh the list after a stale result. Removing access removes the item from the co-editor's drafts and makes the editor list unavailable. Neither method is present on the grant API.

### Article notation

`parseArticle(body)` returns `{blocks, assets, outline}` and throws `ArticleError("invalid", "Line N: …")` with the line and the fix for anything it refuses. Saving, publishing, comments, REST and MCP all call it, so one body is accepted or refused the same way everywhere.

The parser is markdown-it with markdown-it-cjk-friendly, so `**日本語。**です` is bold. It accepts headings 1 to 6, bold, italic, strikethrough, inline code, links, HTTPS addresses, nested lists, task lists, quotes, tables with alignment, rules and fenced code with a language and `title="…"`. A single newline is a line break. Admonitions are `:::note[Title]` or `<Note title="Title">` for Note, Tip, Info, Warning, Danger and Caution. `Details`, `Tabs` with `TabItem`, and `CodeGroup` hold Markdown too. Tabs do not nest.

The source is never evaluated. HTML, unknown components, attributes that are not plain quoted text, links other than `https:`, `#heading` and `asset:<id>`, and images other than `asset:<id>` are refused. The author's text only ever becomes text, and the page and the previews draw the same result. `lowlight` colours known languages with nine `syntax-*` roles. Longer code, very long lines and unknown languages stay plain.

Blocks are `heading`, `paragraph`, `code`, `quote`, `list`, `table`, `rule`, `admonition`, `details`, `tabs`, `image` and `asset`; inline nodes are `text`, `code`, `strong`, `emphasis`, `strike`, `link`, `asset`, `image` and `break`. Code that reads the blocks of 0.6 needs a change: a notice was `{kind: "Note", label, text}` and is now `{kind: "admonition", variant, label, children}`, details hold `children`, and one `tabs` block holds its `items`.

Bodies saved by earlier versions keep their reading. Indentation is not code, `---` under a line of text is not a heading, and a table ends at the first line without a pipe. Unused `[1]: https://…` lines stay visible, and so does one whose address isn't allowed. The remaining differences are small: a source directly below one whose address isn't allowed now counts, a line directly after a list item now belongs to that item, a fence with four backticks inside a three-backtick fence closes it, a line that begins with `::: word` opens a block, and a list, quote or heading inside a notice, details or tab is now drawn as one. If a stored body does not parse any more, pages show it as written and it can still be edited.

Headings normalize to NFC, preserve underscores and use lowercase Unicode letters and numbers. Nested IDs include the nearest parent’s resolved ID. Repeats start at `-1`. For example, `### Other` under the second `## Alpha` resolves to `alpha-1-other`, and `## A_B` resolves to `a_b`. The reader reserves `content` and `save` and skips already occupied IDs, including explicit suffix collisions. The reader turns `Tabs` and `CodeGroup` into keyboard tabs with Left, Right, Home and End, and sets with the same `groupId` switch together. Without scripting every tab is shown under its label, and code has no copy button.

When importing from zudo-doc, upload images locally and replace each source with its returned `asset:` ID. `HtmlPreview`, Mermaid and math are not supported.

Call `memberMedia(env, request).upload(file, label, folder, companionId?, smallCopy?)` to get an opaque ID. Article images use the original dimensions. Lists show a small copy, up to 192 pixels wide and high, which is stored as `articles/<id>.small`. Companion images use a 128-pixel center crop. The local decoder accepts non-interlaced 8-bit RGB/RGBA PNG up to 5 MiB and two megapixels, and makes the small copy, also later when it is missing.

A Worker cannot scale a JPEG, so an article image stays a JPEG only if `smallCopy`, a JPEG too, comes with it. The limits are the same. The Worker removes all metadata, also the color profile and the rotation, so the image must be upright and sRGB. Any other JPEG, and every WebP, requires an explicit trusted ImageDecoder as the third argument to memberMedia and fails with a codec error without one. Direct server support requires an approved decoder adapter.

The editor (paste, drop and Insert image) and the Images page accept PNG, JPEG and WebP up to 30 MiB and share one rule, `scripts/writing/picture.ts`. The browser draws a JPEG upright and sends it as JPEG. It also sends an opaque PNG or WebP as JPEG when that takes less than a quarter of the PNG, as with photos but not with screenshots, or when the PNG would be over 5 MiB. A PNG up to 100 kB stays one. Everything else, and an image for a companion, is sent as PNG with its transparency, unchanged if the Worker accepts it and it carries no EXIF data. An animated file gives its first frame. An image over two megapixels is scaled down to fit, and further if its file is still over 5 MiB; nothing is scaled up. Without scripting, and in a browser that hides canvas data from pages as Tor Browser does, only a PNG within the Worker’s limits works.

The Worker validates and re-encodes a PNG before storage. No external image service is contacted. `list()` reports `uses` as the number of posts whose versions or unsaved texts contain the asset, so history keeps an image in use and several versions of one post count once. Replacing a companion image leaves article history unchanged. An interrupted storage operation may leave an unreferenced private object. Reconcile the database before pruning, and delete an image and its small copy together.

## Client services

Team settings → Connected apps → **Show AI names and icons** defaults to off. In that state, member and agent article results return null for `agent` and `image`. The responsible member, `isAgent` and author filters remain available. Search ignores hidden AI names. Portrait management and reads are unavailable even to owners. Stored names and portraits return when enabled. Only signed-in members can see companion images. Public readers and connected apps can see names when enabled.

A new post created while off remains unnamed. A supplied name is still validated and included in replay checks. Simulated summaries use the setting in effect when the summary is prepared.

Use `agentArticles(env, resolveGrant)` for both REST and MCP. The server callback must verify the credential, intended audience, installation, expiry, revocation and consent on every call. Return null on denial. For a synthetic test use the following shape.

```ts
const api = agentArticles(env, async () => ({
  member: seededMemberId, client: "synthetic-client",
  scopes: ["read", "draft", "publish"], expiresAt: Date.now() + 60000
}))
const result = await api.save({title: "Summary", body: "Checks passed.", agentName: "Notebook"},
  {expected: 0, publish: true, key: "request-1"})
```

Read grants see published articles through read and feed. With the draft scope, `read` returns an article that the same client created for the same member as it was last saved, also before it is published, and `ownDrafts(cursor)` lists those with saved text nobody published yet. Agent writes require draft or publish scope respectively. They cannot update another client's posts or attach private assets, but they may keep the images of the version they pass as `expected`. The optional name is accepted only on creation. Omit it for unnamed AI. A name is trimmed, NFC-normalized, case-sensitive and limited to 48 code points. The authenticated owner and client determine the replay namespace. The same key and normalized content across transports return the original result. Author identity and name remain fixed. The current image is resolved separately for the member and name.

Use `feed({q, topic, kind, owner, cursor, oldest, mostStars})` for published content. Keep the same filters and sort when passing the next cursor. Results contain at most ten items in first-publication order by default. For Most stars use `mostStars: true` without oldest. The opaque cursor then uses star count followed by descending first-publication sequence to break ties. Changing a reaction may move a row between pages. Restart at the first page for a fresh ranking. A search splits `q` on white space, including the full-width space, and an article must contain every word somewhere in its title, summary, topic, author names or body. The first ten words count and `q` holds at most 200 characters. Words match literally inside longer ones, which also suits Japanese, and A–Z ignore case. A word in full-width letters or half-width kana also finds its usual form. The member API additionally supports starred and collection filters. Team Public is the default for a collection. A visibility change preserves stars and bookmarks.

## Notifications about first publications

No policy row means disabled. The single tp_notification_policy row uses singleton 1, destination, increasing version, enabled 0 or 1, authors all/human/agent and excerpt 80 or 180. A first publication adds at most one tp_outbox row with post, revision (tp_versions.seq), frozen destination, policy_version, excerpt, pending status, attempts 0 and nullable retry_at. Join through revision to read the first accepted content. Derive origin from the immutable client field. Empty means human. The companion image is never part of a delivery.

Before sending anything, check the visibility, author filter, policy version and destination again, and suppress events of a disabled or changed policy. A result that is unknown must never be sent again. This version only records events; the [local simulation](notification-simulation.md) is the only consumer.

## Failure cases

| ArticleError code | Caller action |
| --- | --- |
| invalid | Correct the field or unsupported syntax before saving |
| unavailable | Return a uniform denial without object details. A message other than the code says that an image, a person or a version is the reason |
| stale | Refresh the editing head and preserve the local draft |
| replay | Reject changes to an existing request key |
| in-use | Keep referenced media |
| codec | Offer a supported format and preserve the current image |
| setup | Set the Artifacts bindings. Nothing can be saved without them |
| unsaved | Send the same request again. Nothing was saved |
| checking | Send the same request with the same key again. It finds out whether the version was saved |
| stopped | Ask an administrator. Git holds versions that the database doesn't know, see **Team settings → Saved versions** |
| unread | Try again later. The text of this old version is only in Git, which didn't answer |

## Reader pages

The signed-in feed is at `/?view=feed`. Every reader page works without scripting. With scripting, links between reader pages replace only the parts that differ, and the controls around them keep their place and focus. Because the policy of the first page governs every page swapped in after it, all member reader pages share one content security policy, which includes the comment composer. The writer, account pages, form posts and pages with other scripts load in full.

- Mark a part that changes on its own, such as the posts below the feed tabs, with `data-outlet` and a name, and `data-query` with the address parameters that choose its content.
- Mark an element with `data-unsynced` while a page holds edits that have not reached the server. The next link then loads in full, so the edits are sent first.

The normal Load more link retains filters, sort and cursor. With scripting, a near-viewport observer appends the next SSR batch. A failed request leaves the explicit link available. The device stores layout, loading, sidebar and desktop outline preferences per member. They never appear in the address; without scripting the feed uses the blog layout. Sort, filters and search choose the posts, so they are in the address once chosen and are not remembered. The header search opens a panel while the visitor types. It loads `/?view=feed&q=…&panel=1`, or `/public?q=…&panel=1` for guests: a private HTML fragment with 24 posts, the number of matches, their topics and the next cursor, under the same access checks as the feed. The panel has the feed’s layout preference. Its query, filters and position stay in the history entry and never in the address; Enter opens the ordinary feed address, which can be shared and needs no scripting. History entries store page count and vertical offset so Back can fetch authorized pages again. The position can change when the published list changes. The numeric `saved` field indicates a bookmark in one of the viewer's collections. Agent reads return zero for both `saved` and `starred`.

## External reading is one team-wide setting

Migration 0006 adds the site setting and a decision log. Its up/down SHA-256 is `6fb1af09fdac80b859c7eba6874bf665504d108b641bfed0609abf868456763a`. New installations start private. Reversing this step destroys the public policy and its audit trail. Back up D1 before an upgrade.

Migration 0010 removes the per-article approvals of earlier versions. Its up/down SHA-256 is `30a7d0ca1ceb774350ba3236b379969f0289d5f6a9cb0e262f8dee1b9fee5c53`. If public reading is on and any published article was not approved, the migration turns public reading off, so an upgrade never opens an article by itself. Public reading then explains this to the administrator, who can turn it on again. If every published article was approved, public reading stays on. Until the matching runtime is deployed, the earlier runtime answers public pages with 503. Article URLs now use the article id, so links shared from an earlier version return 404.

Migration 0011 adds `tp_members.theme`, the theme a member chose. Its up/down SHA-256 is `6b8b0d1215b3cf4e10d7ec1ad0d9181ede7920e1efec8dd0fafc8df2839aaed9`. An empty value leaves the theme to the browser. Until it is applied, signed-in pages of the matching runtime do not work and `GET /ready` returns 503. Reversing it forgets the chosen themes and nothing else.

The admin form posts to `/?view=public` on the canonical origin with the current site generation. Every successful decision advances the generation. D1 checks the actor's current role and the generation in the audit insert. A trigger changes visibility in the same transaction. The audit row retains the actor, action and timestamp.

While public reading is on, everyone can read every published version: title, summary, topic, author name, supported article blocks and referenced images. The first page shows visitors the same team feed as members, without account, writing or settings links. Drafts, unpublished changes, withdrawn articles, comments, stars, collections, email addresses and the member list stay private. Moving an article to draft hides it at once. Copies already saved by readers cannot be recalled. A team collection marked Public remains internal. REST, MCP and Slack do not manage external reading or receive new events from it.

While public reading is off, a signed-out visitor gets only the sign-in page, or a Not found page with a sign-in button on public addresses. Both are the same whether or not the requested article exists, and say nothing about the team.
