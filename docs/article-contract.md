# Article contract v1

Apply migrations 0001, 0002 and 0003 in order. Keep each trigger intact when splitting on a line containing `-- next`. The reverse migration destroys article data and leaves R2 objects untouched. Reserve 0004 for W1, 0005 for A1 and 0006 for S1. Coordinate installation and migration wiring separately. No mail, Slack or other delivery runs during a save.

## W1 uses the same base revision for content and permissions

Import `memberArticles`, `memberMedia` and `parseArticle` from `@takazudo/zudo-team-posts/server`. Instantiate the services with the current bindings and original request on each call. A write requires a same-origin POST and active membership. Pass generated opaque operation keys unchanged across retries.

```ts
const articles = memberArticles(env, request)
const input = { title: "Release notes", topic: "News", summary: "Two changes", body: "## Changes\n日本語" }
const draft = await articles.save(input, {key: "draft-1", expected: 0, publish: false})
const saved = await articles.save(input, {id: draft.id, expected: draft.version, key: "publish-1", publish: true})
```

A successful write returns the post ID and next integer version. Content, title, topic and summary are a complete replacement. Keep the user's edits on a stale result. Fetch history, compare the latest version, then submit an intentional retry with a fresh key. Switching a permission with `share(id, memberId, allow, expected)` advances the same version. Only the owner can change editors. Authorized editors see all revisions of a shared document. A restore via `restore(id, revision, expected, key)` creates a new draft without changing permissions, author, published content or event. The read methods return the current publication via `read(id)` and editor-only snapshots via `read(id, revision)`. The highest history entry is the current editing head.

Use the parser's blocks, outline and asset IDs for preview. Headings normalize to NFC, use lowercase Unicode letters and numbers, and disambiguate repeated anchors with numeric suffixes. The v1 corpus in tests/articles.test.mjs covers heading collisions, pipe tables, HTTPS links, local images and asset cards. Use one link or image per line, for example `![Chart](asset:opaque-id)`. Use fenced code instead of expressions or imports. Note, Tip, Info and Warning accept simple text. Put `<Details title="Summary">` and `<Tabs>` with labelled `<TabItem label="Read">` blocks on separate lines. Use matching closing tags. The test checks the installed zudo-doc vocabulary. Tabs currently render as accessible disclosures. Inline emphasis and arbitrary HTML are outside this subset. Compatibility with an external renderer still needs independent confirmation.

Call `memberMedia(env, request).upload(file, label, folder, companionId?)` to get an opaque ID. Article images use the original dimensions. Companion images use a 128-pixel center crop. The local decoder accepts non-interlaced 8-bit RGB/RGBA PNG up to 5 MiB and two megapixels. JPEG and WebP require an explicit trusted ImageDecoder as the third argument to memberMedia. The packaged forms offer PNG. Reference counts include history. Replacing a companion image leaves article history unchanged. An interrupted storage operation may leave an unreferenced private object. Reconcile the database before pruning.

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

Use `feed({q, topic, kind, owner, cursor, oldest})` for published content. Keep the same filters and sort when passing the next cursor. Results contain at most ten items in first-publication order. Japanese search uses literal substring matching. The member API additionally supports starred and collection filters. Team Public is the default for a collection. A visibility change preserves stars and bookmarks.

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

Run `pnpm build` then `node --test tests/articles.test.mjs` for a disposable seeded Worker, separate member sessions, mock grant clients, private R2 and rollback checks. The signed-in feed is at `/?view=feed`. The current no-script policy supports explicit cursor navigation. Automatic scroll loading and persistent device preferences require separate host coordination.
