import { page } from "./account.js";
import { type Bindings, type Identity, sameOrigin } from "./auth.js";
import { block } from "./blocks.js";
import { parseArticle } from "./content.js";
import { currentPublication, decide, released } from "./publication.js";
import { StudioMark } from "./studio.js";

type Content = Parameters<typeof page>[0];
type Post = { title: string; summary: string; body: string };
const settings = "/?view=public";
const article = (slug: string) => "/public/articles/" + slug;
function story(post: Post, slug?: string) {
	return (
		<article class="reading">
			<h1>{post.title}</h1>
			<p class="intro">{post.summary}</p>
			{parseArticle(post.body).blocks.map((b) =>
				block(
					b,
					slug ? (id) => "/public/images/" + slug + "/" + id : undefined,
				),
			)}
		</article>
	);
}

export async function publicSettings(
	request: Request,
	env: Bindings,
	me: Identity,
	shell: (children: Content) => Response,
) {
	if (me.role !== "admin") return new Response(null, { status: 403 });
	const error = (status: number) =>
		new Response(
			page(
				<div class="tp account">
					<main>
						<h1>Public reading unchanged</h1>
						<p role="alert" tabindex={-1} autofocus>
							Review the latest settings and article version before trying
							again.
						</p>
						<a href={settings}>Reload public reading</a>
					</main>
				</div>,
			),
			{ status, headers: { "Content-Type": "text/html; charset=utf-8" } },
		);
	if (request.method === "POST") {
		const status = await decide(request, env, me);
		return status === 303
			? new Response(null, { status, headers: { Location: settings } })
			: error(status);
	}
	const db = env.DB;
	const site = await db
		.prepare("SELECT enabled,generation FROM tp_public_site")
		.first<{ enabled: number; generation: number }>();
	if (!site) return error(503);
	const decision = (
		action: string,
		label: string,
		revision?: number,
		notice?: string,
	) => (
		<form method="post" action={settings}>
			<input type="hidden" name="generation" value={String(site.generation)} />
			{revision && (
				<input type="hidden" name="revision" value={String(revision)} />
			)}
			{notice && (
				<label>
					<input type="checkbox" name="ack" value="yes" required /> {notice}
				</label>
			)}
			<div class="line">
				<button type="submit" class="primary" name="action" value={action}>
					{label}
				</button>
				{notice && <a href={revision ? settings : "/?view=team"}>Cancel</a>}
			</div>
		</form>
	);
	const review = new URL(request.url).searchParams.get("review");
	if (review !== null) {
		if (!site.enabled || !/^\d{1,15}$/.test(review)) return error(409);
		const post = await db
			.prepare(
				"SELECT v.title,v.summary,v.body,v.seq,v.version FROM " +
					currentPublication +
					" WHERE v.seq=? AND NOT EXISTS(SELECT 1 FROM tp_public_releases WHERE revision=v.seq)",
			)
			.bind(Number(review))
			.first<Post & { version: number; seq: number }>();
		if (!post) return error(409);
		return shell(
			<div class="notifications public-settings">
				<a href={settings}>Public reading</a>
				<h1>Review version {post.version}</h1>
				<p>
					Check the title, summary, text, links and images for personal or
					confidential information. Readers can save copies.
				</p>
				{story(post)}
				{decision(
					"approve",
					"Make public",
					post.seq,
					"Anyone can read this version and access its attached images.",
				)}
			</div>,
		);
	}
	const posts = site.enabled
		? (
				await db
					.prepare(
						"SELECT v.seq,v.version,v.title,r.slug FROM " +
							currentPublication +
							" LEFT JOIN tp_public_releases r ON r.revision=v.seq ORDER BY v.seq DESC",
					)
					.all<{
						seq: number;
						version: number;
						title: string;
						slug: string | null;
					}>()
			).results
		: [];
	return shell(
		<div class="notifications public-settings">
			<a href="/?view=team">Team settings</a>
			<h1>Public reading</h1>
			<section class="box">
				<h2>{site.enabled ? "Public reading is on" : "Members only"}</h2>
				<p>
					Publishing to the team keeps articles private. Only versions you
					approve here appear on the public site. Updates need a new review.
				</p>
				{site.enabled ? (
					<>
						<a href="/public">View public site</a>
						<p>Turning off public reading removes all approvals immediately.</p>
						{decision("disable", "Turn off public reading")}
					</>
				) : (
					decision(
						"enable",
						"Enable public reading",
						undefined,
						"Enable the public list without sharing any articles.",
					)
				)}
			</section>
			{!!site.enabled && (
				<>
					<h2>Published articles</h2>
					{!posts.length && <p>No team articles have been published yet.</p>}
					{posts.map((p) => (
						<section class="box">
							<h2>{p.title}</h2>
							<em>
								Version {p.version} · {p.slug ? "Public" : "Members only"}
							</em>
							{p.slug ? (
								<>
									<a href={article(p.slug)}>View public article</a>
									{decision("revoke", "Revoke access", p.seq)}
								</>
							) : (
								<a href={settings + "&review=" + p.seq}>
									Review version {p.version}
								</a>
							)}
						</section>
					))}
				</>
			)}
		</div>,
	);
}
const headers = {
	"Cache-Control": "private, no-store",
	"Referrer-Policy": "no-referrer",
	"X-Content-Type-Options": "nosniff",
	"Content-Security-Policy":
		"default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
export async function guest(request: Request, env: Bindings) {
	const head = request.method === "HEAD";
	const fail = (status = 404) => new Response(null, { status, headers });
	if (!head && request.method !== "GET") return fail(405);
	if (!sameOrigin(new Request(request.url), env)) return fail(403);
	const render = (content: Content) =>
		new Response(
			head
				? null
				: page(
						<div class="tp account">
							<header>
								<a class="line" href="/public">
									<StudioMark />
									Team Posts
								</a>
							</header>
							<main>{content}</main>
						</div>,
					),
			{ headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } },
		);
	try {
		const path = new URL(request.url).pathname,
			db = env.DB;
		if (path === "/public") {
			const rows = (
				await db
					.prepare(
						"SELECT s.enabled,list.slug,list.title,list.summary FROM tp_public_site s LEFT JOIN (SELECT r.slug,v.title,v.summary,v.seq FROM " +
							released +
							") list ON s.enabled=1 WHERE s.enabled=1 ORDER BY list.seq DESC",
					)
					.all<{ slug: string | null; title: string; summary: string }>()
			).results;
			if (!rows.length) return fail();
			return render(
				<>
					<h1>Public articles</h1>
					{rows[0].slug ? (
						rows.map((p) => (
							<section class="box">
								<h2>
									<a href={article(p.slug ?? "")}>{p.title}</a>
								</h2>
								<p>{p.summary}</p>
							</section>
						))
					) : (
						<p>No public articles yet.</p>
					)}
				</>,
			);
		}
		const match = path.match(/^\/public\/articles\/([a-f0-9]{32})$/);
		if (match) {
			const post = await db
				.prepare(
					"SELECT v.title,v.summary,v.body FROM " +
						released +
						" WHERE r.slug=?",
				)
				.bind(match[1])
				.first<Post>();
			return post
				? render(
						<>
							<a href="/public">All public articles</a>
							{story(post, match[1])}
						</>,
					)
				: fail();
		}
		const image = path.match(
			/^\/public\/images\/([a-f0-9]{32})\/([a-zA-Z0-9_-]{1,80})$/,
		);
		if (!image) return fail();
		const allowed = await db
			.prepare(
				"SELECT 1 FROM " +
					released +
					" JOIN tp_references ref ON ref.revision=v.seq JOIN tp_assets a ON a.id=ref.asset WHERE r.slug=? AND a.id=? AND a.purpose='article' AND a.mime='image/png'",
			)
			.bind(image[1], image[2])
			.first();
		if (!allowed) return fail();
		const bucket = env.MEDIA as unknown as {
			get(key: string): Promise<{ body: ReadableStream } | null>;
		};
		const object = await bucket.get("articles/" + image[2]);
		if (!object) return fail();
		if (head) await object.body.cancel();
		return new Response(head ? null : object.body, {
			headers: { ...headers, "Content-Type": "image/png" },
		});
	} catch {
		return fail(503);
	}
}
