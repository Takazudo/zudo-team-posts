import { historyRequest, historyView } from "./history.js";
import type { Bindings, Identity } from "./auth.js";
import { Elements } from "./blocks.js";
import { type Article, ArticleError, memberArticles } from "./domain.js";
import {
	FeedControls,
	FeedFilters,
	feedQuery,
	Hero,
	narrowed,
	OutlineDisclosure,
	OutlineRail,
	StarredEmpty,
	StarredHeading,
} from "./feedview.js";
import { imageNotation } from "./fields.js";
import { Icon, type SymbolName } from "./icons.js";
import { fixed } from "./assets.js";
import { font } from "./inter.js";
import { paths, typographyCode } from "./writerbundle.js";
import { memberMedia } from "./media.js";
import { notificationSettings } from "./notificationview.js";
import { credited, released } from "./publication.js";
import { report, views } from "./report.js";
import { publicSettings } from "./publicview.js";
import {
	creation,
	type Frame,
	memberFrame,
	type PendingFrame,
	problemPage,
	refusedCollection,
	settingsViews,
} from "./shell.js";
import { DeletePost, deletePost, orphaned, takeOver } from "./leaving.js";
import { signInSettings } from "./signinsettings.js";
import {
	commentRequest,
	inboxRequest,
	type RefusedComment,
	wantsJson,
} from "./inbox.js";
import { CollectionTools } from "./collections.js";
import { commentNoun } from "./commentmarkup.js";
import { commentCounts, CommentSection, commentsPlace } from "./comments.js";
import { Byline, Portrait, PostList } from "./studio.js";
import { readerTimes } from "./time.js";
import { editable, memberLifecycle, type PostFilter } from "./lifecycle.js";
import { searchResults } from "./search.js";
import { articleView } from "./view.js";
import {
	editedPost,
	EditorSettings,
	historyHref,
	writingRequest,
	writingView,
} from "./writer.js";

const href = (view: string, id = "") =>
	"/?view=" + view + "&id=" + encodeURIComponent(id);
function bookmark(p: Omit<Article, "body">) {
	return (
		<a
			href={href("post", p.id) + "&save=1#save"}
			aria-label={
				(p.saved ? "Saved in a collection · " : "Save to collection · ") +
				p.title
			}
			data-saved={String(!!p.saved)}
		>
			<Icon name="bookmark" />
		</a>
	);
}
function byline(showAI: boolean, p: Omit<Article, "body">, profile = "query") {
	return (
		<Byline
			showAI={showAI}
			profile={p.revoked ? "none" : profile}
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
function visibility(id: string, shared: number) {
	return (
		<form method="post" data-stay="">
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
		<form method="post" data-stay="">
			<input type="hidden" name="id" value={p.id} />
			<button
				type="submit"
				name="action"
				class="reaction"
				aria-label={(p.starred ? "Unstar" : "Star") + " · " + p.stars}
				aria-pressed={!!p.starred}
				value={p.starred ? "unstar" : "star"}
				data-count={p.stars}
			>
				<Icon name="star" /> {p.stars}
			</button>
		</form>
	);
}
function upload(companion?: string) {
	return (
		<form method="post" enctype="multipart/form-data" data-upload="">
			<output>
				PNG only · 8-bit RGB or RGBA, up to 5 MiB and 2 megapixels.
			</output>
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
const toFeed = { href: "/?view=feed", label: "Team feed" };
type Absence = {
	title: string;
	message: string;
	icon: SymbolName;
	link: { href: string; label: string };
};
// One page for missing and hidden resources alike, so it reveals neither.
const notAvailable: Absence = {
	title: "Not available",
	message: "This page does not exist, or you do not have access to it.",
	icon: "house",
	link: toFeed,
};
/** Only for those who can open it in the editor. To everybody else it looks like a post that does not exist. */
const isDraft = (id: string): Absence => ({
	title: "This post is a draft",
	message: "Only you and co-editors can open it.",
	icon: "pencil",
	link: { href: href("write", id), label: "Open in the editor" },
});
async function notFound(
	request: Request,
	refusalFrame: () => Promise<Frame | undefined>,
	{ title, message, icon, link } = notAvailable,
) {
	const browser =
		request.method !== "HEAD" &&
		(request.headers.get("accept") ?? "").includes("text/html");
	if (!browser) return new Response(null, { status: 404 });
	const inside = (
		<section class="empty-list" aria-labelledby="not-found">
			<h1 id="not-found">{title}</h1>
			<p>{message}</p>
			<a href={link.href}>
				<Icon name={icon} />
				{link.label}
			</a>
		</section>
	);
	const frame = await refusalFrame();
	return frame
		? frame(inside, { title, status: 404 })
		: problemPage(undefined, 404, title, message, link);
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
	const api = memberArticles(env, request, me),
		media = memberMedia(env, request, undefined, me),
		lifecycle = memberLifecycle(env, request, me),
		times = readerTimes(request);
	const link = (key: string, value: string) => {
		const q = new URLSearchParams(params);
		q.delete("cursor");
		q.delete("layout");
		q.set(key, value);
		return "/?" + q;
	};
	const teammate =
		view === "profile" && id === me.id && params.get("as") === "team";
	let framing: ReturnType<typeof memberFrame> | undefined;
	const framed = () => {
		framing ??= memberFrame(request, env, me, view ?? "feed", teammate);
		return framing;
	};
	// A refusal still answers when the frame itself cannot be read.
	const refusalFrame = async () =>
		(
			await framed().catch((error) => {
				if (!(error instanceof ArticleError)) report(request, error);
				return undefined;
			})
		)?.render;
	try {
		if (!views.has(view ?? "")) throw new ArticleError("unavailable");
		if (view === "write" && (request.method === "POST" || params.has("action")))
			return await writingRequest(request, env, me);
		if (view === "history" && request.method === "POST")
			return await historyRequest(request, env);
		const settings = settingsViews.has(view ?? "");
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
		let rejected: RefusedComment | undefined;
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
			// Back to the open collections of the post, which say what changed.
			const keep = (collection: string) => {
				const back = new URLSearchParams(params);
				back.set("save", collection);
				location = "/?" + back + "#reader:saved";
			};
			switch (action) {
				case "create":
				case "rename": {
					const name = get("name");
					try {
						if (action === "rename") {
							await api.organize({ action, name, collection: target });
							break;
						}
						const made = await api.organize({
							action,
							name,
							shared,
							post: view === "post" ? id : undefined,
						});
						if (view === "post") keep(made);
						else location = href("collection", made);
					} catch (error) {
						if (!(error instanceof ArticleError) || error.code !== "invalid")
							throw error;
						const renamed = action === "rename" ? target : undefined;
						const title = renamed ? "Rename collection" : "New collection";
						return (await framed()).render(
							refusedCollection(
								title,
								error.message,
								{ name, shared, renamed },
								renamed
									? {
											href: href("collection", renamed),
											label: "Back to the collection",
										}
									: view === "post"
										? { href: href("post", id), label: "Back to the post" }
										: toFeed,
							),
							{ title, status: 400 },
						);
					}
					break;
				}
				case "visibility":
					await api.organize({ action, collection: target, shared });
					break;
				case "delete-collection":
					await api.organize({ action: "delete", collection: target });
					location = href("profile", me.id);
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
					if (view === "post") keep(get("collection"));
					break;
				case "clear":
					await media.clear(target);
					break;
				case "delete":
					await media.remove(target);
					break;
				case "take-over":
					await takeOver(request, env, me, target);
					location = href("write", target);
					break;
				case "delete-post":
					await deletePost(request, env, me, target);
					location = view === "drafts" ? location : toFeed.href;
					break;
				case "upload": {
					const file = form.get("image"),
						small = form.get("small");
					if (!file || typeof file === "string")
						throw new ArticleError("invalid", "Choose an image");
					await media.upload(
						file,
						get("label") || "Companion",
						get("folder"),
						get("companion") || undefined,
						small instanceof File ? small : undefined,
					);
					break;
				}
				case "comment": {
					const outcome = await commentRequest(request, env, me, form);
					if (outcome instanceof Response) return outcome;
					rejected = outcome;
					break;
				}
				case "delete-comment":
					await lifecycle.uncomment(target);
					location += commentsPlace;
					break;
				default:
					return new Response(null, { status: 400 });
			}
			if (!rejected || view !== "post" || target !== id)
				return rejected
					? problemPage(
							await refusalFrame(),
							rejected.status,
							"Could not post the comment",
							rejected.problem,
							toFeed,
						)
					: wantsJson(request)
						? new Response(null, { status: 204 })
						: new Response(null, {
								status: 303,
								headers: { Location: location },
							});
		}
		if (view === "typography" || view === "font")
			return typeAsset(request, view);
		if (view === "media") return await media.get(id, params.get("size"));
		// The frame reads its data while the content reads its own. A failure
		// surfaces where the frame is used, so nothing is left unhandled here.
		const frame = framed();
		frame.catch(() => {});
		const own = me.id === id && !teammate;
		const visible = <T extends { shared: number }>(rows: T[]) =>
			teammate ? rows.filter((row) => row.shared) : rows;
		// A refused no-JS comment re-renders the post with its text at the failure status.
		const shell: PendingFrame = async (inside, options) =>
			(await frame).render(inside, { status: rejected?.status, ...options });
		if (inbox) return await inboxRequest(request, env, me, shell);
		if (view === "write") {
			const post = await editedPost(
				api,
				lifecycle,
				id,
				me,
				env,
				frame.then(({ open }) => open),
			);
			const { title } = post.initial.fields;
			return shell(writingView(post), {
				title: id ? "Edit " + (title || "Untitled draft") : "New post",
			});
		}
		if (view === "settings")
			return shell(
				<EditorSettings
					from={
						/^[A-Za-z0-9_-]{1,64}$/.test(params.get("from") ?? "")
							? (params.get("from") as string)
							: ""
					}
				/>,
				{ title: "Editor settings" },
			);
		if (view === "history")
			return await historyView(
				request,
				env,
				me,
				shell,
				frame.then(({ open }) => open),
			);
		if (view === "public") return await publicSettings(request, env, me, shell);
		if (view === "sign-in")
			return await signInSettings(request, env, me, shell);
		if (settings)
			return await notificationSettings(
				request,
				env,
				me,
				view === "team",
				shell,
				(await frame).identity,
			);
		if (view === "drafts") {
			const requested = params.get("filter");
			const filter: PostFilter =
				requested === "drafts" || requested === "published" ? requested : "all";
			const cursor = params.get("cursor") ?? "";
			let list = await lifecycle.posts(filter, cursor);
			// The only post of an older page was deleted.
			if (cursor && !list.items.length) list = await lifecycle.posts(filter);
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
					<div data-outlet="drafts" data-query="filter cursor">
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
												{times.timestamp(d.updated)}
												{d.topic && (
													<span class="managed-topic">{d.topic}</span>
												)}
											</div>
										</div>
										<div class="status-group">
											<span
												class="status-tag"
												data-status={
													d.published === null ? "draft" : "published"
												}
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
											{d.owner === me.id && (
												<DeletePost
													id={d.id}
													title={name}
													saved={d.head > 0}
													published={d.published !== null}
													own={{ shared: !!d.shared, pictures: !!d.pictures }}
												/>
											)}
											<a
												class="edit-link"
												href={href("write", d.id)}
												aria-label={"Edit " + name}
											>
												Edit
											</a>
											{!!d.orphaned && me.role === "admin" && (
												<DeletePost
													id={d.id}
													title={name}
													published={d.published !== null}
												/>
											)}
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
						{list.next && <a href={link("cursor", list.next)}>Older posts</a>}
					</div>
				</section>,
				{ title: "My posts" },
			);
		}
		if (view === "search")
			return shell(
				<>
					<h1>Search posts</h1>
					<form action="/" class="line search-form">
						<input type="hidden" name="view" value="feed" />
						<input
							type="search"
							name="q"
							placeholder="Search posts…"
							aria-label="Search posts"
							value={params.get("q") ?? ""}
						/>
						<button type="submit">Search</button>
					</form>
				</>,
				{ title: "Search posts" },
			);
		if (view === "assets") {
			const library = await media.list();
			const showAI = !!(await frame).identity.enabled;
			const title = showAI ? "Images and AI companions" : "Images";
			return shell(
				<>
					<h1>{title}</h1>
					{showAI && <h2>Images</h2>}
					<p>
						Only you see this list. Everyone who can read a post sees its
						images.
					</p>
					{upload()}
					{!library.assets.length && (
						<div class="empty-list">
							<p>No images yet.</p>
						</div>
					)}
					<div class="library">
						{library.assets.map((a) => (
							<article>
								<img
									width="96"
									loading="lazy"
									src={href("media", a.id) + "&size=small"}
									alt={a.label}
								/>
								<div>
									<strong>
										<bdi>{a.label}</bdi>
									</strong>
									<p>
										{a.folder && (
											<>
												<bdi>{a.folder}</bdi> ·{" "}
											</>
										)}
										{a.uses
											? `Used in ${a.uses} ${a.uses === 1 ? "post" : "posts"}`
											: "Not used"}
									</p>
									<code>{imageNotation(a.label, a.id)}</code>
								</div>
								{!a.uses && (
									<form method="post" data-stay="">
										<input type="hidden" name="id" value={a.id} />
										<button type="submit" name="action" value="delete">
											Delete
										</button>
									</form>
								)}
							</article>
						))}
					</div>
					{showAI && (
						<>
							<h2 id="companions">AI companions</h2>
							{!library.companions.length && (
								<div class="empty-list">
									<p>No AI companions yet.</p>
								</div>
							)}
							<div class="library companions">
								{library.companions.map((c) => (
									<article>
										<Portrait
											fallback="bot"
											person={{
												id: c.id,
												name: c.name,
												image: c.image ? href("media", c.image) : undefined,
											}}
										/>
										<strong>
											<bdi>{c.name}</bdi>
										</strong>
										{c.image && (
											<form method="post" data-stay="">
												<input type="hidden" name="id" value={c.id} />
												<button type="submit" name="action" value="clear">
													Remove image
												</button>
											</form>
										)}
										{upload(c.id)}
									</article>
								))}
							</div>
						</>
					)}
				</>,
				{ title },
			);
		}
		if (view === "post") {
			const version = params.get("revision");
			const part = Number(
				params.get("comments")?.match(/^[1-9]\d{0,5}$/)?.[0] ?? 1,
			);
			const [p, state, history, comments] = await Promise.all([
				api.read(id, version ? Number(version) : undefined),
				env.DB.prepare(
					`SELECT EXISTS(SELECT 1 FROM ${released} WHERE p.id=?1 AND (?2 IS NULL OR v.version=?2)) shown,
 EXISTS(SELECT 1 FROM tp_posts WHERE id=?1 AND published IS NOT NULL) live,
 EXISTS(SELECT 1 FROM tp_posts p WHERE p.id=?1 AND ${orphaned}) orphaned,
 (SELECT json_group_array(c.id) FROM tp_bookmarks b JOIN tp_collections c ON c.id=b.collection WHERE b.post=?1 AND c.owner=?3) holders`,
				)
					.bind(id, version ? Number(version) : null, me.id)
					.first<{
						shown: number;
						live: number;
						orphaned: number;
						holders: string;
					}>(),
				api.history(id),
				version ? [] : lifecycle.comments(id, part),
			]);
			const holders = new Set<string>(JSON.parse(state?.holders ?? "[]"));
			const collections = (await frame).collections.map((c) => ({
				...c,
				holds: holders.has(c.id),
			}));
			const changed = collections.find((c) => c.id === params.get("save"));
			const shown = !!state?.shown;
			// An editor also reads the versions of a post that is not published.
			const live = !!state?.live;
			// A version that was never published is a draft, also when readers see another one.
			const read =
				live &&
				(!version || history.some((v) => v.live && v.version === p.version));
			const discussion = !version && live;
			const managed = !!state?.orphaned && me.role === "admin";
			// The only comment of an older part was deleted.
			const emptied = discussion && part > 1 && !comments.length;
			const thread = emptied
				? await lifecycle.comments(id)
				: discussion
					? comments
					: [];
			const talk = thread[0]?.total ?? 0;
			const { content, outline } = articleView(p.body);
			return shell(
				<>
					<div class="reading">
						<div class="line article-tools">
							<a href="/?view=feed" data-back="">
								<Icon name="chevron-left" />
								Back
							</a>
							{!!history.length && (
								<span
									class="status-tag"
									data-status={read ? "published" : "draft"}
								>
									{read ? "Published" : "Draft"}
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
								{managed && !history.length && (
									<form method="post">
										<input type="hidden" name="id" value={id} />
										<button
											class="edit"
											type="submit"
											name="action"
											value="take-over"
										>
											<Icon name="pencil" />
											Edit
										</button>
									</form>
								)}
								{managed && (
									<DeletePost id={id} title={p.title} published={live} />
								)}
								{live && star(p)}
								{live && bookmark(p)}
							</div>
						</div>
						<p class="line audience">
							{p.topic.trim() && <span class="topic">{p.topic}</span>}{" "}
							{shown ? (
								<a href={"/public/articles/" + id}>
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
							{byline(!!(await frame).identity.enabled, p)} {times.timestamp(p.recorded)}
							{discussion && (
								<a class="commentlink push" href={commentsPlace}>
									<Icon name="message-square" />
									<span>
										<span data-comment-count="">{talk}</span>{" "}
										<span data-comment-noun="">{commentNoun(talk)}</span>
									</span>
								</a>
							)}
						</div>
						<OutlineDisclosure outline={outline} />
						{p.summary.trim() && <p class="intro">{p.summary}</p>}
					</div>
					<div class="article-body">
						<Elements of={content} />
					</div>
					{discussion && (
						<div class="reading">
							<CommentSection
								post={id}
								comments={thread}
								part={emptied ? 1 : part}
								me={me}
								times={times}
								draft={rejected?.draft}
								author={rejected?.author}
								requestKey={rejected?.requestKey}
								problem={rejected?.problem}
							/>
						</div>
					)}
					<OutlineRail outline={outline}>
						{discussion && (
							<a class="outline-comments" href={commentsPlace}>
								<Icon name="message-square" />
								Comments <span data-comment-count="">{talk}</span>
							</a>
						)}
					</OutlineRail>
					{live && (
						<details open={params.has("save")}>
							<summary id="save">Save to collection</summary>
							{changed && (
								<output id="reader:saved" class="done-note" tabindex={-1}>
									{changed.holds ? "Saved to" : "Removed from"} “{changed.name}
									”.
								</output>
							)}
							{collections.map((c) => (
								<form method="post" class="keeper" data-holds={String(c.holds)}>
									<input type="hidden" name="id" value={id} />
									<input type="hidden" name="collection" value={c.id} />
									<Icon name={c.shared ? "folder" : "folder-lock"} />
									<bdi>{c.name}</bdi>
									{c.holds && (
										<span class="held">
											<Icon name="accepted" />
											Saved
										</span>
									)}
									<button
										type="submit"
										name="action"
										value={c.holds ? "remove" : "save"}
										aria-label={
											(c.holds ? "Remove from " : "Save to ") + c.name
										}
									>
										{c.holds ? "Remove" : "Save"}
									</button>
								</form>
							))}
							{creation("post")}
						</details>
					)}
					{!!history.length && (
						<details>
							<summary>History</summary>
							{history.map((v) => (
								<p>
									<a href={href("post", id) + "&revision=" + v.version}>
										v{v.version} · {v.title} · {v.live ? "Published" : "Draft"}
									</a>{" "}
									<a href={href("write", id) + "&restore=" + v.version}>
										Restore in the editor
									</a>
								</p>
							))}
						</details>
					)}
				</>,
				{
					title: p.title + (version ? ` (revision ${p.version})` : ""),
					outline: outline.length > 0,
				},
			);
		}
		const kind = params.get("kind"),
			q = params.get("q") ?? "";
		const filters = {
			q,
			topic: params.get("topic") ?? "",
			kind: kind === "human" || kind === "agent" ? kind : undefined,
			oldest: params.get("sort") === "oldest",
			mostStars: params.get("sort") === "stars",
			cursor: params.get("cursor") ?? "",
		} as const;
		if (view === "feed" && params.has("panel")) {
			const found = await api.search(filters);
			const talk = await commentCounts(
				env,
				me.id,
				found.items.map((p) => p.id),
			);
			const showAI = !!(await frame).identity.enabled;
			return searchResults({
				...found,
				query: q,
				topic: filters.topic,
				href: (post) => href("post", post),
				credit: (p) => byline(showAI, p, "none"),
				times,
				counts: (p) => (
					<span class="push line">
						<span class="count">
							<Icon name="message-square" />
							{talk.get(p.id) ?? 0}
							<span class="visually-hidden"> comments</span>
						</span>
						<span class="count">
							<Icon name="star" />
							{p.stars}
							<span class="visually-hidden"> stars</span>
						</span>
					</span>
				),
			});
		}
		const one = view === "profile" || view === "collection";
		const starred = view === "starred";
		const title = narrowed(params);
		// A search or a topic of the team feed has the page to itself.
		const alone = !!title && !one && !starred;
		// A missing profile or collection refuses the page, whatever its feed says.
		const [profile, collection, total, team, feed] = await Promise.all([
			view === "profile" ? api.profile(id) : null,
			view === "collection" ? api.collection(id) : null,
			starred ? api.starredTotal() : 0,
			one || starred || alone
				? null
				: env.DB.prepare(`SELECT u.name,m.id,m.avatar,count(*) OVER() total,
   (SELECT count(*) FROM tp_companions c JOIN tp_members a ON a.id=c.owner WHERE a.role!='revoked' AND ${credited}) agents
    FROM tp_members m JOIN user u USING(id) WHERE m.role!='revoked' AND EXISTS(SELECT 1 FROM tp_members WHERE id=? AND role!='revoked') ORDER BY m.id=? DESC,u.name,m.id LIMIT 5`)
						.bind(me.id, me.id)
						.all<{
							name: string;
							id: string;
							avatar: string | null;
							total: number;
							agents: number;
						}>()
						.then(({ results }) => results),
			api.feed({
				...filters,
				owner: view === "profile" ? id : undefined,
				collection: view === "collection" ? id : undefined,
				starred,
				...(view === "profile" && { kind: "human" }),
			}),
		]);
		if (starred && !total)
			return shell(
				<>
					<StarredHeading params={params} />
					<StarredEmpty />
				</>,
				{ title: "Starred" },
			);
		const talk = await commentCounts(
			env,
			me.id,
			feed.items.map((p) => p.id),
		);
		const showAI = !!(await frame).identity.enabled;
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
										href={href("profile", id) + (teammate ? "" : "&as=team")}
										class="line"
									>
										<Icon name="eye" />
										{teammate ? "Exit preview" : "View as teammate"}
									</a>
									{!teammate && (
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
							{own && <div class="push">{creation("profile")}</div>}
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
						{collection.owner === me.id && (
							<CollectionTools
								id={id}
								name={collection.name}
								shared={!!collection.shared}
							>
								{visibility(id, collection.shared)}
							</CollectionTools>
						)}
					</>
				) : alone || starred ? null : (
					<Hero
						people={(team ?? []).map((person) => ({
							...person,
							image: person.avatar
								? "/account?image=" + encodeURIComponent(person.id)
								: undefined,
						}))}
						total={team?.[0]?.total ?? 0}
						agents={showAI ? (team?.[0]?.agents ?? 0) : null}
					/>
				)}
				<div
					data-outlet={
						profile || collection ? undefined : starred ? "starred" : "team"
					}
					data-query={alone ? "view q topic" : "view"}
				>
					{starred ? (
						<StarredHeading params={params} total={total} />
					) : (
						<FeedControls
							action="/"
							params={params}
							title={profile || collection ? "Posts" : "Team feed"}
							main={alone}
						/>
					)}
					{!profile && <FeedFilters action="/" params={params} />}
					<div
						data-outlet={
							profile
								? "profile:" + profile.id + (teammate ? ":team" : "")
								: collection
									? "collection:" + collection.id
									: "feed"
						}
						data-query={feedQuery}
					>
						{(alone || starred) && !!feed.items.length && (
							<h2 class="visually-hidden">Posts</h2>
						)}
						<PostList>
							{feed.items.map((p) => (
								<article>
									<div class="line">
										{byline(showAI, p)}
										{times.timestamp(p.recorded)}
									</div>
									<h3>
										<a href={href("post", p.id)}>{p.title}</a>
									</h3>
									{p.summary.trim() && <p>{p.summary}</p>}
									<div class="line metrics">
										{p.topic.trim() && (
											<a class="topic" href={link("topic", p.topic)}>
												{p.topic}
											</a>
										)}
										<div class="push line">
											<a
												class="reaction"
												href={href("post", p.id) + commentsPlace}
												aria-label={
													"Comments · " +
													(talk.get(p.id) ?? 0) +
													" · " +
													p.title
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
						{!feed.items.length &&
							(starred ? (
								<div class="empty-list">
									<p>No starred post matches.</p>
									<a href="/?view=starred">Show all starred posts</a>
								</div>
							) : title || filters.kind || filters.cursor ? (
								<p>No posts found.</p>
							) : profile || (collection && collection.owner !== me.id) ? (
								<p>No posts yet.</p>
							) : (
								<div class="empty-list">
									{collection ? (
										<>
											<p>
												No posts yet. Press the bookmark on a post to keep it
												here.
											</p>
											<a href="/?view=feed">Open the team feed</a>
										</>
									) : (
										<>
											<p>No posts yet.</p>
											<a href="/?view=write">
												<Icon name="plus" />
												Write the first post
											</a>
										</>
									)}
								</div>
							))}
						<div data-pages="" class="line">
							<label hidden>
								<input type="checkbox" data-auto="" checked /> Load
								automatically
							</label>
							{feed.next && (
								<a data-more="" href={link("cursor", feed.next)}>
									Load more
								</a>
							)}
							<output data-progress="" />
						</div>
					</div>
				</div>
			</>,
			{
				title: starred ? "Starred" : ((profile ?? collection)?.name ?? title),
			},
		);
	} catch (error) {
		if (!(error instanceof ArticleError)) throw error;
		if (error.code === "unavailable") {
			const draft =
				view === "post" &&
				!params.has("revision") &&
				(await env.DB.prepare(
					`SELECT 1 FROM tp_posts p WHERE p.id=?2 AND p.published IS NULL AND ${editable}`,
				)
					.bind(me.id, id)
					.first());
			return await notFound(
				request,
				refusalFrame,
				draft ? isDraft(id) : undefined,
			);
		}
		return problemPage(
			await refusalFrame(),
			error.code === "invalid" ? 400 : error.code === "unread" ? 503 : 409,
			"Could not complete the request",
			error.message,
			toFeed,
		);
	}
}

/** The bundled Inter face and its stylesheet. Public, so signed-out pages share the type. */
export function typeAsset(request: Request, view: "typography" | "font") {
	return view === "typography"
		? fixed(request, paths.typography, typographyCode, "text/css")
		: fixed(
				request,
				paths.font,
				Uint8Array.from(atob(font), (ch) => ch.charCodeAt(0)),
				"font/woff2",
			);
}
