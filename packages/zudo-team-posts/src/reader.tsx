import { page } from "./account.js";
import { historyRequest, historyView } from "./history.js";
import type { Bindings, Identity } from "./auth.js";
import { block, inlineCode } from "./blocks.js";
import {
	type Article,
	ArticleError,
	memberArticles,
	parseArticle,
} from "./domain.js";
import { Icon } from "./icons.js";
import { font } from "./inter.js";
import { memberMedia } from "./media.js";
import { notificationSettings } from "./notificationview.js";
import { released } from "./publication.js";
import { publicSettings } from "./publicview.js";
import { script } from "./resources.js";
import { Bell, commentRequest, inboxRequest, unreadCount } from "./inbox.js";
import { CommentSection, commentCounts } from "./comments.js";
import {
	Byline,
	FeedToolbar,
	Portrait,
	PostList,
	StudioMark,
} from "./studio.js";
import { memberLifecycle, type PostFilter } from "./lifecycle.js";
import {
	EditorSettings,
	historyHref,
	SyncStatus,
	writingRequest,
	writingView,
} from "./writer.js";
import { navigationCode, navigationHash } from "./writerbundle.js";

const href = (view: string, id = "") =>
	"/?view=" + view + "&id=" + encodeURIComponent(id);
function timestamp(recorded: number) {
	const date = new Date(recorded * 1000);
	const minutes = Math.max(
		0,
		Math.floor((Date.now() - date.getTime()) / 60000),
	);
	const label =
		minutes < 1
			? "Just now"
			: minutes < 60
				? minutes + "m ago"
				: minutes < 1440
					? Math.floor(minutes / 60) + "h ago"
					: date.toLocaleDateString("en-US", {
							month: "short",
							day: "numeric",
							timeZone: "UTC",
							year:
								date.getUTCFullYear() === new Date().getUTCFullYear()
									? undefined
									: "numeric",
						});
	return (
		<time datetime={date.toISOString()} title={date.toUTCString()}>
			·  {label}
		</time>
	);
}
function bookmark(p: Omit<Article, "body">) {
	return (
		<a
			href={href("post", p.id) + "&save=1#save"}
			aria-label={"Save to collection · " + p.title}
			data-saved={String(!!p.saved)}
		>
			<Icon name="bookmark" />
		</a>
	);
}
function credit(p: Omit<Article, "body">) {
	return (
		<Byline
			profile="query"
			member={{
				name: p.name,
				id: p.owner,
				image: p.avatar
					? "/account?image=" + encodeURIComponent(p.owner)
					: undefined,
			}}
			agent={
				p.isAgent
					? {
							id: p.id,
							name: p.agent ?? "",
							image: p.image ? href("media", p.image) : undefined,
						}
					: undefined
			}
		/>
	);
}
function creation() {
	return (
		<details>
			<summary class="new-collection">
				<Icon name="plus" />
				New collection
			</summary>
			<form method="post">
				<input
					required
					name="name"
					placeholder="Collection name"
					aria-label="Collection name"
				/>
				<select name="visibility" aria-label="Visibility">
					<option value="public">Public · team only</option>
					<option value="private">Private</option>
				</select>
				<button type="submit" name="action" value="create">
					Create
				</button>
			</form>
		</details>
	);
}
function visibility(id: string, shared: number) {
	return (
		<form method="post">
			<input type="hidden" name="id" value={id} />
			<input
				type="hidden"
				name="visibility"
				value={shared ? "private" : "public"}
			/>
			<button type="submit" name="action" value="visibility">
				{shared ? "Make private" : "Share with team"}
			</button>
		</form>
	);
}
function star(p: Omit<Article, "body">) {
	return (
		<form method="post">
			<input type="hidden" name="id" value={p.id} />
			<button
				type="submit"
				name="action"
				class="reaction"
				aria-label={(p.starred ? "Unstar" : "Star") + " · " + p.stars}
				aria-pressed={!!p.starred}
				value={p.starred ? "unstar" : "star"}
			>
				<Icon name="star" /> {p.stars}
			</button>
		</form>
	);
}
function upload(companion?: string) {
	return (
		<form method="post" enctype="multipart/form-data" data-upload="">
			<output>PNG · up to 5 MiB and 2 megapixels.</output>
			{companion ? (
				<input type="hidden" name="companion" value={companion} />
			) : (
				<>
					<input
						name="label"
						aria-label="Image label"
						placeholder="Image label"
						required
					/>
					<input name="folder" aria-label="Folder" placeholder="Folder" />
				</>
			)}
			<input
				type="file"
				name="image"
				required
				accept="image/png"
				aria-label="Choose image"
			/>
			<button type="submit" name="action" value="upload">
				{companion ? "Set image" : "Upload PNG"}
			</button>
		</form>
	);
}
const transitions =
	'<meta name="zfb-view-transitions-enabled" content="true"><meta name="zfb-view-transitions-fallback" content="swap"><script src="/?view=navigation" integrity="' +
	navigationHash +
	'" defer data-zfb-transition-persist="tp-navigation"></script>';
const html = (
	content: Parameters<typeof page>[0],
	status = 200,
	navigation = false,
) =>
	new Response(
		status === 200
			? page(content)
					.replace(
						"</head>",
						() =>
							'<link rel="stylesheet" href="/?view=typography">' +
							(navigation ? transitions : "") +
							"</head>",
					)
					.replace(
						"</body>",
						() => "<script data-zfb-rerun>" + script + "</script></body>",
					)
			: page(content),
		{
			status,
			headers: { "Content-Type": "text/html; charset=utf-8" },
		},
	);
// One page for missing and hidden resources alike, so it reveals neither.
function notFound(
	request: Request,
	framed?: (inside: Parameters<typeof page>[0]) => Response,
) {
	const browser =
		request.method === "GET" &&
		(request.headers.get("accept") ?? "").includes("text/html");
	if (!browser) return new Response(null, { status: 404 });
	const inside = (
		<section class="empty-list" aria-labelledby="not-found">
			<h1 id="not-found">Not available</h1>
			<p>This page does not exist, or you do not have access to it.</p>
			<a href="/?view=feed">
				<Icon name="house" />
				Team feed
			</a>
		</section>
	);
	const res = framed ? framed(inside) : html(<main>{inside}</main>, 404);
	return new Response(res.body, { status: 404, headers: res.headers });
}
export async function articlePage(
	request: Request,
	env: Bindings,
	me: Identity,
) {
	const url = new URL(request.url),
		params = url.searchParams;
	const view = params.get("view"),
		id = params.get("id") ?? "";
	const api = memberArticles(env, request),
		media = memberMedia(env, request);
	const link = (key: string, value: string) => {
		const q = new URLSearchParams(params);
		q.delete("cursor");
		q.set(key, value);
		return "/?" + q;
	};
	// Assigned once the reader shell exists, so a refusal can reuse it.
	let framed: ((inside: Parameters<typeof page>[0]) => Response) | undefined;
	try {
		if (view === "write" && (request.method === "POST" || params.has("action")))
			return await writingRequest(request, env, me);
		if (view === "history" && request.method === "POST")
			return await historyRequest(request, env, me);
		const settings = view === "public" || view === "team" || view === "slack";
		const inbox = view === "notifications";
		if (
			inbox &&
			(request.method === "POST" ||
				params.has("asset") ||
				params.has("count") ||
				params.has("open") ||
				params.has("panel"))
		)
			return await inboxRequest(request, env, me, () => {
				throw new ArticleError("unavailable");
			});
		let rejected:
			| { draft: string; problem: string; status: number }
			| undefined;
		if (request.method === "POST" && !settings) {
			const size = request.headers.get("content-length");
			if (!size || Number(size) > 5300000)
				return new Response(null, { status: 413 });
			if (
				!/^(application\/x-www-form-urlencoded|multipart\/form-data)(;|$)/.test(
					request.headers.get("content-type") ?? "",
				)
			)
				return new Response(null, { status: 415 });
			const form = await request.formData();
			const get = (name: string) => String(form.get(name) ?? "");
			const action = get("action"),
				target = get("id"),
				shared = get("visibility") !== "private";
			let location = "/" + url.search;
			switch (action) {
				case "create":
					location = href(
						"collection",
						await api.organize({ action, name: get("name"), shared }),
					);
					break;
				case "visibility":
					await api.organize({ action, collection: target, shared });
					break;
				case "star":
				case "unstar":
					await api.organize({
						action: "star",
						post: target,
						add: action === "star",
					});
					break;
				case "save":
				case "remove":
					await api.organize({
						action: "bookmark",
						post: target,
						collection: get("collection"),
						add: action === "save",
					});
					break;
				case "clear":
					await media.clear(target);
					break;
				case "delete":
					await media.remove(target);
					break;
				case "upload": {
					const file = form.get("image");
					if (!file || typeof file === "string")
						throw new ArticleError("invalid", "Choose an image");
					await media.upload(
						file,
						get("label") || "Companion",
						get("folder"),
						get("companion") || undefined,
					);
					break;
				}
				case "comment": {
					const outcome = await commentRequest(request, env, me.id, form);
					if (outcome instanceof Response) return outcome;
					rejected = outcome;
					break;
				}
				case "restore":
					await api.restore(
						target,
						Number(get("version")),
						Number(get("expected")),
						get("key"),
					);
					break;
				default:
					return new Response(null, { status: 400 });
			}
			if (!rejected || view !== "post" || target !== id)
				return rejected
					? html(
							<main>
								<h1>Could not post the comment</h1>
								<p>{rejected.problem}</p>
								<a href="/?view=feed">Team feed</a>
							</main>,
							rejected.status,
						)
					: new Response(null, {
							status: 303,
							headers: { Location: location },
						});
		}
		if (view === "typography" || view === "font") return typeAsset(view);
		if (view === "navigation")
			return new Response(navigationCode, {
				headers: { "Content-Type": "text/javascript; charset=utf-8" },
			});
		if (view === "media") return await media.get(id);
		const mine = await api.profile(me.id);
		const unread = await unreadCount(env, request);
		const preview =
			view === "profile" && id === me.id && params.get("as") === "team";
		const own = me.id === id && !preview;
		const visible = <T extends { shared: number }>(rows: T[]) =>
			preview ? rows.filter((row) => row.shared) : rows;
		const screen =
			view === "post"
				? "article"
				: view === "profile" || view === "history"
					? view
					: "feed";
		// A refused no-JS comment re-renders the post with its text at the failure status.
		const settle = (res: Response) =>
			rejected
				? new Response(res.body, {
						status: rejected.status,
						headers: res.headers,
					})
				: res;
		const shell = (
			inside: Parameters<typeof page>[0],
			layout = "blog",
			hasOutline = false,
		) =>
			settle(
				html(
					<div
						class="tp"
						data-reader={me.id}
						data-screen={settings ? "settings" : screen}
						data-layout={layout}
						data-outline={String(hasOutline)}
					>
						<a class="skip" href="#content">
							Skip to content
						</a>
						<header data-zfb-transition-persist={"tp-header:" + me.id}>
							<button
								type="button"
								hidden
								data-menu=""
								aria-label="Open navigation"
								aria-haspopup="dialog"
							>
								<Icon name="menu" />
							</button>
							<a href="/?view=feed">
								<StudioMark />
								Team Posts
							</a>
							<a class="mobile-search" href="/?view=search" aria-label="Search">
								<Icon name="search" />
							</a>
							<form action="/">
								<Icon name="search" />
								<input type="hidden" name="view" value="feed" />
								<input
									name="q"
									aria-label="Search posts"
									placeholder="Search posts…"
									value={params.get("q") ?? ""}
								/>
							</form>
							{view === "write" && <SyncStatus />}
							<Bell unread={unread} />
							<a href="/?view=assets" aria-label="Assets">
								<Icon name="images" />
							</a>
							<a class="new-post" href="/?view=write" aria-label="New post">
								<Icon name="plus" />
								<span>New post</span>
							</a>
							<a href={href("profile", me.id)} aria-label="My profile">
								<Portrait
									fallback="user-round"
									person={{
										id: me.id,
										name: me.name,
										image: mine.avatar
											? "/account?image=" + encodeURIComponent(me.id)
											: undefined,
									}}
								/>
							</a>
						</header>
						<dialog aria-label="Navigation" data-drawer="">
							<form method="dialog">
								<button type="submit">Close navigation</button>
							</form>
						</dialog>
						<div
							class="rail"
							id="reader:rail"
							data-zfb-transition-persist={"tp-rail:" + me.id + ":" + me.role}
						>
							<nav aria-label="Team">
								<div class="line">
									<StudioMark />
									<span>
										Team Posts
										<small>
											<Icon name="lock" /> Private team
										</small>
									</span>
									<button
										hidden
										type="button"
										data-action="compact"
										aria-label="Compact navigation"
									>
										<Icon name="chevrons-left" />
									</button>
								</div>
								<a
									href="/?view=feed"
									aria-current={
										view === "feed" || view === "post" ? "page" : undefined
									}
								>
									<Icon name="house" />
									Team feed
								</a>
								<a
									href="/?view=starred"
									aria-current={view === "starred" ? "page" : undefined}
								>
									<Icon name="star" />
									Starred
								</a>
								<a
									href="/?view=drafts"
									aria-current={
										["drafts", "write", "history"].includes(view ?? "")
											? "page"
											: undefined
									}
								>
									<Icon name="file-pen-line" />
									My posts
								</a>
								{me.role === "admin" && (
									<a
										href="/?view=team"
										aria-current={settings ? "page" : undefined}
									>
										<Icon name="settings" />
										Team settings
									</a>
								)}
								{view !== "write" && (
									<a href="/account">
										<Icon name="settings" />
										Your account
									</a>
								)}
								<a href="/?view=assets">
									<Icon name="bot" />
									AI companions
								</a>
								<hr />
								<strong>Collections</strong>
								{visible(mine.collections).map((c) => (
									<a href={href("collection", c.id)}>
										<Icon name={c.shared ? "folder" : "folder-lock"} />
										{c.name}
										<span class="push">{c.total}</span>
									</a>
								))}
								{creation()}
								{view === "write" && (
									<>
										<a class="writer-profile" href={href("profile", me.id)}>
											<Icon name="user-round" />
											My profile
										</a>
										<a href="/account">
											<Icon name="settings" />
											Personal settings
										</a>
									</>
								)}
							</nav>
						</div>
						<button
							hidden
							type="button"
							data-action="sidebar"
							aria-label="Hide navigation"
						>
							<Icon name="chevron-left" />
						</button>
						<main id="content">
							{inside}
							<footer>
								<a href="/?view=feed">Team feed</a> ·{" "}
								<a href="/?view=starred">Starred</a> ·{" "}
								<a href="/account">Your account</a>
							</footer>
						</main>
					</div>,
					200,
					view !== "write" && view !== "settings",
				),
			);
		framed = (inside) => shell(inside);
		if (inbox) return await inboxRequest(request, env, me, shell);
		if (view === "write")
			return shell(
				await writingView(api, memberLifecycle(env, request), id, me),
			);
		if (view === "settings")
			return shell(
				<EditorSettings
					from={
						/^[A-Za-z0-9_-]{1,64}$/.test(params.get("from") ?? "")
							? (params.get("from") as string)
							: ""
					}
				/>,
			);
		if (view === "history") return shell(await historyView(request, env, me));
		if (view === "public") return await publicSettings(request, env, me, shell);
		if (settings)
			return await notificationSettings(
				request,
				env,
				me,
				view === "team",
				shell,
			);
		if (view === "drafts") {
			const requested = params.get("filter");
			const filter: PostFilter =
				requested === "drafts" || requested === "published" ? requested : "all";
			const list = await memberLifecycle(env, request).posts(
				filter,
				params.get("cursor") ?? "",
			);
			const tab = (name: PostFilter, label: string) => (
				<a
					href={"/?view=drafts" + (name === "all" ? "" : "&filter=" + name)}
					aria-current={filter === name ? "page" : undefined}
				>
					{label} <span>{list.counts[name]}</span>
				</a>
			);
			return shell(
				<section class="manage">
					<div class="between">
						<h1>My posts</h1>
						<a class="new-post" href="/?view=write">
							<Icon name="plus" />
							<span>New post</span>
						</a>
					</div>
					<nav class="post-tabs" aria-label="Filter by status">
						{tab("all", "All")}
						{tab("drafts", "Drafts")}
						{tab("published", "Published")}
					</nav>
					<div class="managed-posts">
						{list.items.map((d) => {
							const name = d.title || "Untitled draft";
							return (
								<div class="managed-post">
									<div class="managed-title">
										<h2>
											<a href={href("write", d.id)}>{name}</a>
										</h2>
										<div class="managed-meta">
											<span>
												{d.owner === me.id ? "Your post" : "Shared with you"}
											</span>
											{timestamp(d.updated)}
											{d.topic && <span class="managed-topic">{d.topic}</span>}
										</div>
									</div>
									<div class="status-group">
										<span
											class="status-tag"
											data-status={d.published === null ? "draft" : "published"}
										>
											{d.published === null ? "Draft" : "Published"}
										</span>
										{d.changed ? (
											<a
												class="delta-info"
												href={historyHref(d.id, true)}
												title="Compare with the published post"
											>
												<Icon name="pencil" />
												Unpublished changes
											</a>
										) : null}
									</div>
									<div class="row-actions">
										{d.published !== null && (
											<a
												href={href("post", d.id)}
												aria-label={"View " + name}
												title="View published post"
											>
												<Icon name="eye" />
											</a>
										)}
										{d.head > 0 && (
											<a
												href={historyHref(d.id)}
												aria-label={"History of " + name}
												title="History"
											>
												<Icon name="rotate-ccw" />
											</a>
										)}
										<a
											class="edit-link"
											href={href("write", d.id)}
											aria-label={"Edit " + name}
										>
											Edit
										</a>
									</div>
								</div>
							);
						})}
						{!list.items.length && (
							<div class="empty-list">
								<p>
									{filter === "published"
										? "No published posts yet."
										: "No drafts yet."}
								</p>
								<a href="/?view=write">
									<Icon name="plus" />
									Start a draft
								</a>
							</div>
						)}
					</div>
					{list.next && <a href={link("cursor", list.next)}>Load more</a>}
				</section>,
			);
		}
		if (view === "search")
			return shell(
				<>
					<h1>Search</h1>
					<form action="/" class="line search-form">
						<input type="hidden" name="view" value="feed" />
						<input
							type="search"
							name="q"
							placeholder="Find articles"
							aria-label="Find articles"
						/>
						<button type="submit">Search</button>
					</form>
				</>,
			);
		if (view === "assets") {
			const library = await media.list();
			return shell(
				<>
					<h1>Private images</h1>
					{upload()}
					{!library.assets.length && (
						<div class="empty-list">
							<p>No private images yet.</p>
						</div>
					)}
					{library.assets.map((a) => (
						<article>
							<img width="96" src={href("media", a.id)} alt={a.label} />
							<p>
								{a.folder} / {a.label} ·{" "}
								{a.uses
									? `Used in ${a.uses} ${a.uses === 1 ? "post" : "posts"}`
									: "Not used"}
							</p>
							<code>
								![{a.label}](asset:{a.id})
							</code>
							{!a.uses && (
								<form method="post">
									<input type="hidden" name="id" value={a.id} />
									<button type="submit" name="action" value="delete">
										Delete
									</button>
								</form>
							)}
						</article>
					))}
					<h2>AI companions</h2>
					{!library.companions.length && (
						<div class="empty-list">
							<p>No AI companions yet.</p>
						</div>
					)}
					{library.companions.map((c) => (
						<article>
							<Portrait
								person={{
									id: c.id,
									name: c.name,
									image: c.image ? href("media", c.image) : undefined,
								}}
							/>
							<bdi>{c.name}</bdi>
							{upload(c.id)}
							{c.image && (
								<form method="post">
									<input type="hidden" name="id" value={c.id} />
									<button type="submit" name="action" value="clear">
										Remove image
									</button>
								</form>
							)}
						</article>
					))}
				</>,
			);
		}
		if (view === "post") {
			const version = params.get("revision");
			const p = await api.read(id, version ? Number(version) : undefined);
			const release = await env.DB.prepare(
				"SELECT r.slug FROM " + released + " WHERE p.id=? AND v.version=?",
			)
				.bind(id, p.version)
				.first<{ slug: string }>();
			const { blocks, outline } = parseArticle(p.body);
			const history = await api.history(id);
			const discussion =
				!version &&
				!!(await env.DB.prepare(
					"SELECT 1 FROM tp_posts WHERE id=? AND published IS NOT NULL",
				)
					.bind(id)
					.first());
			const thread = discussion
				? await memberLifecycle(env, request).comments(id)
				: [];
			return shell(
				<>
					<div class="reading">
						<div class="line article-tools">
							<a href="/?view=feed">
								<Icon name="chevron-left" />
								Back
							</a>
							{!!history.length && (
								<span class="status-tag" data-status="published">
									Published
								</span>
							)}
							<div class="push line">
								{!!history.length && (
									<a href={href("history", id)}>
										<Icon name="rotate-ccw" />
										History
									</a>
								)}
								{!!history.length && (
									<a class="edit" href={href("write", id)}>
										<Icon name="pencil" />
										Edit
									</a>
								)}
								{star(p)}
								{bookmark(p)}
							</div>
						</div>
						<p class="line audience">
							<span class="topic">{p.topic}</span>{" "}
							{release ? (
								<a href={"/public/articles/" + release.slug}>
									Public{version ? " · Revision " + p.version : ""}
								</a>
							) : (
								<>
									<Icon name="lock" />{" "}
									{version ? "Revision " + p.version : "Team only"}
								</>
							)}
						</p>
						<h1>{p.title}</h1>
						<div class="line article-byline">
							{credit(p)} {timestamp(p.recorded)}
							{discussion && (
								<a class="commentlink push" href="#comments">
									<Icon name="message-square" />
									<span>
										<span data-comment-count="">{thread.length}</span>{" "}
										{thread.length === 1 ? "comment" : "comments"}
									</span>
								</a>
							)}
						</div>
						{!!outline.length && (
							<details>
								<summary>
									<Icon name="list" />
									On this page
									<Icon name="chevron-down" />
								</summary>
								{outline.map((h) => (
									<a data-level={h.depth} href={"#" + h.id}>
										{inlineCode(h.text)}
									</a>
								))}
							</details>
						)}
						<p class="intro">{p.summary}</p>
					</div>
					{blocks.map((b) =>
						b.kind === "details" || b.kind === "tab" ? (
							block(b)
						) : (
							<div class="reading">{block(b)}</div>
						),
					)}
					{discussion && (
						<div class="reading">
							<CommentSection
								post={id}
								comments={thread}
								me={me}
								draft={rejected?.draft}
								problem={rejected?.problem}
							/>
						</div>
					)}
					{!!outline.length && (
						<>
							<button
								hidden
								type="button"
								data-action="outline"
								aria-label="Hide outline"
							>
								<Icon name="chevron-right" />
							</button>
							<aside id="reader:outline">
								<div>
									<strong>On this page</strong>
									{outline.map((h) => (
										<a data-level={h.depth} href={"#" + h.id}>
											{inlineCode(h.text)}
										</a>
									))}
									{discussion && (
										<a class="outline-comments" href="#comments">
											<Icon name="message-square" />
											Comments{" "}
											<span data-comment-count="">{thread.length}</span>
										</a>
									)}
								</div>
							</aside>
						</>
					)}
					<details open={params.has("save")}>
						<summary id="save">Save to collection</summary>
						{visible(mine.collections).map((c) => (
							<form method="post">
								<input type="hidden" name="id" value={id} />
								<input type="hidden" name="collection" value={c.id} />
								{c.name}
								<button type="submit" name="action" value="save">
									Save
								</button>
								<button type="submit" name="action" value="remove">
									Remove
								</button>
							</form>
						))}
						{creation()}
					</details>
					{!!history.length && (
						<details>
							<summary>History</summary>
							{history.map((v) => (
								<form method="post">
									<a href={href("post", id) + "&revision=" + v.version}>
										v{v.version} · {v.title} · {v.live ? "Published" : "Draft"}
									</a>
									<input type="hidden" name="id" value={id} />
									<input
										type="hidden"
										name="version"
										value={String(v.version)}
									/>
									<input
										type="hidden"
										name="expected"
										value={String(history[0].version)}
									/>
									<input type="hidden" name="key" value={crypto.randomUUID()} />
									<button type="submit" name="action" value="restore">
										Restore as draft
									</button>
								</form>
							))}
						</details>
					)}
				</>,
				"blog",
				outline.length > 0,
			);
		}
		const profile = view === "profile" ? await api.profile(id) : null;
		const collection = view === "collection" ? await api.collection(id) : null;
		const team =
			profile || collection
				? null
				: (
						await env.DB.prepare(`SELECT u.name,m.id,m.avatar,count(*) OVER() total,
   (SELECT COUNT(DISTINCT p.companion) FROM tp_posts p JOIN tp_members a ON a.id=p.owner WHERE a.role!='revoked' AND p.published IS NOT NULL) agents
    FROM tp_members m JOIN user u USING(id) WHERE m.role!='revoked' AND EXISTS(SELECT 1 FROM tp_members WHERE id=? AND role!='revoked') ORDER BY m.id=? DESC,u.name,m.id LIMIT 5`)
							.bind(me.id, me.id)
							.all<{
								name: string;
								id: string;
								avatar: string | null;
								total: number;
								agents: number;
							}>()
					).results;
		const kind = params.get("kind"),
			layout = params.get("layout"),
			q = params.get("q") ?? "";
		const filters = {
			owner: profile?.id,
			collection: collection?.id,
			starred: view === "starred",
			q,
			topic: params.get("topic") ?? "",
			oldest: params.get("sort") === "oldest",
			mostStars: params.get("sort") === "stars",
			cursor: params.get("cursor") ?? "",
		};
		const feed = await api.feed({
			...filters,
			kind: profile
				? "human"
				: kind === "human" || kind === "agent"
					? kind
					: undefined,
		});
		const talk = await commentCounts(
			env,
			me.id,
			feed.items.map((p) => p.id),
		);
		return shell(
			<>
				{profile ? (
					<>
						<div class="line profile">
							<Portrait
								fallback="user-round"
								person={{
									name: profile.name,
									id,
									image: profile.avatar
										? "/account?image=" + encodeURIComponent(id)
										: undefined,
								}}
							/>
							<div>
								<h1>{profile.name}</h1>
								<em>
									{profile.role === "admin" ? "Admin" : "Member"} ·{" "}
									{profile.posts} {profile.posts === 1 ? "post" : "posts"}
								</em>
								<p>{profile.introduction}</p>
							</div>
							{me.id === id && (
								<div class="profile-actions">
									<a
										href={href("profile", id) + (preview ? "" : "&as=team")}
										class="line"
									>
										<Icon name="eye" />
										{preview ? "Exit preview" : "View as teammate"}
									</a>
									{!preview && (
										<a href="/account" class="line">
											<Icon name="pencil" />
											Edit profile
										</a>
									)}
								</div>
							)}
						</div>
						<div class="line collection-heading">
							<h2>
								Collections <small>{visible(profile.collections).length}</small>
							</h2>
							{own && <div class="push">{creation()}</div>}
						</div>
						<div class="cards" data-collections="">
							{visible(profile.collections).map((c) => (
								<div class="box" data-private={String(!c.shared)}>
									<a class="line" href={href("collection", c.id)}>
										<Icon name="folder" />
										<Icon name="folder-lock" />
										{c.name}
									</a>
									<div class="line">
										<p>
											{c.total} {c.total === 1 ? "post" : "posts"}
										</p>
										<span class="push">
											<Icon name={c.shared ? "users" : "lock"} />
											{c.shared ? "Public" : "Private"}
										</span>
										{own && visibility(c.id, c.shared)}
									</div>
								</div>
							))}
						</div>
					</>
				) : collection ? (
					<>
						<h1>{collection.name}</h1>
						{collection.owner === me.id && visibility(id, collection.shared)}
					</>
				) : (
					<div class="hero">
						<StudioMark />
						<div>
							<h1>Team Posts</h1>
							<p>
								Notes and updates from the people and AI agents on your team.
							</p>
							{team?.[0] && (
								<div class="line">
									<span class="faces">
										{team.map((person) => (
											<Portrait
												fallback="user-round"
												person={{
													...person,
													image: person.avatar
														? "/account?image=" + encodeURIComponent(person.id)
														: undefined,
												}}
											/>
										))}
									</span>
									{team[0].total} {team[0].total === 1 ? "person" : "people"} ·{" "}
									{team[0].agents} AI{" "}
									{team[0].agents === 1 ? "agent" : "agents"}
								</div>
							)}
						</div>
					</div>
				)}
				<FeedToolbar
					title={
						profile || collection
							? "Posts"
							: view === "starred"
								? "Starred"
								: "Team feed"
					}
				>
					<form class="push sort" action="/">
						{Array.from(params)
							.filter(([k]) =>
								["view", "id", "kind", "topic", "q", "layout", "as"].includes(
									k,
								),
							)
							.map(([key, value]) => (
								<input type="hidden" name={key} value={value} />
							))}
						<Icon name="arrow-down-wide-narrow" />
						<select name="sort" aria-label="Sort posts" data-order="">
							<option
								value="latest"
								selected={!filters.oldest && !filters.mostStars}
							>
								Latest first
							</option>
							<option value="oldest" selected={filters.oldest}>
								Oldest first
							</option>
							<option value="stars" selected={filters.mostStars}>
								Most stars
							</option>
						</select>
						<button type="submit">Apply</button>
					</form>
					<form action="/">
						{Array.from(params)
							.filter(([k]) =>
								["view", "id", "kind", "topic", "q", "sort", "as"].includes(k),
							)
							.map(([key, value]) => (
								<input type="hidden" name={key} value={value} />
							))}
						<fieldset class="seg" aria-label="Feed layout">
							{(["cards", "blog", "list"] as const).map((mode) => (
								<button
									type="submit"
									aria-pressed={(layout || "blog") === mode}
									name="layout"
									value={mode}
									aria-label={
										mode === "cards"
											? "Cards"
											: mode === "blog"
												? "Blog"
												: "Compact"
									}
								>
									<Icon
										name={
											mode === "cards"
												? "layout-grid"
												: mode === "blog"
													? "rows-2"
													: "list"
										}
									/>
								</button>
							))}
						</fieldset>
					</form>
				</FeedToolbar>
				{!profile && (
					<form class="filters" action="/">
						{Array.from(params)
							.filter(([k]) =>
								["view", "id", "layout", "topic", "q", "sort"].includes(k),
							)
							.map(([key, value]) => (
								<input type="hidden" name={key} value={value} />
							))}
						<button type="submit" name="kind" value="" aria-pressed={!kind}>
							All posts
						</button>
						<button
							type="submit"
							name="kind"
							value="human"
							aria-pressed={kind === "human"}
						>
							<Icon name="user-round" />
							People
						</button>
						<button
							type="submit"
							name="kind"
							value="agent"
							aria-pressed={kind === "agent"}
						>
							<Icon name="bot" />
							AI agents
						</button>
					</form>
				)}
				<PostList>
					{feed.items.map((p) => (
						<article>
							<div class="line">
								{credit(p)}
								{timestamp(p.recorded)}
							</div>
							<h3>
								<a href={href("post", p.id)}>{p.title}</a>
							</h3>
							<p>{p.summary}</p>
							<div class="line metrics">
								<a class="topic" href={link("topic", p.topic)}>
									{p.topic}
								</a>
								<div class="push line">
									<a
										class="reaction"
										href={href("post", p.id) + "#comments"}
										aria-label={
											"Comments · " + (talk.get(p.id) ?? 0) + " · " + p.title
										}
									>
										<Icon name="message-square" /> {talk.get(p.id) ?? 0}
									</a>
									{star(p)}
									{bookmark(p)}
								</div>
							</div>
						</article>
					))}
				</PostList>
				{!feed.items.length && <p>No posts found.</p>}
				<div data-pages="" class="line">
					<label hidden>
						<input type="checkbox" data-auto="" checked /> Load automatically
					</label>
					{feed.next && (
						<a data-more="" href={link("cursor", feed.next)}>
							Load more
						</a>
					)}
					<output data-progress="" />
				</div>
			</>,
			layout === "cards" || layout === "list" ? layout : "blog",
		);
	} catch (error) {
		if (!(error instanceof ArticleError)) throw error;
		if (error.code === "unavailable") return notFound(request, framed);
		return html(
			<main>
				<h1>Could not complete the request</h1>
				<p>{error.message}</p>
				<a href="/?view=feed">Team feed</a>
			</main>,
			error.code === "invalid" ? 400 : 409,
		);
	}
}

/** The bundled Inter face and its stylesheet. Public, so signed-out pages share the type. */
export function typeAsset(view: "typography" | "font") {
	return view === "typography"
		? new Response(
				'@font-face{font-family:Inter;font-weight:100 900;font-display:swap;src:url("/?view=font") format("woff2")}',
				{ headers: { "Content-Type": "text/css" } },
			)
		: new Response(
				Uint8Array.from(atob(font), (ch) => ch.charCodeAt(0)),
				{ headers: { "Content-Type": "font/woff2" } },
			);
}
