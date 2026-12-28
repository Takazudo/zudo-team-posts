import { disclosedName, namesEnabled } from "./aiidentity.js";
import { typographyLink } from "./assets.js";
import { type Head, page } from "./account.js";
import { type Bindings, type Identity, sameOrigin } from "./auth.js";
import { ThemeButton, ThemeDialog } from "./theme.js";
import { Elements } from "./blocks.js";
import {
	FeedControls,
	FeedFilters,
	feedQuery,
	Hero,
	narrowed,
	OutlineDisclosure,
	OutlineRail,
	transitions,
} from "./feedview.js";
import { SiteFooter } from "./footer.js";
import { Icon } from "./icons.js";
import { pictureResponse } from "./media.js";
import {
	credited,
	currentPublication,
	decide,
	publicReading,
	publishedAt,
	released,
} from "./publication.js";
import { failed } from "./report.js";
import { integrity, script } from "./resources.js";
import {
	searchPageSize,
	searchTerm,
	searchWords,
	type Topics,
} from "./query.js";
import { SearchField, SearchPanel, searchResults } from "./search.js";
import { BackLink, type PendingFrame, problemPage } from "./shell.js";
import { memberPage } from "./signinview.js";
import { Byline, PostList, StudioMark } from "./studio.js";
import { readerTimes } from "./time.js";
import { articleView } from "./view.js";
import { navigationHash, searchHash } from "./writerbundle.js";

type Content = Parameters<typeof page>[0];
const settings = "/?view=public";
const article = (id: string) => "/public/articles/" + id;

export async function publicSettings(
	request: Request,
	env: Bindings,
	me: Identity,
	shell: PendingFrame,
) {
	if (me.role !== "admin") return new Response(null, { status: 403 });
	const error = (status: number) =>
		problemPage(
			shell,
			status,
			"Public reading unchanged",
			"Review the latest settings before trying again.",
			{ href: settings, label: "Reload public reading" },
		);
	if (request.method === "POST") {
		const status = await decide(request, env, me);
		return status === 303
			? new Response(null, { status, headers: { Location: settings } })
			: error(status);
	}
	const site = await env.DB.prepare(
		`SELECT enabled,generation,(SELECT count(*) FROM ${currentPublication}) posts,
 generation>0 AND NOT EXISTS(SELECT 1 FROM tp_public_log l WHERE l.generation=tp_public_site.generation) paused
 FROM tp_public_site`,
	).first<{
		enabled: number;
		generation: number;
		posts: number;
		paused: number;
	}>();
	if (!site) return error(503);
	const count = site.posts + (site.posts === 1 ? " post" : " posts");
	const title = "Public reading";
	return shell(
		<div class="notifications public-settings">
			<BackLink href="/?view=team" label="Team settings" />
			<h1>{title}</h1>
			<section class="box">
				<h2>{site.enabled ? "Public" : "Members only"}</h2>
				<p>
					{site.enabled
						? "Anyone can read every published post, with its author, topic and images. Drafts, comments, stars and members stay private."
						: "Before signing in, visitors see only a sign-in page."}
				</p>
				{!site.enabled && !!site.paused && (
					<p>
						An update turned public reading off, because some published posts
						had not been made public. Turning it on now opens all of them.
					</p>
				)}
				{!!site.enabled && <a href="/public">View public site</a>}
				<form method="post" action={settings}>
					<input
						type="hidden"
						name="generation"
						value={String(site.generation)}
					/>
					{!site.enabled && (
						<label>
							<input type="checkbox" name="ack" value="yes" required /> Anyone
							can read every published post ({count} now) and every post
							published later. Readers can save copies.
						</label>
					)}
					<div class="line">
						<button
							type="submit"
							class={site.enabled ? "outlined" : "primary"}
							name="action"
							value={site.enabled ? "disable" : "enable"}
						>
							{site.enabled
								? "Turn off public reading"
								: "Turn on public reading"}
						</button>
						{!site.enabled && <a href="/?view=team">Cancel</a>}
					</div>
				</form>
			</section>
		</div>,
		{ title },
	);
}
const headers = {
	"Cache-Control": "private, no-store",
	"Referrer-Policy": "no-referrer",
	"X-Content-Type-Options": "nosniff",
	"Content-Security-Policy":
		"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
type PublicPost = {
	id: string;
	title: string;
	summary: string;
	topic: string;
	recorded: number;
	name: string;
	agent: string | null;
	showAI: number;
	isAgent: number;
	first_seq: number;
};
const columns = `p.id,v.title,v.summary,v.topic,${publishedAt} recorded,u.name,${disclosedName} agent,${namesEnabled} showAI,p.client!='' isAgent,p.first_seq`;
const publicPosts = released + " JOIN user u ON u.id=p.owner";
const pageSize = 10;
// Member ids stay private, so guests get the names without profile links.
const credit = (p: PublicPost) => (
	<Byline
		showAI={!!p.showAI}
		profile="none"
		member={{ id: "", name: p.name }}
		agent={p.isAgent ? { id: "", name: p.agent ?? "" } : undefined}
	/>
);
async function publicFeed(
	db: Bindings["DB"],
	params: URLSearchParams,
	size = pageSize,
) {
	const q = params.get("q") ?? "",
		topic = params.get("topic") ?? "",
		kind = params.get("kind"),
		cursor = params.get("cursor"),
		oldest = params.get("sort") === "oldest";
	if (
		q.length > 200 ||
		(cursor !== null && !/^[a-zA-Z0-9_-]{1,80}$/.test(cursor))
	)
		return null;
	const where = ["1=1"],
		values: (string | number)[] = [];
	const add = (term: string, ...bound: (string | number)[]) => {
		where.push(term);
		values.push(...bound);
	};
	if (kind === "agent") add("p.client!=''");
	if (kind === "human") add("p.client=''");
	for (const forms of searchWords(q)) add(searchTerm(forms), ...forms);
	// The panel offers the other topics too, so they are counted before that filter.
	const topics =
		size === pageSize
			? []
			: (
					await db
						.prepare(
							"SELECT v.topic,count(*) n FROM " +
								publicPosts +
								" WHERE " +
								where.join(" AND ") +
								" GROUP BY v.topic ORDER BY n DESC,v.topic",
						)
						.bind(...values)
						.all<Topics[number]>()
				).results;
	if (topic) add("v.topic=?", topic);
	if (cursor) {
		// Older links name a post, which can be deleted since.
		const place = /^\d{1,15}$/.test(cursor);
		add(
			"p.first_seq" +
				(oldest ? ">" : "<") +
				(place ? "?" : "(SELECT first_seq FROM tp_posts WHERE id=?)"),
			place ? Number(cursor) : cursor,
		);
	}
	const rows = (
		await db
			.prepare(
				"SELECT " +
					columns +
					(size === pageSize ? "" : ",v.body") +
					" FROM " +
					publicPosts +
					" WHERE " +
					where.join(" AND ") +
					" ORDER BY p.first_seq " +
					(oldest ? "ASC" : "DESC") +
					" LIMIT " +
					(size + 1),
			)
			.bind(...values)
			.all<PublicPost & { body: string }>()
	).results;
	return {
		topics,
		items: rows.slice(0, size),
		next: rows.length > size ? String(rows[size - 1].first_seq) : null,
	};
}
/**
 * The members' shell without account, writing, reaction or settings links.
 * `url` is the address of the page. Signing in leads back to it.
 */
function guestShell(
	content: Content,
	{
		screen,
		url,
		outline = false,
		q = "",
		...head
	}: Head & {
		screen: string;
		url: URL;
		outline?: boolean;
		q?: string;
	},
) {
	const signIn = "/account?back=" + encodeURIComponent(memberPage(url));
	return page(
		<div
			class="tp"
			data-reader="guest"
			data-screen={screen}
			data-layout="blog"
			data-outline={String(outline)}
		>
			<a class="skip" href="#content">
				Skip to content
			</a>
			<header data-zfb-transition-persist="tp-header:guest">
				<button
					type="button"
					hidden
					data-menu=""
					aria-label="Open navigation"
					aria-haspopup="dialog"
				>
					<Icon name="menu" />
				</button>
				<a href="/public">
					<StudioMark />
					zudo-team-posts
				</a>
				<SearchField action="/public" query={q} />
				<ThemeButton />
				<a class="sign-in" href={signIn}>
					<Icon name="user-round" />
					Sign in
				</a>
			</header>
			<SearchPanel source="/public" stars={false} />
			<ThemeDialog member={false} />
			<dialog aria-label="Navigation" data-drawer="">
				<form method="dialog">
					<button type="submit">Close navigation</button>
				</form>
			</dialog>
			<div
				class="rail"
				id="reader:rail"
				data-zfb-transition-persist="tp-rail:guest"
			>
				<nav aria-label="Team">
					<div class="line">
						<StudioMark />
						<span>
							zudo-team-posts
							<small>
								<Icon name="eye" /> Public team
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
					<a href="/public" aria-current="page">
						<Icon name="house" />
						Team feed
					</a>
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
			<SiteFooter signIn={signIn} />
		</div>,
		head,
	)
		.replace("</head>", () => typographyLink + transitions + "</head>")
		.replace(
			"</body>",
			() =>
				'<script id="reader:script" data-zfb-rerun>' +
				script +
				"</script></body>",
		);
}
/** Where guests read what a member's link shows, or null if they have to sign in for it. */
export async function guestPage(
	env: Bindings,
	{ pathname, searchParams }: URL,
) {
	const view = pathname === "/" && searchParams.get("view");
	if (view === "post") {
		// The comments, the collections and other versions are for members only.
		if (["comments", "save", "revision"].some((key) => searchParams.has(key)))
			return null;
		const id = searchParams.get("id") ?? "";
		const open = await env.DB.prepare(`SELECT 1 FROM ${released} WHERE p.id=?`)
			.bind(id)
			.first();
		return open ? article(id) : null;
	}
	if (view !== "feed" || !(await publicReading(env))) return null;
	const query = new URLSearchParams(searchParams);
	// The two feeds don't have the same cursors.
	for (const key of ["view", "cursor", "panel"]) query.delete(key);
	return "/public" + (query.size ? "?" + query : "");
}
export async function guest(request: Request, env: Bindings) {
	const head = request.method === "HEAD";
	const fail = (status = 404) => new Response(null, { status, headers });
	if (!head && request.method !== "GET") return fail(405);
	if (!sameOrigin(new Request(request.url), env)) return fail(403);
	const render = async (...view: Parameters<typeof guestShell>) =>
		new Response(head ? null : guestShell(...view), {
			headers: {
				...headers,
				"Content-Security-Policy":
					"default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; script-src '" +
					(await integrity()) +
					"' '" +
					navigationHash +
					"' '" +
					searchHash +
					"'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
				"Content-Type": "text/html; charset=utf-8",
			},
		});
	try {
		const url = new URL(request.url),
			{ pathname: path, searchParams: params } = url,
			{ DB: db, BETTER_AUTH_URL: origin } = env,
			times = readerTimes(request);
		if (path === "/public") {
			if (!(await publicReading(env))) return fail();
			const panel = params.has("panel");
			const feed = await publicFeed(
				db,
				params,
				panel ? searchPageSize : pageSize,
			);
			if (!feed) return fail(400);
			const q = params.get("q") ?? "";
			if (panel) {
				const found = searchResults({
					...feed,
					query: q,
					topic: params.get("topic") ?? "",
					href: article,
					credit,
					times,
				});
				return new Response(head ? null : found.body, {
					headers: { ...headers, ...Object.fromEntries(found.headers) },
				});
			}
			const title = narrowed(params);
			const team = await db
				.prepare(
					`SELECT (SELECT count(*) FROM tp_members m WHERE EXISTS(SELECT 1 FROM tp_posts p WHERE p.owner=m.id AND p.published IS NOT NULL)) people,
 CASE WHEN ${namesEnabled} THEN (SELECT count(*) FROM tp_companions c WHERE ${credited}) END agents FROM tp_public_site WHERE enabled=1`,
				)
				.first<{ people: number; agents: number | null }>();
			const people = team?.people ?? 0;
			const link = (key: string, value: string) => {
				const query = new URLSearchParams(params);
				query.delete("cursor");
				query.delete("layout");
				query.set(key, value);
				return "/public?" + query;
			};
			return render(
				<>
					{!title && (
						<Hero
							people={Array.from({ length: Math.min(people, 5) }, () => ({
								id: "",
								name: "",
							}))}
							total={people}
							agents={team?.agents ?? null}
						/>
					)}
					<FeedControls
						action="/public"
						params={params}
						title="Team feed"
						main={!!title}
						stars={false}
					/>
					<FeedFilters action="/public" params={params} />
					<div data-outlet="feed" data-query={feedQuery}>
						{!!title && !!feed.items.length && (
							<h2 class="visually-hidden">Posts</h2>
						)}
						<PostList>
							{feed.items.map((p) => (
								<article>
									<div class="line">
										{credit(p)}
										{times.timestamp(p.recorded)}
									</div>
									<h3>
										<a href={article(p.id)}>{p.title}</a>
									</h3>
									{p.summary.trim() && <p>{p.summary}</p>}
									{p.topic.trim() && (
										<div class="line metrics">
											<a class="topic" href={link("topic", p.topic)}>
												{p.topic}
											</a>
										</div>
									)}
								</article>
							))}
						</PostList>
						{!feed.items.length && (
							<p>{people ? "No posts found." : "No posts yet."}</p>
						)}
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
				</>,
				{
					screen: "feed",
					url,
					q,
					title,
					origin,
				},
			);
		}
		const match = path.match(/^\/public\/articles\/([a-zA-Z0-9_-]{1,80})$/);
		if (match) {
			const id = match[1];
			const post = await db
				.prepare(
					"SELECT " + columns + ",v.body FROM " + publicPosts + " WHERE p.id=?",
				)
				.bind(id)
				.first<PublicPost & { body: string }>();
			if (!post) return fail();
			const { content, outline } = articleView(post.body, {
				image: (asset) => "/public/images/" + id + "/" + asset,
			});
			return render(
				<>
					<div class="reading">
						<div class="line article-tools">
							<a href="/public" data-back="">
								<Icon name="chevron-left" />
								Back
							</a>
						</div>
						<p class="line audience">
							{post.topic.trim() && <span class="topic">{post.topic}</span>}{" "}
							Public
						</p>
						<h1>{post.title}</h1>
						<div class="line article-byline">
							{credit(post)} {times.timestamp(post.recorded)}
						</div>
						<OutlineDisclosure outline={outline} />
						{post.summary.trim() && <p class="intro">{post.summary}</p>}
					</div>
					<div class="article-body">
						<Elements of={content} />
					</div>
					<OutlineRail outline={outline} />
				</>,
				{
					screen: "article",
					url,
					outline: outline.length > 0,
					title: post.title,
					origin,
					article: { path, summary: post.summary },
				},
			);
		}
		const image = path.match(
			/^\/public\/images\/([a-zA-Z0-9_-]{1,80})\/([a-zA-Z0-9_-]{1,80})$/,
		);
		if (!image) return fail();
		const allowed = await db
			.prepare(
				"SELECT a.id,a.mime FROM " +
					released +
					" JOIN tp_references ref ON ref.revision=v.seq JOIN tp_assets a ON a.id=ref.asset WHERE p.id=? AND a.id=? AND a.purpose='article'",
			)
			.bind(image[1], image[2])
			.first<{ id: string; mime: string }>();
		const picture = allowed && (await pictureResponse(request, env, allowed));
		if (!picture) return fail();
		if (head) await picture.body?.cancel();
		const response = new Response(head ? null : picture.body, picture);
		for (const [name, value] of Object.entries(headers))
			if (!response.headers.has(name)) response.headers.set(name, value);
		return response;
	} catch (error) {
		return failed(request, error, fail(503));
	}
}
