import { aiIdentity } from "./aiidentity.js";
// The frame around every member page: header, rail, theme picker and drawer.
import { typographyLink } from "./assets.js";
import { page } from "./account.js";
import type { Bindings, Identity } from "./auth.js";
import { memberArticles } from "./domain.js";
import { transitions } from "./feedview.js";
import { SiteFooter } from "./footer.js";
import { Icon } from "./icons.js";
import { Bell, unreadCount } from "./inbox.js";
import { publicReading } from "./publication.js";
import { integrity, script } from "./resources.js";
import { SearchField, SearchPanel } from "./search.js";
import { Portrait, StudioMark } from "./studio.js";
import { ThemeButton, ThemeDialog } from "./theme.js";
import {
	commentHash,
	inboxHash,
	navigationHash,
	preferenceHash,
	searchHash,
	writerHash,
} from "./writerbundle.js";

type Content = Parameters<typeof page>[0];
export type FrameOptions = {
	/** What the browser calls the page. Only the feed has an empty one. */
	title: string;
	outline?: boolean;
	status?: number;
};
/** Puts content into the member frame and answers with the whole page. */
export type Frame = (content: Content, options: FrameOptions) => Response;

/** The same, for content that is ready before the frame has read its own data. */
export type PendingFrame = (
	content: Content,
	options: FrameOptions,
) => Promise<Response>;

/** The policy of private pages; `scripts` are the hashes a page may run. */
export function pagePolicy(...scripts: string[]) {
	return (
		"default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" +
		(scripts.length
			? "; script-src '" + scripts.join("' '") + "'; connect-src 'self'"
			: "")
	);
}

/**
 * The form of a new collection, or of the new name for the collection `renamed`.
 * Without `action` it goes to the page it is on.
 */
function CollectionForm({
	id,
	action,
	name,
	shared = true,
	renamed,
}: {
	id: string;
	action?: string;
	name?: string;
	shared?: boolean;
	renamed?: string;
}) {
	return (
		<form method="post" action={action} class="collection-form">
			<div>
				<input
					required
					maxlength={80}
					name="name"
					value={name}
					placeholder="Collection name"
					aria-label="Collection name"
					aria-describedby={id}
				/>
				<small id={id}>Up to 80 characters</small>
			</div>
			{renamed ? (
				<input type="hidden" name="id" value={renamed} />
			) : (
				<select name="visibility" aria-label="Visibility">
					<option value="public">Public · team only</option>
					<option value="private" selected={!shared}>
						Private
					</option>
				</select>
			)}
			<button
				type="submit"
				class="primary"
				name="action"
				value={renamed ? "rename" : "create"}
			>
				{renamed ? "Rename" : "Create"}
			</button>
		</form>
	);
}
/** "New collection" with its form. `post` puts the open post into it. */
export function creation(place: "menu" | "profile" | "post") {
	return (
		<details>
			<summary class="new-collection">
				<Icon name="plus" />
				New collection
			</summary>
			<CollectionForm
				id={"collection-name:" + place}
				action={place === "post" ? undefined : "/?view=feed"}
			/>
		</details>
	);
}
/** A refused collection name, with what was typed. */
export function refusedCollection(
	title: string,
	problem: string,
	typed: { name: string; shared: boolean; renamed?: string },
	link: { href: string; label: string },
) {
	return (
		<section aria-labelledby="problem">
			<BackLink {...link} />
			<h1 id="problem">{title}</h1>
			<p role="alert" tabindex={-1} autofocus>
				{problem}
			</p>
			<CollectionForm id="collection-name" {...typed} />
		</section>
	);
}

/** Views of the home route that only administrators open. */
export const settingsViews: ReadonlySet<string> = new Set([
	"public",
	"team",
	"slack",
	"sign-in",
]);
/**
 * `view` is the `view` parameter of the home route, or "account" for the pages
 * outside it. `teammate` leaves out what other members cannot see.
 */
export async function memberFrame(
	request: Request,
	env: Bindings,
	me: Identity,
	view: string,
	teammate = false,
) {
	const [mine, unread, open, reader, identity] = await Promise.all([
		memberArticles(env, request, me).profile(me.id),
		unreadCount(env, request, me),
		publicReading(env),
		integrity(),
		aiIdentity(env.DB),
	]);
	const collections = teammate
		? mine.collections.filter((c) => c.shared)
		: mine.collections;
	const current = (...views: string[]) =>
		views.includes(view) ? "page" : undefined;
	const profile = "/?view=profile&id=" + encodeURIComponent(me.id);
	const { searchParams } = new URL(request.url);
	const query = searchParams.get("q") ?? "";
	const shown = view === "collection" ? searchParams.get("id") : null;
	const screen = settingsViews.has(view)
		? "settings"
		: view === "post"
			? "article"
			: ["profile", "history"].includes(view)
				? view
				: view === "account"
					? "personal"
					: "feed";
	const writing = view === "write" || view === "settings";
	// Pages with other scripts or another policy are loaded in full.
	const swapped = !writing && view !== "account";
	const policy = pagePolicy(
		reader,
		inboxHash,
		searchHash,
		// The first page's policy governs every page swapped in after it,
		// so all of them allow the article's comment composer.
		...(view === "account"
			? [preferenceHash]
			: writing
				? [writerHash]
				: [navigationHash, commentHash]),
	);
	const render: Frame = (content, { title, outline = false, status = 200 }) => {
		const body = page(
			<div
				class="tp"
				data-reader={me.id}
				data-screen={screen}
				data-layout="blog"
				data-outline={String(outline)}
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
						zudo-team-posts
					</a>
					<SearchField action="/" view="feed" query={query} />
					<Bell unread={unread} />
					<a href="/?view=assets" aria-label="Images">
						<Icon name="images" />
					</a>
					<ThemeButton />
					<a class="new-post" href="/?view=write" aria-label="New post">
						<Icon name="plus" />
						<span>New post</span>
					</a>
					<a href={profile} aria-label="My profile">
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
				<SearchPanel source="/?view=feed" stars />
				<ThemeDialog member />
				<dialog aria-label="Navigation" data-drawer="">
					<form method="dialog">
						<button type="submit">Close navigation</button>
					</form>
				</dialog>
				<div
					class="rail"
					id="reader:rail"
					data-zfb-transition-persist={
						"tp-rail:" +
						me.id +
						":" +
						me.role +
						":" +
						identity.enabled +
						(open ? ":public" : "")
					}
				>
					<nav aria-label="Team">
						<div class="line">
							<StudioMark />
							<span>
								zudo-team-posts
								<small>
									<Icon name={open ? "eye" : "lock"} />{" "}
									{open ? "Public team" : "Private team"}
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
						<a href="/?view=feed" aria-current={current("feed", "post")}>
							<Icon name="house" />
							Team feed
						</a>
						<a href="/?view=starred" aria-current={current("starred")}>
							<Icon name="star" />
							Starred
						</a>
						<a
							href="/?view=drafts"
							aria-current={current("drafts", "write", "history")}
						>
							<Icon name="file-pen-line" />
							My posts
						</a>
						{me.role === "admin" && (
							<a href="/?view=team" aria-current={current(...settingsViews)}>
								<Icon name="settings" />
								Team settings
							</a>
						)}
						{view !== "write" && (
							<a href="/account" aria-current={current("account", "settings")}>
								<Icon name="settings" />
								Your account
							</a>
						)}
						{!!identity.enabled && (
							<a
								href="/?view=assets#companions"
								aria-current={current("assets")}
							>
								<Icon name="bot" />
								AI companions
							</a>
						)}
						<hr />
						<strong>Collections</strong>
						{collections.map((c) => (
							<a
								href={"/?view=collection&id=" + encodeURIComponent(c.id)}
								aria-current={c.id === shown ? "page" : undefined}
							>
								<Icon name={c.shared ? "folder" : "folder-lock"} />
								{c.name} <span class="push">{c.total}</span>
							</a>
						))}
						{creation("menu")}
						{view === "write" && (
							<>
								<a class="writer-profile" href={profile}>
									<Icon name="user-round" />
									My profile
								</a>
								<a href="/account">
									<Icon name="settings" />
									Your account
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
				<main id="content">{content}</main>
				{!writing && view !== "history" && (
					<SiteFooter me={me} showAI={!!identity.enabled} />
				)}
			</div>,
			{ title },
		)
			.replace(
				"</head>",
				() => typographyLink + (swapped ? transitions : "") + "</head>",
			)
			.replace(
				"</body>",
				() =>
					'<script id="reader:script" data-zfb-rerun>' +
					script +
					"</script></body>",
			);
		return new Response(body, {
			status,
			headers: {
				"Content-Type": "text/html; charset=utf-8",
				"Content-Security-Policy":
					view === "account"
						? policy
						: policy + "; style-src-elem 'self' 'unsafe-inline'",
			},
		});
	};
	return { mine, open, collections, render, identity };
}

/** For when the member frame's own data cannot be read. */
export const plainFrame: Frame = (content, { title, status = 200 }) =>
	new Response(
		page(
			<div class="tp account">
				<main>{content}</main>
			</div>,
			{ title },
		).replace("</head>", () => typographyLink + "</head>"),
		{ status, headers: { "Content-Type": "text/html; charset=utf-8" } },
	);

/** The link above a heading to the page it belongs to. */
export function BackLink({ href, label }: { href: string; label: string }) {
	return (
		<a class="back-link" href={href}>
			<Icon name="chevron-left" />
			{label}
		</a>
	);
}

/** A refusal inside the frame, or on a plain page when there is no frame. */
export function problemPage<Page extends Response | Promise<Response>>(
	frame: ((content: Content, options: FrameOptions) => Page) | undefined,
	status: number,
	title: string,
	message: string,
	link: { href: string; label: string },
) {
	return (frame ?? plainFrame)(
		<section class="empty-list" aria-labelledby="problem">
			<h1 id="problem">{title}</h1>
			<p role="alert" tabindex={-1} autofocus>
				{message}
			</p>
			<a href={link.href}>{link.label}</a>
		</section>,
		{ title, status },
	);
}
