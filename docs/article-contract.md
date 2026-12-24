# Article contract v1

Apply the migrations in the order of the list that `@takazudo/zudo-team-posts/migrations` exports. Each entry has `id`, `up`, `down` and `checksum`. Keep each trigger intact when splitting on a line containing `-- next`. The reverse migration destroys article data and leaves R2 objects untouched. W1 leaves 0004 unused. A1 adds 0005 for connections. The runtime requires the registered up/down checksums of every listed migration, the posts, connections and invitations tables and the six 0008 triggers, and the `tp_git_settings` row and seven triggers of 0009. Before 0005, or with a missing or mismatched ledger entry, `GET /ready` returns an empty private 503. After registration it returns 204 only when the existing identity, configuration and media checks pass. Keep empty deployments out of service until then. The generated initializer and isolated host both register 0006 to 0011 after 0005. Migration 0009 adds the optional Git history capture tables and makes saved versions immutable; see [Git checkpoint history](git-history-design.md). Migration 0008 adds working drafts, checkpoints, publication records, comments and notifications; see [editing history](history.md). The SHA-256 for 0005 is `9e511fc8f4a7b3203b7323e29100c727a562813aee73c6652886cc8ffdc25a62`. The SHA-256 of 0003.sql followed immediately by 0003.down.sql is `0a8483571420656b6cc7cf3f2b13f8f59e831e4a23c66168230bd9aefe16b463`. No mail, Slack or other delivery runs during a save.

## W1 uses the same base revision for content and permissions

Import `memberArticles`, `memberMedia` and `parseArticle` from `@takazudo/zudo-team-posts/server`. Instantiate the services with the current bindings and original request on each call. A write requires a same-origin POST and active membership. Pass generated opaque operation keys unchanged across retries.

```ts
const articles = memberArticles(env, request)
const input = { title: "Release notes", topic: "News", summary: "Two changes", body: "## Changes\n日本語" }
const draft = await articles.save(input, {key: "draft-1", expected: 0, publish: false})
const saved = await articles.save(input, {id: draft.id, expected: draft.version, key: "publish-1", publish: true})
```

A successful write returns the post ID and next integer version. Content, title, topic and summary are a complete replacement. Keep the user's edits on a stale result. Fetch history, compare the latest version, then submit an intentional retry with a fresh key. Switching a permission with `share(id, memberId, allow, expected)` advances the same version. Only the owner can change editors. Authorized editors see all revisions of a shared document. A restore via `restore(id, revision, expected, key)` creates a new draft without changing permissions, author, published content or event. The read methods return the current publication via `read(id)` and editor-only snapshots via `read(id, revision)`. The highest history entry is the current editing head.

Use `drafts(cursor?)` for the viewer's unpublished changes, including documents shared with that viewer. It returns up to 20 items in descending head sequence with a nullable `next` cursor. A row includes id, owner, version, published revision or null, title, recorded time and seq. Fetch the editing snapshot with `read(row.id, row.version)`. The article's `first_seq` stays null until first publication. The Drafts view is at `/?view=drafts`.

Call `editors(id)` to read the current permission version. It returns `{owner, version, coEditors: [{id, name}]}`. The owner and active co-editors may read it. Only the owner can call `share`. Refresh the list after a stale result. Removing access removes the item from the co-editor's drafts and makes the editor list unavailable. Neither method is present on the grant API.

### Article notation

`parseArticle(body)` returns `{blocks, assets, outline}` and throws `ArticleError("invalid", "Line N: …")` with the line and the fix for anything it refuses. Saving, checkpoints, publishing, comments, REST and MCP all call it, so one body is accepted or refused the same way everywhere. `src/notation.ts` is the single list of components, attributes and limits. The parser and the guide for AI clients read it.

The parser is markdown-it with markdown-it-cjk-friendly, so `**日本語。**です` is bold. It accepts headings 1 to 6, bold, italic, strikethrough, inline code, links, HTTPS addresses, nested lists, task lists, quotes, tables with alignment, rules and fenced code with a language and `title="…"`. A single newline is a line break. Admonitions are `:::note[Title]` or `<Note title="Title">` for Note, Tip, Info, Warning, Danger and Caution. `Details`, `Tabs` with `TabItem`, and `CodeGroup` hold Markdown too. Tabs do not nest.

The source is never evaluated. HTML, unknown components, attributes that are not plain quoted text, links other than `https:`, `#heading` and `asset:<id>`, and images other than `asset:<id>` are refused. The parser returns typed blocks, `src/view.ts` turns them into a fixed set of elements and attributes, and the author's text only ever becomes text. The server pages and the browser previews draw that same result. `lowlight` colours known languages with nine `syntax-*` roles. Longer code, very long lines and unknown languages stay plain.

Blocks are `heading`, `paragraph`, `code`, `quote`, `list`, `table`, `rule`, `admonition`, `details`, `tabs`, `image` and `asset`; inline nodes are `text`, `code`, `strong`, `emphasis`, `strike`, `link`, `asset`, `image` and `break`. Code that reads the blocks of 0.6 needs a change: a notice was `{kind: "Note", label, text}` and is now `{kind: "admonition", variant, label, children}`, details hold `children`, and one `tabs` block holds its `items`.

Bodies saved by earlier versions keep their reading. Indentation is not code, `---` under a line of text is not a heading, and a table ends at the first line without a pipe. Unused `[1]: https://…` lines stay visible. The remaining differences are small: a line directly after a list item now belongs to that item, a fence with four backticks inside a three-backtick fence closes it, a line that begins with `::: word` opens a block, and a list, quote or heading inside a notice, details or tab is now drawn as one. If a stored body does not parse any more, pages show it as written and it can still be edited.

Headings normalize to NFC, preserve underscores and use lowercase Unicode letters and numbers. Nested IDs include the nearest parent’s resolved ID. Repeats start at `-1`. For example, `### Other` under the second `## Alpha` resolves to `alpha-1-other`, and `## A_B` resolves to `a_b`. The reader reserves `content` and `save` and skips already occupied IDs, including explicit suffix collisions. The reader turns `Tabs` and `CodeGroup` into keyboard tabs with Left, Right, Home and End, and sets with the same `groupId` switch together. Without scripting every tab is shown under its label, and code has no copy button.

When importing from zudo-doc, upload images locally and replace each source with its returned `asset:` ID. `HtmlPreview`, Mermaid and math are not supported.

Call `memberMedia(env, request).upload(file, label, folder, companionId?)` to get an opaque ID. Article images use the original dimensions. Companion images use a 128-pixel center crop. The local decoder accepts non-interlaced 8-bit RGB/RGBA PNG up to 5 MiB and two megapixels. JPEG and WebP require an explicit trusted ImageDecoder as the third argument to memberMedia. The editor (paste, drop and Insert image), the Assets page and companion images accept PNG, JPEG and WebP up to 30 MiB and share one rule, `scripts/writing/picture.ts`. A PNG the Worker accepts is sent unchanged, unless it carries EXIF data. Any other file is decoded in the browser, drawn upright with its transparency and sent as PNG. An animated file gives its first frame. An image over two megapixels is scaled down to fit, and further if its PNG is still over 5 MiB; nothing is scaled up. Without scripting the forms accept only a PNG within the Worker’s limits. The Worker validates and re-encodes the PNG before storage. A raw JPEG or WebP sent directly to the default Worker fails with a codec error. Direct server support requires an approved decoder adapter. No external image service is contacted. `list()` reports `uses` as the number of posts whose current or earlier versions reference the asset, so history keeps an image in use and several versions of one post count once. Replacing a companion image leaves article history unchanged. An interrupted storage operation may leave an unreferenced private object. Reconcile the database before pruning.

## A1 resolves the grant at each operation

Use `agentArticles(env, resolveGrant)` for both REST and MCP. The server callback must verify the credential, intended audience, installation, expiry, revocation and consent on every call. Return null on denial. For a synthetic test use the following shape.

```ts
const api = agentArticles(env, async () => ({
  member: seededMemberId, client: "synthetic-client",
  scopes: ["read", "draft", "publish"], expiresAt: Date.now() + 60000
}))
const result = await api.save({title: "Summary", body: "Checks passed.", agentName: "Notebook"},
  {expected: 0, publish: true, key: "request-1"})
```

Read grants see published articles through read and feed. Agent writes require draft or publish scope respectively. They cannot attach private assets or update another client's posts. The optional name is accepted only on creation. Omit it for unnamed AI. A name is trimmed, NFC-normalized, case-sensitive and limited to 48 code points. The authenticated owner and client determine the replay namespace. The same key and normalized content across transports return the original result. Author identity and name remain fixed. The current image is resolved separately for the member and name.

Use `feed({q, topic, kind, owner, cursor, oldest, mostStars})` for published content. Keep the same filters and sort when passing the next cursor. Results contain at most ten items in first-publication order by default. For Most stars use `mostStars: true` without oldest. The opaque cursor then uses star count followed by descending first-publication sequence to break ties. Changing a reaction may move a row between pages. Restart at the first page for a fresh ranking. A search splits `q` on white space, including the full-width space, and an article must contain every word somewhere in its title, summary, topic, author names or body. The first ten words count and `q` holds at most 200 characters. Words match literally inside longer ones, which also suits Japanese, and A–Z ignore case. The member API additionally supports starred and collection filters. Team Public is the default for a collection. A visibility change preserves stars and bookmarks.

## S1 consumes only eligible first publications

S1 owns admin authorization and approved destination selection. No policy row means disabled. The single tp_notification_policy row uses singleton 1, destination, increasing version, enabled 0 or 1, authors all/human/agent and excerpt 80 or 180. A first publication adds at most one tp_outbox row with post, revision (tp_versions.seq), frozen destination, policy_version, excerpt, pending status, attempts 0 and nullable retry_at. Join through revision to read the first accepted content. Derive origin from the immutable client field. Empty means human. The companion image is never part of a delivery.

Before transport, recheck current visibility, author filter, policy version and approved destination. Suppress disabled or changed policies. S1 owns leasing, ambiguous result reconciliation, escaped plain text, excerpt limits, retries and fake transports. The v1 service only records an event.

## Failure cases

| ArticleError code | Caller action |
| --- | --- |
| invalid | Correct the field or unsupported syntax before saving |
| unavailable | Return a uniform denial without object details |
| stale | Refresh the editing head and preserve the local draft |
| replay | Reject changes to an existing request key |
| in-use | Keep referenced media |
| codec | Offer a supported format and preserve the current image |

Run `pnpm build` then `node --test tests/articles.test.mjs` for a disposable seeded Worker, separate member sessions, mock grant clients, private R2 and rollback checks. The signed-in feed is at `/?view=feed`. Each reader page works without scripting. The package includes a fixed script and licensed Inter bytes. The Worker computes SHA-256 from the exact script text. Only authenticated reader HTML enables that script hash and same-origin font and fetch requests. Member and guest reader pages also load a pinned navigation bundle from `/?view=navigation` with its own hash. The bundle is the same for everyone and holds no team data, so it is served signed out, behind the optional site password. It swaps reader pages in place with the ZFB client router, keeps the header and rail still and brings in only the content. Parts of a page that change on their own, such as the posts below the feed tabs, carry `data-outlet` with a name and `data-query` with the address parameters that choose their content. Between two pages with the same outlets only the innermost ones whose parameters differ are animated; the controls around them keep their place, scrolling and focus. When a page takes longer than 120 ms, a dark cover with a spinner fills the window until the page is ready. The writer, account pages, form posts and any page with another reader or other scripts load in full. Because the first page's policy governs every page swapped in after it, all member reader pages share one policy that includes the comment composer. Pages with unsynchronized edits mark an element with `data-unsynced`, which also forces a full load so the unload flush runs. Font CSS and font bytes pass through the member guard. Account, welcome and media responses retain the original policy.

The normal Load more link retains filters, sort and cursor. With scripting, a near-viewport observer appends the next SSR batch. A failed request leaves the explicit link available. The device stores layout, loading, sidebar and desktop outline preferences per member. They never appear in the address; without scripting the feed uses the blog layout. Sort, filters and search choose the posts, so they are in the address once chosen and are not remembered. The header search opens a panel while the visitor types. It loads `/?view=feed&q=…&panel=1`, or `/public?q=…&panel=1` for guests: a private HTML fragment with 24 posts, the number of matches, their topics and the next cursor, under the same access checks as the feed. The panel has the feed’s layout preference. Its query, filters and position stay in the history entry and never in the address; Enter opens the ordinary feed address, which can be shared and needs no scripting. History entries store page count and vertical offset so Back can fetch authorized pages again. The position can change when the published list changes. The numeric `saved` field indicates a bookmark in one of the viewer's collections. Agent reads return zero for both `saved` and `starred`.

## External reading is one team-wide setting

Migration 0006 adds the site setting and a decision log. Its up/down SHA-256 is `6fb1af09fdac80b859c7eba6874bf665504d108b641bfed0609abf868456763a`. New installations start private. Reversing this step destroys the public policy and its audit trail. Back up D1 before an upgrade.

Migration 0010 removes the per-article approvals of earlier versions. Its up/down SHA-256 is `30a7d0ca1ceb774350ba3236b379969f0289d5f6a9cb0e262f8dee1b9fee5c53`. If public reading is on and any published article was not approved, the migration turns public reading off, so an upgrade never opens an article by itself. Public reading then explains this to the administrator, who can turn it on again. If every published article was approved, public reading stays on. Until the matching runtime is deployed, the earlier runtime answers public pages with 503. Article URLs now use the article id, so links shared from an earlier version return 404.

Migration 0011 adds `tp_members.theme`, the theme a member chose. Its up/down SHA-256 is `6b8b0d1215b3cf4e10d7ec1ad0d9181ede7920e1efec8dd0fafc8df2839aaed9`. An empty value leaves the theme to the browser. Until it is applied, signed-in pages of the matching runtime do not work and `GET /ready` returns 503. Reversing it forgets the chosen themes and nothing else.

The admin form posts to `/?view=public` on the canonical origin with the current site generation. Every successful decision advances the generation. D1 checks the actor's current role and the generation in the audit insert. A trigger changes visibility in the same transaction. The audit row retains the actor, action and timestamp.

While public reading is on, everyone can read every published version: title, summary, topic, author name, supported article blocks and referenced images. The first page shows visitors the same team feed as members, without account, writing or settings links. Drafts, unpublished changes, withdrawn articles, comments, stars, collections, email addresses and the member list stay private. Moving an article to draft hides it at once. Copies already saved by readers cannot be recalled. A team collection marked Public remains internal. REST, MCP and Slack do not manage external reading or receive new events from it.

While public reading is off, a signed-out visitor gets only the sign-in page, or a Not found page with a sign-in button on public addresses. Both are the same whether or not the requested article exists, and say nothing about the team.
