import type { Bindings, Identity } from "./auth.js";
import { formFields } from "./body.js";
import {
	CommentItem,
	commentFailure,
	discussion,
	postComment,
} from "./comments.js";
import { ArticleError, identifier } from "./content.js";
import { Icon } from "./icons.js";
import { commentPart, memberLifecycle, type Notice } from "./lifecycle.js";
import { report } from "./report.js";
import { Portrait } from "./studio.js";
import { readerTimes, type Times } from "./time.js";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { script } from "./assets.js";
import { commentCode, inboxCode, inboxHash, paths } from "./writerbundle.js";

const inboxPath = "/?view=notifications";
const glyph = (d: string) => (
	<svg
		width="18"
		height="18"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="1.65"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d={d} />
	</svg>
);
const bellPath =
	"M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21q2 2 4 0";
const readPath = "M2 12l5 5 11-12M11 16l2 2 9-10";

export const badge = (unread: number) => (unread > 99 ? "99+" : String(unread));

/** Header bell. Works as a plain link; the inbox script opens it as a menu. */
export function Bell({ unread }: { unread: number }) {
	return (
		<>
			<a
				id="bell"
				class="push bell"
				href={inboxPath}
				aria-label={"Notifications, " + unread + " unread"}
				aria-haspopup="dialog"
				data-bell=""
			>
				{glyph(bellPath)}
				{unread > 0 && <span class="badge">{badge(unread)}</span>}
			</a>
			<script src={paths.inbox} integrity={inboxHash} defer />
		</>
	);
}

/** Unread count for the header. Any failure shows no badge rather than an error. */
export async function unreadCount(
	env: Bindings,
	request: Request,
	me: Identity,
) {
	try {
		return await memberLifecycle(env, request, me).unread();
	} catch (error) {
		if (!(error instanceof ArticleError)) report(request, error);
		return 0;
	}
}

type Detail = {
	id: number;
	excerpt: string | null;
	version: number | null;
	live: number;
	avatar: string | null;
	/** How many comments followed the one that the notice is about. */
	newer: number | null;
};
const verbs: Record<Notice["kind"], string> = {
	comment: "commented",
	checkpoint: "saved a version",
	publish: "published a post",
	withdraw: "moved a post to draft",
};

/** Context for listed notices, restricted to the member's own visible rows. */
async function details(env: Bindings, member: string, items: Notice[]) {
	const map = new Map<number, Detail>();
	if (!items.length) return map;
	const rows = await env.DB.prepare(
		`SELECT n.id,p.published IS NOT NULL live,
 CASE n.kind
  WHEN 'comment' THEN (SELECT substr(c.body,1,1000) FROM tp_comments c WHERE c.id=n.subject AND p.published IS NOT NULL)
  WHEN 'checkpoint' THEN (SELECT k.name FROM tp_checkpoints k JOIN tp_versions v ON v.seq=k.revision WHERE k.revision=CAST(n.subject AS INTEGER) AND v.post=n.post)
 END excerpt,
 CASE WHEN n.kind='checkpoint' THEN (SELECT v.version FROM tp_versions v WHERE v.seq=CAST(n.subject AS INTEGER) AND v.post=n.post) END version,
 (SELECT m.avatar FROM tp_members m WHERE m.id=n.actor AND m.role!='revoked') avatar,
 CASE WHEN n.kind='comment' THEN (SELECT count(*) FROM tp_comments c JOIN tp_comments l ON l.post=c.post AND (l.recorded,l.rowid)>(c.recorded,c.rowid) WHERE c.id=n.subject) END newer
 FROM tp_inbox n JOIN tp_posts p ON p.id=n.post
 WHERE n.member=?1 AND n.id IN (SELECT value FROM json_each(?2))
 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?1 AND role IN ('member','admin'))`,
	)
		.bind(member, JSON.stringify(items.map((n) => n.id)))
		.all<Detail>();
	for (const row of rows.results) map.set(row.id, row);
	return map;
}
/** The words of a piece of Markdown on one line, without its notation. Code stays as written. */
export function plainText(text: string) {
	const code: string[] = [];
	const keep = (_all: string, _marks: string, words: string) =>
		"\ue000" + (code.push(words) - 1) + "\ue000";
	return text
		.replace(/^[ \t]*(```+|~~~+)[^`\n]*\n([\s\S]*?)(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))/gm, keep)
		.replace(/(`+)(.+?)\1/g, keep)
		.replace(/^(?:[ \t]*(?:```|~~~|:::).*|[ \t:|-]+)$/gm, "")
		.replace(/<\/?[A-Z][^>]*>/g, " ")
		.replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+\.[ \t]+)/gm, "")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/`+/g, "")
		.replace(/[\s|]+/g, " ")
		.replace(/(\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
		.replace(/\*(?=\S)(.+?)(?<=\S)\*/g, "$1")
		.replace(/\ue000(\d+)\ue000/g, (_all, index) => code[index] ?? "")
		.replace(/\s+/g, " ")
		.trim();
}
const brief = (text: string, size = 98) =>
	text.length > size
		? // A cut can fall inside a surrogate pair.
			text.slice(0, size - 1).replace(/[\ud800-\udbff]$/, "").trimEnd() + "…"
		: text;

/** Where a notification leads, if the member may still follow it. */
function target(n: Notice, detail: Detail | undefined) {
	const post = encodeURIComponent(n.post);
	if (!detail) return null;
	switch (n.kind) {
		case "comment":
			return detail.live
				? discussion(
						n.post,
						Math.floor((detail.newer ?? 0) / commentPart) + 1,
					) +
						"#comment-" +
						encodeURIComponent(n.subject)
				: "/?view=write&id=" + post;
		case "checkpoint":
			return detail.version
				? "/?view=history&id=" + post + "&at=v" + detail.version
				: "/?view=write&id=" + post;
		case "publish":
			return detail.live ? "/?view=post&id=" + post : "/?view=write&id=" + post;
		default:
			return "/?view=write&id=" + post;
	}
}

function InboxPanel({
	items,
	unread,
	only,
	next,
	extra,
	times,
	alone,
	failed,
}: {
	items: Notice[];
	unread: number;
	only: boolean;
	next: string | null;
	extra: Map<number, Detail>;
	times: Times;
	/** Whether it is the page itself, not the menu under the bell. */
	alone: boolean;
	failed?: boolean;
}) {
	const Heading = alone ? "h1" : "h2";
	const filter = (unreadOnly: boolean) =>
		inboxPath + (unreadOnly ? "&filter=unread" : "");
	return (
		<section
			class="inbox"
			aria-labelledby="inbox-title"
			data-unread={String(unread)}
		>
			<div class="pophead between">
				<Heading id="inbox-title">Notifications</Heading>
			</div>
			<div class="subhead between">
				<div class="switch">
					<a href={filter(false)} aria-current={only ? undefined : "page"}>
						All
					</a>
					<a href={filter(true)} aria-current={only ? "page" : undefined}>
						Unread {unread}
					</a>
				</div>
				<form method="post" action={inboxPath}>
					<input type="hidden" name="filter" value={only ? "unread" : ""} />
					<button
						type="submit"
						class="quiet"
						name="action"
						value="read-all"
						disabled={!unread}
					>
						{glyph(readPath)}
						<span>Mark all as read</span>
					</button>
				</form>
			</div>
			{failed && (
				<p class="inbox-note" role="alert">
					That notification is no longer available.
				</p>
			)}
			<div class="msgs" data-outlet="inbox" data-query="filter cursor">
				{items.map((n) => {
					const detail = extra.get(n.id);
					const link = target(n, detail);
					const excerpt =
						n.kind === "withdraw" || (n.kind !== "checkpoint" && !detail?.live)
							? "Post is now a draft"
							: n.kind === "comment"
								? brief(plainText(detail?.excerpt ?? ""))
								: brief(detail?.excerpt ?? "");
					return (
						<div class={"noti" + (n.seen ? "" : " unread")} data-notice={n.id}>
							<Portrait
								fallback="user-round"
								person={{
									id: n.actor,
									name: n.name,
									image: detail?.avatar
										? "/account?image=" + encodeURIComponent(n.actor)
										: undefined,
								}}
							/>
							<a
								href={link ? inboxPath + "&open=" + n.id : inboxPath}
								class="noti-link"
							>
								<span class="notiactor">
									<b>
										<bdi>{n.name}</bdi>
									</b>{" "}
									{verbs[n.kind]}
								</span>
								<strong>
									<bdi>{n.title || "Untitled post"}</bdi>
								</strong>
								{excerpt && <span class="excerpt">{excerpt}</span>}
								{times.ago(n.recorded)}
							</a>
							{!n.seen && (
								<form method="post" action={inboxPath}>
									<input type="hidden" name="id" value={String(n.id)} />
									<input
										type="hidden"
										name="filter"
										value={only ? "unread" : ""}
									/>
									<button
										type="submit"
										name="action"
										value="read"
										class="unread-mark"
										aria-label={
											"Mark as read · " + (n.title || "Untitled post")
										}
										title="Mark as read"
									>
										<i />
									</button>
								</form>
							)}
						</div>
					);
				})}
				{!items.length && (
					<div class="nothing">
						<Icon name="accepted" />
						{only ? "You’re all caught up." : "No notifications yet."}
					</div>
				)}
			</div>
			{next && (
				<a
					class="inbox-more"
					href={filter(only) + "&cursor=" + encodeURIComponent(next)}
				>
					Older notifications
				</a>
			)}
		</section>
	);
}

const json = (value: unknown, status = 200) => Response.json(value, { status });
export const wantsJson = (request: Request) =>
	request.headers.get("accept")?.includes("application/json") ?? false;

/**
 * The notifications view, its menu fragment, read-state forms, followed links
 * and the comment and inbox scripts.
 */
export async function inboxRequest(
	request: Request,
	env: Bindings,
	me: Identity,
	shell: (
		inside: Parameters<typeof renderToString>[0],
		options: { title: string },
	) => Response | Promise<Response>,
) {
	const url = new URL(request.url),
		params = url.searchParams;
	const lifecycle = memberLifecycle(env, request, me);
	const asset = params.get("asset");
	if (request.method === "GET" && asset)
		return asset === "inbox"
			? script(request, paths.inbox, inboxCode)
			: asset === "comment"
				? script(request, paths.comment, commentCode)
				: new Response(null, { status: 404 });
	const only = params.get("filter") === "unread";
	if (request.method === "POST") {
		const form = await formFields(request, 1024);
		if (!form) return new Response(null, { status: 413 });
		const action = form.get("action");
		if (action === "read-all") await lifecycle.markRead("all");
		else if (action === "read") {
			const id = Number(form.get("id"));
			if (!Number.isSafeInteger(id) || id < 1)
				return new Response(null, { status: 400 });
			await lifecycle.markRead([id]);
		} else return new Response(null, { status: 400 });
		if (wantsJson(request)) return json({ unread: await lifecycle.unread() });
		return new Response(null, {
			status: 303,
			headers: {
				Location:
					inboxPath + (form.get("filter") === "unread" ? "&filter=unread" : ""),
			},
		});
	}
	if (params.has("count")) return json({ unread: await lifecycle.unread() });
	const open = params.get("open");
	if (open !== null) {
		const id = Number(open);
		let location = inboxPath + "&missing=1";
		if (Number.isSafeInteger(id) && id > 0) {
			// Following re-checks access: the notice must still be listed for this member.
			const row = await env.DB.prepare(
				`SELECT n.id,n.kind,n.post,'' title,n.actor,'' name,n.subject,n.recorded,n.seen
 FROM tp_inbox n JOIN tp_posts p ON p.id=n.post
 WHERE n.id=?2 AND n.member=?1 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?1 AND role IN ('member','admin'))
 AND (p.owner=?1 OR EXISTS(SELECT 1 FROM tp_editors e WHERE e.post=p.id AND e.member=?1)
  OR (n.kind='comment' AND p.published IS NOT NULL))`,
			)
				.bind(me.id, id)
				.first<Notice>();
			const link =
				row && target(row, (await details(env, me.id, [row])).get(id));
			if (row && link) {
				// Following is a GET link, so this marks only the member's own row read.
				await env.DB.prepare(
					"UPDATE tp_inbox SET seen=unixepoch() WHERE id=? AND member=? AND seen IS NULL",
				)
					.bind(id, me.id)
					.run();
				location = link;
			}
		}
		return new Response(null, { status: 303, headers: { Location: location } });
	}
	const cursor = params.get("cursor") ?? "";
	const list = await lifecycle.notices(only, cursor);
	const panel = (
		<InboxPanel
			items={list.items}
			unread={list.unread}
			only={only}
			next={list.next}
			extra={await details(env, me.id, list.items)}
			times={readerTimes(request)}
			alone={!params.has("panel")}
			failed={params.has("missing")}
		/>
	);
	if (params.has("panel"))
		return new Response(renderToString(panel), {
			headers: { "Content-Type": "text/html; charset=utf-8" },
		});
	return shell(<div class="inbox-page">{panel}</div>, {
		title: "Notifications",
	});
}

/** Handles the comment form: JSON for the composer, a redirect without JavaScript. */
export async function commentRequest(
	request: Request,
	env: Bindings,
	me: string,
	form: FormData,
): Promise<
	Response | { draft: string; author?: string; problem: string; status: number }
> {
	const post = String(form.get("id") ?? ""),
		body = String(form.get("body") ?? ""),
		key = String(form.get("key") ?? "");
	const asJson = wantsJson(request);
	// A comment must never go out under the name of whoever signed in since.
	const author = String(form.get("as") || me);
	if (author !== me) {
		const message = "Someone else is signed in now. Your comment is kept here.";
		return asJson
			? json({ error: "other", message }, 403)
			: { draft: body, author, problem: message, status: 403 };
	}
	try {
		if (!identifier.test(post)) throw new ArticleError("unavailable");
		const result = await postComment(env, request, me, post, body, key);
		if (asJson)
			return json({
				id: result.id,
				count: result.count,
				html: renderToString(
					<CommentItem c={result.comment} times={readerTimes(request)} />,
				),
			});
		return new Response(null, {
			status: 303,
			headers: {
				Location:
					discussion(post) + "#comment-" + encodeURIComponent(result.id),
			},
		});
	} catch (error) {
		const failure = commentFailure(error);
		if (asJson) return json(failure, failure.status);
		if (failure.status === 404) throw new ArticleError("unavailable");
		return { draft: body, problem: failure.message, status: failure.status };
	}
}
