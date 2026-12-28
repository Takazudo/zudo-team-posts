import { disclosedName } from "./aiidentity.js";
import type {
	PublicationEvent,
	PublicationPolicy,
	PublicationTransport,
} from "./domain.js";
import type { Bindings } from "./auth.js";
import { type Block, parseArticle, identifier } from "./content.js";

export const channels = new Map([
	["fixture-news", "#team-posts (simulation)"],
	["fixture-updates", "#team-updates (simulation)"],
]);
export type Policy = Omit<PublicationPolicy, "enabled"> & { enabled: number };
type Article = {
	title: string;
	summary: string;
	body: string;
	name: string;
	client: string;
	agent: string | null;
};
type Claim = PublicationEvent & { attempts: number };
type Result = Awaited<ReturnType<PublicationTransport>>;
const stamp = /^\d{1,12}\.\d{6}$/;

function safe(value: string, limit: number) {
	const text = value
		.normalize("NFC")
		.replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\u200d" ? c : " "))
		.trim()
		.replace(/\s+/gu, " ");
	if (
		/[<>{}\[\]`*_~|\\/#&]|[:：]\/|(?:asset|data|mailto|https?):|[\p{L}\p{N}][.．][\p{L}\p{N}]/iu.test(
			text,
		)
	)
		return "";
	let result = "",
		count = 0;
	for (const part of new Intl.Segmenter("ja", {
		granularity: "grapheme",
	}).segment(text)) {
		if (count++ === limit) break;
		if (result.length + part.segment.length > 800) break;
		result += part.segment;
	}
	return result.replaceAll("@", "＠");
}
/** Plain text of each paragraph, in reading order. */
function* paragraphs(blocks: Block[]): Generator<string> {
	for (const block of blocks) {
		if (block.kind === "paragraph") yield block.text;
		else if (block.kind === "list" || block.kind === "tabs")
			for (const item of block.items) yield* paragraphs(item.children);
		else if (block.kind !== "heading" && "children" in block)
			yield* paragraphs(block.children);
	}
}
export function notificationPreview(a: Article, limit: 80 | 180) {
	const person = safe(a.name, 80) || "Team member";
	const by = a.client
		? [safe(a.agent ?? "", 48), "AI", person].filter(Boolean).join(" · ")
		: person;
	let excerpt = safe(a.summary, limit);
	if (!excerpt) {
		try {
			for (const text of paragraphs(parseArticle(a.body).blocks)) {
				excerpt = safe(text, limit);
				if (excerpt) break;
			}
		} catch {
			excerpt = "";
		}
	}
	return [
		safe(a.title, 100) || "New team post",
		by,
		excerpt || "Sign in to read this post.",
	].join("\n");
}
export class FakeNotifications {
	readonly messages: {
		channel: string;
		text: string;
		link: string;
		unfurl_links: false;
		unfurl_media: false;
		mrkdwn: false;
		parse: "none";
	}[] = [];
	constructor(private results: Result[]) {}
	send(message: FakeNotifications["messages"][number]): Result {
		this.messages.push(message);
		return this.results.shift() ?? { outcome: "unknown" };
	}
}

export async function reconcileSimulation(
	env: Bindings,
	post: string,
	attempt: number,
	timestamp: string,
) {
	if (
		new URL(env.BETTER_AUTH_URL).hostname !== "127.0.0.1" ||
		!stamp.test(timestamp)
	)
		return false;
	const db = env.DB;
	return !!(
		await db
			.prepare(
				"UPDATE tp_outbox SET status=?,retry_at=NULL WHERE post=? AND attempts=? AND status='unknown' AND destination IN ('fixture-news','fixture-updates')",
			)
			.bind("simulated:" + timestamp, post, attempt)
			.run()
	).meta.changes;
}
export async function simulateNext(env: Bindings, sink: FakeNotifications) {
	if (new URL(env.BETTER_AUTH_URL).hostname !== "127.0.0.1")
		return "unavailable";
	const db = env.DB;
	// A crashed worker might have sent already. Expiry never implies permission to resend.
	await db
		.prepare(
			"UPDATE tp_outbox SET status='unknown',retry_at=NULL WHERE status='sending' AND retry_at<=unixepoch()",
		)
		.run();
	const claim = await db
		.prepare(`UPDATE tp_outbox SET status='sending',attempts=attempts+1,retry_at=unixepoch()+60
 WHERE post=(SELECT post FROM tp_outbox WHERE status='pending' AND coalesce(retry_at,0)<=unixepoch() ORDER BY revision LIMIT 1)
 RETURNING post,attempts,destination,excerpt,revision,policy_version`)
		.first<Claim>();
	if (!claim) return "idle";
	const { post, destination, attempts, excerpt } = claim;
	async function finish(status: string, delay: number | null = null) {
		const result = await db
			.prepare(`UPDATE tp_outbox SET status=?,retry_at=unixepoch()+?
 WHERE post=? AND status='sending' AND attempts=?`)
			.bind(status, delay, post, attempts)
			.run();
		return result.meta.changes ? status : "unknown";
	}
	if (!channels.has(destination) || !identifier.test(post))
		return finish("suppressed");
	// Deliver the immutable snapshot bound by the first-publication outbox
	// trigger, even if a newer version is now published. For reused checkpoints
	// the publication log proves the original publish; old rows have only v.live.
	const article = await db
		.prepare(`SELECT v.title,v.summary,v.body,u.name,p.client,${disclosedName} agent FROM tp_outbox o
 JOIN tp_notification_policy n ON n.singleton=1 AND n.enabled=1 AND n.version=o.policy_version
 AND n.destination=o.destination AND n.excerpt=o.excerpt
 JOIN tp_posts p ON p.id=o.post AND p.published IS NOT NULL AND p.first_seq IS NOT NULL
 JOIN tp_versions v ON v.seq=o.revision AND v.post=p.id AND v.version<=p.published
 AND (v.version=p.published OR v.live=1 OR EXISTS(
  SELECT 1 FROM tp_publications e WHERE e.post=p.id AND e.action='publish' AND e.version=v.version
 ))
 JOIN tp_members m ON m.id=p.owner AND m.role IN ('admin','member')
 JOIN user u ON u.id=m.id
 WHERE o.post=? AND o.attempts=? AND o.status='sending' AND o.retry_at>unixepoch()
 AND o.revision=? AND o.policy_version=? AND o.destination=? AND o.excerpt=? AND n.authors IN ('all',CASE WHEN p.client='' THEN 'human' ELSE 'agent' END)`)
		.bind(
			post,
			attempts,
			claim.revision,
			claim.policy_version,
			destination,
			excerpt,
		)
		.first<Article>();
	if (!article) return finish("suppressed");
	const link = new URL(
		"/?view=post&id=" + encodeURIComponent(post),
		env.BETTER_AUTH_URL,
	).href;
	try {
		const result = sink.send({
			channel: destination,
			text: notificationPreview(article, excerpt),
			link,
			unfurl_links: false,
			unfurl_media: false,
			mrkdwn: false,
			parse: "none",
		});
		if (result.outcome === "accepted" && stamp.test(result.timestamp))
			return finish("simulated:" + result.timestamp);
		if (result.outcome === "rejected") return finish("rejected");
		if (
			result.outcome === "retry" &&
			Number.isSafeInteger(result.afterSeconds) &&
			result.afterSeconds > 0
		) {
			if (attempts >= 3 || result.afterSeconds > 3600)
				return finish("exhausted");
			return finish("pending", result.afterSeconds);
		}
	} catch {
		return finish("unknown");
	}
	return finish("unknown");
}
