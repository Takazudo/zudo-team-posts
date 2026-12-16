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
	profile?: Person & { bio: string; collections: Collection[] };
	companions?: (Person & { source: string })[];
	status?: "loading" | "error" | "disabled";
}
const id = encodeURIComponent;
function Portrait({ person }: { person: Person }) {
	return (
		<span class="portrait" aria-hidden="true">
			{person.name.slice(0, 1) || "AI"}
			{person.image?.startsWith("/") && !person.image.startsWith("//") && (
				<img alt="" src={person.image} />
			)}
		</span>
	);
}
export function Byline({ member, agent }: { member: Person; agent?: Person }) {
	const label = agent
		? (agent.name ? agent.name + ", " : "") + "AI agent for " + member.name
		: member.name;
	return (
		<a class="credit" href={"/members/" + id(member.id)} aria-label={label}>
			<span class="faces">
				{agent && <Portrait person={agent} />}
				<Portrait person={member} />
			</span>
			{agent && (
				<>
					<bdi>{agent.name}</bdi>
					<small>AI</small>
					<span>via</span>
				</>
			)}
			<bdi>{member.name}</bdi>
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
			{link("images", "Assets", "/assets")}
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
					"Personal settings",
					"/personal",
					s.screen === "personal",
				)}
				{s.admin &&
					link(
						"settings",
						"Team settings",
						"/settings",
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
function rows(posts: Post[]) {
	return (
		<div class="posts">
			{posts.map((p) => (
				<article data-kind={p.agent ? "agent" : "person"} data-stars={p.stars}>
					<div class="line">
						<Byline {...p} />
						<span>· {p.time}</span>
						<span class="topic">{p.topic}</span>
						<span class="push">
							<Icon name="star" /> {p.stars}
						</span>
					</div>
					<h3>
						<a href={"/posts/" + id(p.id)}>{p.title}</a>
					</h3>
					<p>{p.summary}</p>
				</article>
			))}
		</div>
	);
}
function feed(s: Studio) {
	return (
		<>
			<div class="hero">
				<img src="/studio/zudo-team-posts-logo.svg" alt="" />
				<div>
					<h1>Team Posts</h1>
					<p>Notes and updates from the people and AI agents at {s.team}.</p>
					<div class="line">
						{s.people.map((person) => (
							<Portrait person={person} />
						))}
						{s.people.length} people · {s.agents} AI agents
					</div>
				</div>
			</div>
			<div class="line">
				<h2>Team feed</h2>
				<select class="push" aria-label="Sort posts" data-sort="">
					<option>Latest first</option>
					<option>Oldest first</option>
					<option>Most stars</option>
				</select>
				<div class="seg">
					{control("layout-grid", "Cards", "cards")}
					{control("rows-2", "Blog", "blog")}
					{control("list", "Compact", "list")}
				</div>
			</div>
			<div class="filters">
				{["All posts", "People", "AI agents"].map((name, i) => (
					<button
						type="button"
						data-filter={["all", "person", "agent"][i]}
						aria-pressed={i === 0}
					>
						{name}
					</button>
				))}
			</div>
			{rows(s.posts)}
			<p data-empty="" hidden={!!s.posts.length}>
				No posts yet.
			</p>
			<div class="line" data-pages="">
				<button type="button" data-action="prev">
					Previous
				</button>
				<button type="button" data-action="next">
					Next
				</button>
			</div>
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
				<a href="/">‹ Back</a>
				<p>
					<span class="topic">{post.topic}</span> · Team only
				</p>
				<h1>{post.title}</h1>
				<Byline {...post} />
				<hr />
				<p>{post.summary}</p>
				{!!sections.length && (
					<details>
						<summary>On this page</summary>
						{outline()}
					</details>
				)}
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
function profile(s: Studio) {
	const p = s.profile;
	if (!p) return <p>Profile unavailable</p>;
	const own = s.viewer.id === p.id;
	return (
		<>
			<div class="line">
				<Portrait person={p} />
				<h1>{p.name}</h1>
				{own && (
					<a class="push" href="/personal">
						Edit profile
					</a>
				)}
			</div>
			<p>{p.bio}</p>
			<hr />
			<h2>Collections</h2>
			<div class="cards">
				{collections(s).map((c) => (
					<div class="box">
						<a href={"/collections/" + id(c.id)}>{c.name}</a>
						<p>{c.count} posts</p>
						{own ? (
							<label>
								<input type="checkbox" data-share={c.id} checked={c.shared} />{" "}
								Visible to team
							</label>
						) : (
							"Public"
						)}
					</div>
				))}
			</div>
			<h2>Posts</h2>
			{rows(s.posts)}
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
			<h1>Personal settings</h1>
			<p>Your profile, AI companions and preferences.</p>
			<fieldset disabled={s.status === "disabled"}>
				<div class="line box">
					<Portrait person={s.viewer} />
					<span>
						{s.viewer.name}
						<em>{s.profile?.id === s.viewer.id ? s.profile.bio : ""}</em>
					</span>
					<a class="push" href="/personal/edit">
						Edit profile
					</a>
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
								<span class="push">
									Change icon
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
					<img src="/studio/zudo-team-posts-logo.svg" alt="" />
					Team Posts
				</a>
				<form action="/search">
					<input
						name="q"
						aria-label="Search posts"
						placeholder="Search posts…"
					/>
				</form>
				{control("palette", "Appearance", "appearance")}
				<a class="primary" href="/new">
					＋ New post
				</a>
				<a href="/personal" aria-label="Personal settings">
					<Portrait person={s.viewer} />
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
								Members
							</a>
							<a class="line" href="/settings/slack">
								Slack notifications <span class="push">Configure ›</span>
							</a>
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
