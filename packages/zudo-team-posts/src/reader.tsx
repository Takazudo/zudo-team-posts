import { Icon } from "./icons.js";
import { page } from "./account.js";
import type { Bindings, Identity } from "./auth.js";
import {
	ArticleError,
	memberArticles,
	parseArticle,
	type Article,
	type Block,
} from "./domain.js";
import { memberMedia } from "./media.js";
import { Byline, StudioMark, Portrait } from "./studio.js";
const href = (view: string, id = "") =>
	"/?view=" + view + "&id=" + encodeURIComponent(id);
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
function block(b: Block) {
	switch (b.kind) {
		case "heading": {
			const Heading = (["h1", "h2", "h3", "h4", "h5", "h6"] as const)[
				b.depth - 1
			];
			return <Heading id={b.id}>{b.text}</Heading>;
		}
		case "paragraph":
			return <p>{b.text}</p>;
		case "code":
			return (
				<pre>
					<code>{b.text}</code>
				</pre>
			);
		case "image":
			return <img src={href("media", b.target)} alt={b.text} width="100%" />;
		case "link":
			return (
				<p>
					<a rel="noreferrer" href={b.target}>
						{b.text}
					</a>
				</p>
			);
		case "asset":
			return (
				<p>
					<a href={href("media", b.target)}>Attachment · {b.text}</a>
				</p>
			);
		case "table":
			return (
				<table>
					<thead>
						<tr>
							{b.rows[0].map((cell) => (
								<th>{cell}</th>
							))}
						</tr>
					</thead>
					<tbody>
						{b.rows.slice(1).map((row) => (
							<tr>
								{row.map((cell) => (
									<td>{cell}</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			);
		case "details":
		case "tab":
			return (
				<details>
					<summary>{b.label}</summary>
					<p>{b.text}</p>
				</details>
			);
		default:
			return (
				<blockquote>
					<strong>{b.label}</strong>
					<p>{b.text}</p>
				</blockquote>
			);
	}
}
function creation() {
	return (
		<details>
			<summary>New collection</summary>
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
				aria-pressed={!!p.starred}
				value={p.starred ? "unstar" : "star"}
			>
				{p.starred ? "Unstar" : "Star"} · {p.stars}
			</button>
		</form>
	);
}
function upload(companion?: string) {
	return (
		<form method="post" enctype="multipart/form-data">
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
				aria-label="PNG image"
			/>
			<button type="submit" name="action" value="upload">
				{companion ? "Set image" : "Upload PNG"}
			</button>
		</form>
	);
}
const html = (content: Parameters<typeof page>[0], status = 200) =>
	new Response(page(content), {
		status,
		headers: { "Content-Type": "text/html; charset=utf-8" },
	});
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
	try {
		if (request.method === "POST") {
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
			return new Response(null, {
				status: 303,
				headers: { Location: location },
			});
		}
		if (view === "media") return await media.get(id);
		const mine = await api.profile(me.id);
		const screen =
			view === "post" ? "article" : view === "profile" ? "profile" : "feed";
		const shell = (inside: Parameters<typeof page>[0], layout = "blog") =>
			html(
				<div
					class="tp"
					data-screen={screen}
					data-layout={layout}
					data-outline={screen === "article" ? "true" : "false"}
				>
					<a class="skip" href="#content">
						Skip to content
					</a>
					<header>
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
						<a class="push" href="/?view=assets" aria-label="Assets">
							<Icon name="images" />
						</a>
						<a href={href("profile", me.id)} aria-label="My profile">
							<Portrait person={{ id: me.id, name: me.name }} />
						</a>
					</header>
					<div class="rail">
						<nav aria-label="Team">
							<a href="/?view=feed">
								<Icon name="house" />
								Team feed
							</a>
							<a href="/?view=starred">
								<Icon name="star" />
								Starred
							</a>
							<a href="/account">
								<Icon name="settings" />
								Your account
							</a>
							<a href="/?view=assets">
								<Icon name="bot" />
								AI companions
							</a>
							<strong>Collections</strong>
							{mine.collections.map((c) => (
								<a href={href("collection", c.id)}>
									{c.name} · {c.total}
								</a>
							))}
							{creation()}
						</nav>
					</div>
					<main id="content">
						{inside}
						<footer>
							<a href="/?view=feed">Team feed</a> ·{" "}
							<a href="/?view=starred">Starred</a> ·{" "}
							<a href="/account">Your account</a>
						</footer>
					</main>
				</div>,
			);
		if (view === "search")
			return shell(
				<>
					<h1>Search</h1>
					<form action="/" class="line">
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
					{library.assets.map((a) => (
						<article>
							<img width="96" src={href("media", a.id)} alt={a.label} />
							<p>
								{a.folder} / {a.label} · {a.uses} references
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
			const { blocks, outline } = parseArticle(p.body);
			const history = await api.history(id);
			return shell(
				<>
					<div class="reading">
						<div class="line article-tools">
							<a href="/?view=feed">
								<Icon name="chevron-left" />
								Back
							</a>
							<span class="push">{star(p)}</span>
						</div>
						<p>
							<span class="topic">{p.topic}</span> · Team only
						</p>
						<h1>{p.title}</h1>
						<div class="line article-byline">
							{credit(p)}{" "}
							<span>
								· {new Date(p.recorded * 1000).toISOString().slice(0, 10)}
							</span>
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
										{h.text}
									</a>
								))}
							</details>
						)}
						<p>{p.summary}</p>
					</div>
					{blocks.map((b) =>
						b.kind === "details" || b.kind === "tab" ? (
							block(b)
						) : (
							<div class="reading">{block(b)}</div>
						),
					)}
					{!!outline.length && (
						<aside>
							<div>
								<strong>On this page</strong>
								{outline.map((h) => (
									<a data-level={h.depth} href={"#" + h.id}>
										{h.text}
									</a>
								))}
							</div>
						</aside>
					)}
					<details>
						<summary>Save to collection</summary>
						{mine.collections.map((c) => (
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
			);
		}
		const profile = view === "profile" ? await api.profile(id) : null;
		const collection = view === "collection" ? await api.collection(id) : null;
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
		return shell(
			<>
				{profile ? (
					<>
						<div class="line profile">
							<Portrait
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
									<a href="/account" class="line">
										<Icon name="pencil" />
										Edit profile
									</a>
								</div>
							)}
						</div>
						<div class="line collection-heading">
							<h2>
								Collections <small>{profile.collections.length}</small>
							</h2>
							{me.id === id && <div class="push">{creation()}</div>}
						</div>
						<div class="cards" data-collections="">
							{profile.collections.map((c) => (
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
										<span class="push">{c.shared ? "Public" : "Private"}</span>
										{me.id === id && visibility(c.id, c.shared)}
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
						</div>
					</div>
				)}
				<div class="line toolbar">
					<h2>
						{profile ? "Posts" : view === "starred" ? "Starred" : "Team feed"}
					</h2>
					<a
						class="push"
						aria-label={filters.oldest ? "Latest first" : "Oldest first"}
						title={filters.oldest ? "Latest first" : "Oldest first"}
						href={link("sort", filters.oldest ? "latest" : "oldest")}
					>
						<Icon name="arrow-down-wide-narrow" />
					</a>
					<form action="/">
						{Array.from(params)
							.filter(([k]) =>
								["view", "id", "kind", "topic", "q", "sort"].includes(k),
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
				</div>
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
				<div class="posts">
					{feed.items.map((p) => (
						<article>
							<div class="line">
								{credit(p)} ·{" "}
								{new Date(p.recorded * 1000).toISOString().slice(0, 10)}
							</div>
							<h3>
								<a href={href("post", p.id)}>{p.title}</a>
							</h3>
							<p>{p.summary}</p>
							<div class="line metrics">
								<a class="topic" href={link("topic", p.topic)}>
									{p.topic}
								</a>
								{star(p)}
							</div>
						</article>
					))}
				</div>
				{!feed.items.length && <p>No posts found.</p>}
				{feed.next && <a href={link("cursor", feed.next)}>Load more</a>}
			</>,
			layout === "cards" || layout === "list" ? layout : "blog",
		);
	} catch (error) {
		if (!(error instanceof ArticleError)) throw error;
		if (error.code === "unavailable")
			return new Response(null, { status: 404 });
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
