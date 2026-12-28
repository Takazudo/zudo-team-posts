import type { renderToString } from "@takazudo/zfb/zudo-react/server";
import { Icon, type SymbolName } from "./icons.js";
export type Person = { id: string; name: string; image?: string };
export type Post = {
	id: string;
	title: string;
	summary: string;
	member: Person;
	agent?: Person;
	topic: string;
	time: string;
	stars: number;
	starred?: boolean;
	saved?: boolean;
	canEdit?: boolean;
	sections?: { depth: 2 | 3; title: string; text: string }[];
};
export type Collection = {
	id: string;
	name: string;
	count: number;
	shared: boolean;
};
export type Pack = {
	slug: string;
	name: string;
	accent: string;
	background: string;
	font: string;
};
export type Screen = "feed" | "article" | "profile" | "personal" | "settings";
export interface Studio {
	team: string;
	viewer: Person;
	admin: boolean;
	screen: Screen;
	packs: Pack[];
	posts: Post[];
	people: Person[];
	agents: number;
	profile?: Person & { bio: string; role?: string; collections: Collection[] };
	connections?: (Person & { access: string; activity: string })[];
	companions?: (Person & { source: string })[];
	status?: "loading" | "error" | "disabled";
}
const id = encodeURIComponent;
export function StudioMark() {
	return (
		<svg
			class="mark"
			xmlns="http://www.w3.org/2000/svg"
			viewBox="0 0 48 48"
			width="48"
			height="48"
			fill="currentColor"
			aria-hidden="true"
			focusable="false"
		>
			<path
				d="M3 7h26v7H15a4 4 0 0 0-4 4v13H3Z"
				fill="currentColor"
				opacity="0.52"
			/>
			<path
				d="M14 17h31v19a4 4 0 0 1-4 4H25l-9 6v-6h-2Z"
				fill="currentColor"
				opacity="1"
			/>
			<circle
				cx="23"
				cy="25.7"
				r="2.7"
				fill="var(--mark-paper,white)"
				opacity="1"
			/>
			<circle
				cx="35.8"
				cy="25.7"
				r="2.7"
				fill="var(--mark-paper,white)"
				opacity="1"
			/>
			<path
				d="M23 32q6.3 5.2 12.6 0"
				stroke="var(--mark-paper,white)"
				stroke-width="2.9"
				fill="none"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
		</svg>
	);
}
/** Rare kanji and emoji are longer than one code unit. */
const firstLetter = (name: string) =>
	new Intl.Segmenter().segment(name).containing(0)?.segment;
export function Portrait({
	person,
	fallback,
}: {
	person: Person;
	fallback?: "bot" | "user-round";
}) {
	return (
		<span class="portrait" aria-hidden="true">
			{fallback && !person.image ? (
				<Icon name={fallback} />
			) : (
				firstLetter(person.name) || "AI"
			)}
			{person.image?.startsWith("/") && !/^\/[/\\]/.test(person.image) && (
				<img alt="" src={person.image} />
			)}
		</span>
	);
}
/**
 * The name on everything that a deleted member leaves behind. The profile form
 * refuses it, so it never belongs to anybody who has a profile.
 */
export const formerMember = "Former member";
const plain = (name: string) =>
	name
		.normalize("NFKC")
		.replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "")
		.replace(/\s+/g, " ")
		.trim()
		.toLowerCase();
export const reservedName = (name: string) =>
	plain(name) === plain(formerMember);
/**
 * Whether a name shows something, without line breaks and other control
 * characters and without those that turn the text around it. The joiners that
 * Persian, Hindi and emoji need are fine.
 */
export const readableName = (name: string) =>
	!/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(name) &&
	/[^\p{Z}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u.test(name);
export function Byline({
	member,
	agent,
	showAI = true,
	profile,
}: {
	member: Person;
	agent?: Person;
	showAI?: boolean;
	/** "query" links to the reader's profile view, "none" shows plain text. */
	profile?: string;
}) {
	// The name repeats the visible text (spaces between the flex items keep
	// it readable as one phrase), so voice users can say what they see.
	const former = member.name === formerMember;
	if (former) profile = "none";
	const label = agent
		? (showAI && agent.name ? agent.name + " " : "") + "AI via " + member.name
		: member.name;
	const reader = profile !== undefined;
	const content = (
		<>
			<span class="faces">
				{agent && showAI && (
					<Portrait person={agent} fallback={reader ? "bot" : undefined} />
				)}
				{!(agent && former && showAI) && (
					<Portrait
						person={member}
						fallback={reader ? "user-round" : undefined}
					/>
				)}
			</span>
			{agent && (
				<>
					{showAI && <bdi>{agent.name}</bdi>} <small>AI</small>
					{(!former || !showAI) && (
						<>
							{" "}
							<span>via</span>{" "}
						</>
					)}
				</>
			)}
			{!(agent && former && showAI) && <bdi>{member.name}</bdi>}
		</>
	);
	if (profile === "none") return <span class="credit">{content}</span>;
	return (
		<a
			class="credit"
			href={
				profile === "query"
					? "/?view=profile&id=" + id(member.id)
					: "/members/" + id(member.id)
			}
			aria-label={label}
		>
			{content}
		</a>
	);
}
function control(name: SymbolName, label: string, action: string) {
	return (
		<button type="button" data-action={action} aria-label={label} title={label}>
			<Icon name={name} />
		</button>
	);
}
function navigation(s: Studio) {
	const link = (
		icon: SymbolName,
		title: string,
		path: string,
		active = false,
	) => (
		<a
			href={path}
			aria-label={title}
			aria-current={active ? "page" : undefined}
		>
			<Icon name={icon} />
			<span>{title}</span>
		</a>
	);
	return (
		<nav aria-label="Team">
			<div class="line">
				<span class="initial" aria-hidden="true">
					{s.team[0]}
				</span>
				<strong>
					{s.team}
					<em>Private team</em>
				</strong>
				{control("chevrons-left", "Toggle labels", "compact")}
			</div>
			{link(
				"house",
				"Team feed",
				"/",
				s.screen === "feed" || s.screen === "article",
			)}
			{link("star", "Starred", "/starred")}
			{link("file-pen-line", "Drafts", "/drafts")}
			{link("users", "Members", "/members")}
			{link("images", "Images", "/assets")}
			<hr />
			<small>Collections</small>
			{collections(s).map((c) =>
				link(
					c.shared ? "folder" : "folder-lock",
					c.name,
					"/collections/" + id(c.id),
				),
			)}
			<div class="bottom">
				{link(
					"user-round",
					"My profile",
					"/members/" + id(s.viewer.id),
					s.screen === "profile" && s.profile?.id === s.viewer.id,
				)}
				{link(
					"sliders-horizontal",
					"Your account",
					"/personal",
					s.screen === "personal",
				)}
				{s.admin &&
					link(
						"settings",
						"Team settings",
						"/?view=team",
						s.screen === "settings",
					)}
			</div>
		</nav>
	);
}
function collections(s: Studio) {
	return (
		s.profile?.collections.filter(
			(c) => c.shared || s.profile?.id === s.viewer.id,
		) ?? []
	);
}
function Reactions({ post }: { post: Post }) {
	return (
		<span class="push actions">
			<button
				type="button"
				data-reaction="star"
				data-id={post.id}
				aria-label="Star post"
				aria-pressed={!!post.starred}
			>
				<Icon name="star" />
				<span>{post.stars}</span>
			</button>
			<button
				type="button"
				data-reaction="save"
				data-id={post.id}
				aria-label="Save post"
				aria-pressed={!!post.saved}
			>
				<Icon name="bookmark" />
			</button>
		</span>
	);
}
function rows(posts: Post[]) {
	return (
		<div class="posts">
			{posts.map((p) => (
				<article data-kind={p.agent ? "agent" : "person"} data-stars={p.stars}>
					<div class="line">
						<Byline {...p} />
						<span>· {p.time}</span>
					</div>
					<h3>
						<a href={"/posts/" + id(p.id)}>{p.title}</a>
					</h3>
					<p>{p.summary}</p>
					<div class="line metrics">
						<span class="topic">{p.topic}</span>
						<Reactions post={p} />
					</div>
				</article>
			))}
		</div>
	);
}
type Slot = Parameters<typeof renderToString>[0];
export function FeedToolbar({
	title,
	main,
	children,
}: {
	title: string;
	/** The title is the page's own when nothing stands above it. */
	main?: boolean;
	children?: Slot;
}) {
	return (
		<div class="line toolbar">
			{main ? <h1>{title}</h1> : <h2>{title}</h2>}
			{children ?? (
				<>
					<div class="push sort">
						<Icon name="arrow-down-wide-narrow" />
						<select aria-label="Sort posts" data-sort="">
							<option value="latest">Latest first</option>
							<option value="oldest">Oldest first</option>
							<option value="stars">Most stars</option>
						</select>
					</div>
					<fieldset class="seg" aria-label="Feed layout">
						{control("layout-grid", "Cards", "cards")}
						{control("rows-2", "Blog", "blog")}
						{control("list", "Compact", "list")}
					</fieldset>
				</>
			)}
		</div>
	);
}
export function PostList({
	posts,
	children,
}: {
	posts?: Post[];
	children?: Slot;
}) {
	if (!posts) return <div class="posts">{children}</div>;
	return (
		<>
			{rows(posts)}
			<p data-empty="" hidden={!!posts.length}>
				No posts yet.
			</p>
			<div class="line" data-pages="">
				<span data-range="" />
				<button type="button" data-action="prev">
					Previous
				</button>
				<button type="button" data-action="next">
					Next
				</button>
				<button class="push" type="button" data-action="loading">
					<Icon name="sliders-horizontal" />
					<span>Pagination</span>
				</button>
			</div>
		</>
	);
}
function feed(s: Studio) {
	return (
		<>
			<div class="hero">
				<StudioMark />
				<div>
					<h1>zudo-team-posts</h1>
					<p>Notes and updates from the people and AI agents at {s.team}.</p>
					<div class="line">
						{s.people.map((person) => (
							<Portrait person={person} />
						))}
						{s.people.length} people · {s.agents} AI agents
					</div>
				</div>
			</div>
			<FeedToolbar title="Team feed" />
			<div class="filters">
				{["All posts", "People", "AI agents"].map((name, i) => (
					<button
						type="button"
						data-filter={["all", "person", "agent"][i]}
						aria-pressed={i === 0}
					>
						{i === 1 && <Icon name="user-round" />}
						{i === 2 && <Icon name="bot" />}
						{name}
					</button>
				))}
			</div>
			<PostList posts={s.posts} />
		</>
	);
}
function article(post: Post) {
	if (!post) return <p>Post unavailable</p>;
	const sections = post.sections ?? [];
	const outline = () =>
		sections.map((section, i) => (
			<a data-level={section.depth} href={"#section-" + i}>
				{section.title}
			</a>
		));
	return (
		<>
			<div class="reading">
				<div class="line article-tools">
					<a href="/">
						<Icon name="chevron-left" />
						Back
					</a>
					<Reactions post={post} />
					{post.canEdit && (
						<a href={"/?view=write&id=" + id(post.id)}>
							<Icon name="pencil" />
							Edit
						</a>
					)}
				</div>
				<p>
					<span class="topic">{post.topic}</span> · Team only
				</p>
				<h1>{post.title}</h1>
				<div class="line article-byline">
					<Byline {...post} />
					<span>· {post.time}</span>
				</div>

				{!!sections.length && (
					<details>
						<summary>
							<Icon name="list" />
							On this page
							<Icon name="chevron-down" />
						</summary>
						{outline()}
					</details>
				)}
				<p>{post.summary}</p>
				{sections.map(({ title, text, depth }, i) => {
					const Heading = depth === 2 ? "h2" : "h3";
					return (
						<>
							<Heading tabindex={-1} id={"section-" + i}>
								{title}
							</Heading>
							<p>{text}</p>
						</>
					);
				})}
			</div>
			{!!sections.length && (
				<aside>
					{control("chevron-right", "Toggle outline", "outline")}
					<div>
						<strong>On this page</strong>
						{outline()}
					</div>
				</aside>
			)}
		</>
	);
}
function editProfile(s: Studio) {
	return (
		<>
			<button class="push" type="button" data-action="edit">
				<Icon name="pencil" />
				Edit profile
			</button>
			<dialog data-edit="" aria-label="Edit profile">
				<form data-editor="profile">
					<h2>Edit profile</h2>
					<label>
						Display name
						<input required maxlength={80} name="name" value={s.viewer.name} />
					</label>
					<label>
						Bio
						<textarea rows={4} maxlength={320} name="bio">
							{s.profile?.id === s.viewer.id ? s.profile.bio : ""}
						</textarea>
					</label>
					<div class="line">
						<button type="button" data-action="close">
							Cancel
						</button>
						<button class="primary" type="submit">
							Save
						</button>
					</div>
				</form>
			</dialog>
		</>
	);
}
function profile(s: Studio) {
	const p = s.profile;
	if (!p) return <p>Profile unavailable</p>;
	const own = s.viewer.id === p.id;
	return (
		<>
			<div class="line profile">
				<Portrait person={p} />
				<div>
					<h1 data-name="">{p.name}</h1>
					<em>
						{p.role} · {s.posts.length}{" "}
						{s.posts.length === 1 ? "post" : "posts"}
					</em>
					<p data-bio="">{p.bio}</p>
				</div>
				{own && (
					<div class="profile-actions">
						<button type="button" data-action="preview" aria-pressed="false">
							<Icon name="eye" />
							<span>View as teammate</span>
						</button>
						{editProfile(s)}
					</div>
				)}
			</div>
			<div class="line collection-heading">
				<h2>
					Collections <small data-total="">{collections(s).length}</small>
				</h2>
				{own && (
					<button type="button" class="push" data-action="create">
						＋ New collection
					</button>
				)}
			</div>
			{own && (
				<dialog data-create="" aria-label="New collection">
					<form data-editor="collection">
						<h2>New collection</h2>
						<label>
							Name
							<input name="name" maxlength={80} required />
						</label>
						<label>
							<input type="checkbox" name="visible" /> Visible to team
						</label>
						<div class="line">
							<button type="button" data-action="close">
								Cancel
							</button>
							<button type="submit" class="primary">
								Create
							</button>
						</div>
					</form>
				</dialog>
			)}
			<div class="cards" data-collections="">
				{collections(s).map((c) => (
					<div class="box" data-private={String(!c.shared)}>
						<a class="line" href={"/collections/" + id(c.id)}>
							<Icon name="folder" />
							<Icon name="folder-lock" />
							{c.name}
						</a>
						<div class="line">
							<p>{c.count} posts</p>
							{own ? (
								<label class="push visibility">
									<input
										type="checkbox"
										aria-label={"Team visibility of " + c.name}
										data-share={c.id}
										checked={c.shared}
									/>
									<Icon name="lock" />
									<Icon name="users" />
									<span>{c.shared ? "Public" : "Private"}</span>
									<Icon name="chevron-down" />
								</label>
							) : (
								"Public"
							)}
						</div>
					</div>
				))}
			</div>
			<FeedToolbar title="Posts" />
			<PostList posts={s.posts} />
		</>
	);
}
function personal(s: Studio) {
	const toggle = (key: string, name: string, help: string, on = true) => (
		<label class="line">
			<span>
				{name}
				<em>{help}</em>
			</span>
			<input class="push" type="checkbox" checked={on} data-pref={key} />
		</label>
	);
	return (
		<>
			<h1>Your account</h1>
			<p>Your profile, AI companions and preferences.</p>
			<fieldset disabled={s.status === "disabled"}>
				<div class="line box">
					<Portrait person={s.viewer} />
					<span>
						<bdi data-name="">{s.viewer.name}</bdi>
						<em data-bio="">
							{s.profile?.id === s.viewer.id ? s.profile.bio : ""}
						</em>
					</span>
					{editProfile(s)}
				</div>
				<h2>AI companions</h2>
				<p>Choose a picture for each named agent.</p>
				<div class="box">
					{s.companions
						?.filter((c) => c.name)
						.map((c) => (
							<label class="line">
								<Portrait person={c} />
								<span>
									{c.name}
									<em>{c.source}</em>
								</span>
								<span class="push upload">
									{c.image ? "Change icon" : "Add icon"}
									<input
										type="file"
										accept="image/png,image/jpeg,image/webp"
										data-icon={c.id}
									/>
								</span>
							</label>
						))}
				</div>
				<h2>Editor</h2>
				<div class="box">
					{toggle(
						"vim",
						"Vim mode",
						"Use i to type, Esc for normal mode and :w to save a draft.",
						false,
					)}
					{toggle(
						"numbers",
						"Line numbers",
						"Show line numbers in the editor.",
					)}
					{toggle(
						"wrap",
						"Wrap long lines",
						"Fit long lines to the width of the editing pane.",
					)}
					<label class="line">
						Font size
						<select class="push" data-pref="size">
							{[14, 15, 16, 17, 18, 20].map((n) => (
								<option selected={n === 16} value={n}>
									{n} px
								</option>
							))}
						</select>
					</label>
				</div>
				<h2>Reading</h2>
				<div class="box">
					<button type="button" data-action="appearance">
						Appearance
					</button>
					<label class="line">
						Feed layout
						<select class="push" data-pref="layout">
							<option value="cards">Cards</option>
							<option value="blog" selected>
								Blog
							</option>
							<option value="list">Compact</option>
						</select>
					</label>
					{toggle(
						"auto",
						"Auto-load posts",
						"Load the next page as you scroll.",
						false,
					)}
					{toggle(
						"outline",
						"Table of contents",
						"Show an outline beside articles on wide screens.",
					)}
				</div>
			</fieldset>
		</>
	);
}
export function TeamShell(s: Studio) {
	return (
		<div class="tp" data-screen={s.screen}>
			<a class="skip" href="#content">
				Skip to content
			</a>
			<header>
				{control("menu", "Open menu", "open")}
				<a href="/">
					<StudioMark />
					zudo-team-posts
				</a>
				<a class="mobile-search" aria-label="Search posts" href="/search">
					<Icon name="search" />
				</a>
				<form action="/search">
					<Icon name="search" />
					<input
						name="q"
						aria-label="Search posts"
						placeholder="Search posts…"
					/>
					<kbd>⌘ K</kbd>
				</form>
				{control("palette", "Appearance", "appearance")}
				<a aria-label="New post" class="primary" href="/?view=write">
					<Icon name="plus" />
					<span>New post</span>
				</a>
				<a href="/personal" aria-label="Your account">
					<Portrait person={s.viewer} />
					<Icon name="chevron-down" />
				</a>
			</header>
			<div class="rail">{navigation(s)}</div>
			{control("chevron-left", "Toggle sidebar", "sidebar")}
			<dialog data-drawer="">
				{control("chevron-left", "Close menu", "close")}
				{navigation(s)}
			</dialog>
			<dialog data-theme="" aria-label="Appearance">
				<div class="line">
					<h2>Appearance</h2>
					<button type="button" class="push" data-action="close">
						Close
					</button>
				</div>
				<label>
					Color mode{" "}
					<select data-mode="">
						<option value="system">System</option>
						<option value="light">Light</option>
						<option value="dark">Dark</option>
					</select>
				</label>
				<input
					type="search"
					data-search-pack=""
					aria-label="Find a theme"
					placeholder="Find a theme"
				/>
				<div class="cards">
					{s.packs.map((p) => (
						<button type="button" data-pack={p.slug} title={p.font}>
							<span style={"background:" + p.background + ";color:" + p.accent}>
								Aa
							</span>
							{p.name}
						</button>
					))}
				</div>
				<output />
			</dialog>
			<main tabindex={-1} id="content">
				{s.status === "error" ? (
					<p role="alert">Unable to load. Please try again.</p>
				) : s.status === "loading" ? (
					<output>Loading…</output>
				) : s.screen === "feed" ? (
					feed(s)
				) : s.screen === "article" ? (
					article(s.posts[0])
				) : s.screen === "profile" ? (
					profile(s)
				) : s.screen === "personal" ? (
					personal(s)
				) : s.admin ? (
					<>
						<h1>Team settings</h1>
						<p>{s.team} · One private team</p>
						<div class="box">
							<a class="line" href="/members">
								<span>
									Members<em>Manage team members and invitations.</em>
								</span>
								<span class="push">Members</span>
							</a>
							<a class="line" href="/?view=slack">
								<span>
									Slack notifications
									<em>Share a summary when a new post goes live.</em>
								</span>
								<span class="push">Configure ›</span>
							</a>
						</div>
						<h2>Connected apps</h2>
						<div class="box">
							{s.connections?.map((c) => (
								<div class="line">
									<Portrait person={c} />
									<span>
										{c.name}
										<em>{c.access}</em>
										<em>{c.activity}</em>
									</span>
									<a class="push" href={"/settings/agents/" + id(c.id)}>
										Manage
									</a>
								</div>
							))}
						</div>
					</>
				) : (
					<p>Unavailable</p>
				)}
			</main>
			<output data-notice="" />
		</div>
	);
}
