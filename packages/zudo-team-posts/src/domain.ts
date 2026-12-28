import { disclosedName,namesEnabled } from "./aiidentity.js";
import {
	type Bindings,
	type Identity,
	sameOrigin,
	viewer,
} from "./auth.js";
import { ArticleError, check, identifier, parseArticle, unusableImage } from "./content.js";
import { publishedAt } from "./publication.js";
import { type SavingOptions, settle, submit } from "./saving.js";
import { fillTexts } from "./texts.js";
import {
	searchPageSize,
	searchTerm,
	searchWords,
	type Topics,
} from "./query.js";
import { readableName } from "./studio.js";
export { ArticleError, parseArticle };
export type { Block } from "./content.js";

export interface PublicationPolicy {
	destination: string;
	version: number;
	enabled: boolean;
	authors: "human" | "agent" | "all";
	excerpt: 80 | 180;
}
export interface PublicationEvent {
	post: string;
	revision: number;
	destination: string;
	policy_version: number;
	excerpt: 80 | 180;
}
export type PublicationTransport = (
	event: Readonly<PublicationEvent>,
) => Promise<
	| { outcome: "accepted"; timestamp: string }
	| { outcome: "retry"; afterSeconds: number }
	| { outcome: "rejected" | "unknown" }
>;

export interface Grant {
	member: string;
	client: string;
	scopes: readonly ("read" | "draft" | "publish")[];
	expiresAt: number;
}
export type ResolveGrant = () => Promise<Grant | null>;
export interface Change {
	title: string;
	body: string;
	summary?: string;
	topic?: string;
	agentName?: string;
}
export interface FeedQuery {
	q?: string;
	topic?: string;
	kind?: "human" | "agent";
	owner?: string;
	collection?: string;
	starred?: boolean;
	cursor?: string;
	oldest?: boolean;
	mostStars?: boolean;
}
export interface Article {
	id: string;
	owner: string;
	name: string;
	agent: string | null;
	avatar: string | null;
	/** The author's access was revoked, so there is no profile to link to. */
	revoked: number;
	image: string | null;
	isAgent: number;
	title: string;
	body: string;
	summary: string;
	topic: string;
	version: number;
	/** When readers got this version, or else when it was saved. */
	recorded: number;
	first_seq: number | null;
	stars: number;
	starred: number;
	saved: number;
}
type Principal = {
	member: string;
	client: string;
	/** What an app may do. */
	scopes?: Grant["scopes"];
	/** The same request already checked the membership. */
	verified?: boolean;
};
type Permission = "read" | "draft" | "publish" | "latest" | "personal";
function deny(): never {
	throw new ArticleError("unavailable");
}
const active =
	"SELECT 1 FROM tp_members WHERE id=? AND role IN ('member','admin')";
const projection = `SELECT p.id,p.owner,u.name,CASE WHEN m.role!='revoked' THEN m.avatar END avatar,m.role='revoked' revoked,${disclosedName} agent,CASE WHEN ${namesEnabled} THEN c.image END image,p.client!='' isAgent,
v.title,v.summary,v.topic,v.version,${publishedAt} recorded,p.first_seq,
(SELECT count(*) FROM tp_stars WHERE post=p.id) stars,
EXISTS(SELECT 1 FROM tp_stars WHERE post=p.id AND member=?) starred,
EXISTS(SELECT 1 FROM tp_bookmarks b JOIN tp_collections l ON l.id=b.collection WHERE b.post=p.id AND l.owner=?) saved`;
const tables = ` FROM tp_posts p JOIN user u ON u.id=p.owner JOIN tp_members m ON m.id=p.owner
LEFT JOIN tp_companions c ON c.id=p.companion JOIN tp_versions v ON v.post=p.id `;
const editor =
	"(p.owner=? OR EXISTS(SELECT 1 FROM tp_editors e WHERE e.post=p.id AND e.member=?))";
const readable =
	"EXISTS(SELECT 1 FROM tp_posts WHERE id=? AND published IS NOT NULL)";
const newId = () => crypto.randomUUID();
/** Lists of drafts start with the newest version, and a page ends at its number. */
function draftCursor(cursor: string) {
	check(
		!cursor ||
			(/^[1-9]\d*$/.test(cursor) && Number.isSafeInteger(Number(cursor))),
		"Invalid cursor",
	);
	return cursor ? Number(cursor) : Number.MAX_SAFE_INTEGER;
}
function nameOf(value: unknown) {
	check(typeof value === "string", "agentName must be plain text");
	const name = value.trim().normalize("NFC");
	check([...name].length <= 48, "agentName must contain 1–48 characters");
	check(readableName(name), "agentName must be plain text that shows something");
	return name;
}
function validate(change: Change, canName: boolean) {
	check(
		change &&
			typeof change === "object" &&
			Object.keys(change).every(
				(k) =>
					["title", "summary", "body", "topic"].includes(k) ||
					(canName && k === "agentName"),
			),
		"Unexpected article field",
	);
	// Files from Windows have other line breaks. The editor would turn them all into changes.
	const lines = (text: unknown) =>
		typeof text === "string" ? text.replace(/\r\n?/g, "\n") : text;
	const { body, title, summary = "", topic = "" } = Object.fromEntries(
		Object.entries(change).map(([name, text]) => [name, lines(text)]),
	) as unknown as Change;
	check(
		typeof title === "string" && title.trim() && title.length <= 240,
		"Title is required (240 characters maximum)",
	);
	check(
		typeof summary === "string" &&
			summary.length <= 600 &&
			typeof topic === "string" &&
			topic.length <= 80,
		"Keep the summary to 600 characters and the topic to 80",
	);
	const agent = Object.hasOwn(change, "agentName")
		? nameOf(change.agentName)
		: null;
	const assets = JSON.stringify(parseArticle(body).assets);
	return {
		title: title.trim(),
		body,
		summary: summary.trim(),
		topic: topic.trim(),
		agent,
		assets,
	};
}
async function digest(value: unknown) {
	const bytes = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(JSON.stringify(value)),
	);
	return Array.from(new Uint8Array(bytes), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}
/** `known` is the member this page request already identified, see viewer(). */
export function memberArticles(
	env: Bindings,
	request: Request,
	known?: Identity,
	saving?: SavingOptions,
) {
	return service(
		env,
		async (permission) => {
			if (
				!sameOrigin(request, env) ||
				(!["read", "personal"].includes(permission) &&
					request.method !== "POST")
			)
				deny();
			const me = await viewer(request, env, known);
			if (!me) deny();
			return { member: me.id, client: "", verified: me === known };
		},
		() => {
			if (request.method !== "POST") deny();
		},
		saving,
	);
}
export function agentArticles(env: Bindings, resolve: ResolveGrant, saving?: SavingOptions) {
	const api = service(
		env,
		async (permission) => {
			const grant = await resolve();
			if (!grant?.client || !(grant.expiresAt > Date.now())) deny();
			// `latest` looks at the permission for each article itself.
			const any = permission === "latest" ? ["read", "draft"] : [permission];
			if (!grant.scopes.some((scope) => any.includes(scope))) deny();
			return grant;
		},
		deny,
		saving,
	);
	return {
		feed: api.feed,
		read: api.latest,
		ownDrafts: api.ownDrafts,
		save: api.save,
	};
}
function service(
	env: Bindings,
	resolve: (permission: Permission) => Promise<Principal>,
	write: () => void,
	saving?: SavingOptions,
) {
	const db = env.DB;
	const sql = (query: string, ...params: unknown[]) =>
		db.prepare(query).bind(...params);
	async function actor(permission: Permission) {
		const principal = await resolve(permission);
		if (!principal.verified && !(await sql(active, principal.member).first()))
			deny();
		return principal;
	}
	async function editable(id: string, { member, client }: Principal) {
		const access = client ? "p.owner=? AND p.client=?" : editor;
		if (
			!(await sql(
				"SELECT 1 FROM tp_posts p WHERE id=? AND " + access,
				id,
				member,
				client || member,
			).first())
		)
			deny();
	}
	async function save(
		change: Change,
		options: { id?: string; expected: number; publish: boolean; key: string },
	) {
		const { id, expected, publish, key } = options;
		check(
			typeof publish === "boolean" &&
				typeof key === "string" &&
				identifier.test(key) &&
				Number.isSafeInteger(expected) &&
				(id === undefined
					? expected === 0
					: typeof id === "string" && identifier.test(id) && expected > 0),
			"Invalid request key, publication flag or base revision",
		);
		const principal = await actor(publish ? "publish" : "draft");
		const { member, client } = principal;
		const value = validate(change, !!client && !id);
		const { title, summary, topic, body, agent, assets } = value;
		const fingerprint = await digest([id ?? null, expected, publish, value]);
		if (id) await editable(id, principal);
		if (client && assets !== "[]") {
			const base =
				id &&
				(await sql(
					"SELECT assets FROM tp_versions WHERE post=? AND version=?",
					id,
					expected,
				).first<{ assets: string }>());
			if (id && !base) throw new ArticleError("stale");
			const there: string[] = base ? JSON.parse(base.assets) : [];
			if (!(JSON.parse(assets) as string[]).every((a) => there.includes(a)))
				throw new ArticleError(
					"unavailable",
					"AI clients cannot attach images or files. Keep only the asset: links that the article already has, or link to an https:// page",
				);
		}
		async function replay() {
			const row = await sql(
				"SELECT post,version,digest FROM tp_requests WHERE owner=? AND client=? AND request_key=?",
				member,
				client,
				key,
			).first<{ post: string; version: number; digest: string }>();
			if (!row) return null;
			if (row.digest !== fingerprint) throw new ArticleError("replay");
			return { id: row.post, version: row.version };
		}
		async function attempt() {
			const prior = await replay();
			if (prior) return prior;
			// The same request may have stopped halfway, or somebody else is saving.
			const interrupted = await sql(
				"SELECT post FROM tp_pending WHERE post=?1 OR (member=?2 AND client=?3 AND request_key=?4)",
				id ?? "",
				member,
				client,
				key,
			).all<{ post: string }>();
			for (const { post } of interrupted.results) await settle(env, post, saving);
			if (interrupted.results.length) {
				const done = await replay();
				if (done) return done;
			}
			return submit(
				env,
				{
					post: id ?? newId(),
					...(id ? {} : { create: { agent } }),
					kind: client ? "agent" : "save",
					member,
					client,
					key,
					fingerprint,
					head: expected,
					fields: { title, summary, topic, body },
					assets,
					live: publish,
					name: "",
					notes: "",
					revision: null,
				},
				saving,
			);
		}
		for (let tries = 1; ; tries++)
			try {
				return await attempt();
			} catch (error) {
				if (error instanceof ArticleError) throw error;
				const message = String(error);
				// Another Save was accepted between the look and the write.
				if (/UNIQUE constraint failed: tp_pending/.test(message) && tries < 3) continue;
				const other = await replay();
				if (other) return other;
				if (/stale revision|UNIQUE constraint failed/.test(message))
					throw new ArticleError("stale");
				if (/invalid asset/.test(message)) throw unusableImage();
				if (/unavailable/.test(message)) deny();
				throw error;
			}
	}
	async function read(id: string, revision?: number) {
		const principal = await actor("read");
		const { member, client } = principal;
		if (revision !== undefined) {
			if (client) deny();
			await editable(id, principal);
		}
		return revision === undefined
			? article(id, principal, "p.published")
			: article(id, principal, "? AND " + editor, revision, member, member);
	}
	/** For apps: an article that they created as it was last saved, any other as published. */
	async function latest(id: string) {
		const principal = await actor("latest");
		const { member, client, scopes = [] } = principal;
		return article(
			id,
			principal,
			"CASE WHEN ? AND p.owner=? AND p.client=? THEN p.head WHEN ? THEN p.published END",
			Number(scopes.includes("draft")),
			member,
			client,
			Number(scopes.includes("read")),
		);
	}
	async function article(
		id: string,
		{ member, client }: Principal,
		version: string,
		...params: unknown[]
	) {
		const viewer = client ? "" : member;
		const row = await sql(
			projection +
				",p.published,v.body,v.in_git" +
				tables +
				"WHERE p.id=? AND v.version=" +
				version +
				" AND EXISTS(" +
				active +
				")",
			viewer,
			viewer,
			id,
			...params,
			member,
		).first<Article & { published: number | null; in_git: number }>();
		if (!row) deny();
		await fillTexts(env, id, [row]);
		const { in_git: _, ...found } = row;
		return found;
	}
	/** The articles that this app created and that have saved text nobody published yet. */
	async function ownDrafts(cursor = "") {
		const { member, client } = await actor("draft");
		const before = draftCursor(cursor);
		const rows = (
			await sql(
				projection +
					",p.published,v.seq" +
					tables +
					`WHERE v.version=p.head AND p.head IS NOT p.published AND p.owner=? AND p.client=?
 AND EXISTS(${active}) AND v.seq<? ORDER BY v.seq DESC LIMIT 11`,
				"",
				"",
				member,
				client,
				member,
				before,
			).all<
				Omit<Article, "body"> & { published: number | null; seq: number }
			>()
		).results;
		return {
			items: rows.slice(0, 10),
			next: rows.length > 10 ? String(rows[9].seq) : null,
		};
	}
	// Member-only discovery. Apply both the document ACL and account check in the read.
	async function drafts(cursor = "") {
		const { member } = await actor("personal");
		const before = draftCursor(cursor);
		const rows = (
			await sql(
				`SELECT p.id,p.owner,p.head version,p.published,v.title,v.recorded,v.seq
 FROM tp_posts p JOIN tp_versions v ON v.post=p.id AND v.version=p.head
 WHERE p.head IS NOT p.published AND ${editor} AND EXISTS(${active}) AND v.seq<? ORDER BY v.seq DESC LIMIT 21`,
				member,
				member,
				member,
				before,
			).all<{
				id: string;
				owner: string;
				version: number;
				published: number | null;
				title: string;
				recorded: number;
				seq: number;
			}>()
		).results;
		return {
			items: rows.slice(0, 20),
			next: rows.length > 20 ? String(rows[19].seq) : null,
		};
	}
	async function editors(id: string) {
		const { member } = await actor("personal");
		const row = await sql(
			`SELECT p.owner,p.head,p.sharing,
 (SELECT json_group_array(json_object('id',u.id,'name',u.name)) FROM tp_editors e
 JOIN tp_members m ON m.id=e.member JOIN user u ON u.id=e.member
 WHERE e.post=p.id AND m.role!='revoked') people
 FROM tp_posts p WHERE p.id=? AND ${editor} AND EXISTS(${active})`,
			id,
			member,
			member,
			member,
		).first<{ owner: string; head: number; sharing: number; people: string }>();
		if (!row) deny();
		return {
			owner: row.owner,
			head: row.head,
			/** Counts the changes of co-editors. `share` expects it. */
			sharing: row.sharing,
			coEditors: JSON.parse(row.people) as { id: string; name: string }[],
		};
	}
	async function history(id: string) {
		const { member } = await actor("personal");
		return (
			await sql(
				// "live" alone only tells what was published while it was saved, as apps do.
				`SELECT v.version,v.title,v.recorded,v.actor,v.live=1 OR v.version=p.published OR EXISTS(
 SELECT 1 FROM tp_publications e WHERE e.post=p.id AND e.action='publish' AND e.version=v.version) live
 FROM tp_versions v JOIN tp_posts p ON p.id=v.post WHERE p.id=? AND ${editor} ORDER BY v.version DESC`,
				id,
				member,
				member,
			).all<{
				version: number;
				title: string;
				recorded: number;
				live: number;
				actor: string;
			}>()
		).results;
	}
	async function share(
		id: string,
		target: string,
		allow: boolean,
		expected: number,
	) {
		write();
		const { member } = await actor("personal");
		check(
			Number.isSafeInteger(expected) &&
				expected >= 0 &&
				typeof allow === "boolean",
			"Expected the number of changes so far and a permission flag",
		);
		try {
			await sql(
				"INSERT INTO tp_editor_changes(post,expected,owner,target,allowed) VALUES(?,?,?,?,?)",
				id,
				expected,
				member,
				target,
				Number(allow),
			).run();
		} catch (error) {
			const stale = /stale revision|UNIQUE constraint failed: tp_editor_changes/.test(
				String(error),
			);
			if (!stale && !/unavailable|FOREIGN KEY/.test(String(error))) throw error;
			const own = await sql(
				"SELECT 1 FROM tp_posts WHERE id=? AND owner=?",
				id,
				member,
			).first();
			if (!own) deny();
			if (stale) throw new ArticleError("stale");
			throw new ArticleError("unavailable", "This person isn’t in the team any more");
		}
		return { id, sharing: expected + 1 };
	}
	function selection(filters: FeedQuery, member: string) {
		const {
			q,
			topic,
			kind,
			owner,
			collection,
			starred,
			cursor,
			oldest,
			mostStars,
		} = filters;
		const where = ["v.version=p.published", "EXISTS(" + active + ")"],
			params: unknown[] = [member];
		function add(term: string, ...values: unknown[]) {
			where.push(term);
			params.push(...values);
		}
		if (collection !== undefined)
			add(
				`EXISTS(SELECT 1 FROM tp_bookmarks b JOIN tp_collections l ON l.id=b.collection
 WHERE b.post=p.id AND l.id=? AND (l.owner=? OR l.shared=1))`,
				collection,
				member,
			);
		if (starred)
			add(
				"EXISTS(SELECT 1 FROM tp_stars WHERE post=p.id AND member=?)",
				member,
			);
		if (owner) add("p.owner=?", owner);
		// Without the plus, SQLite starts with all versions instead of the newest posts.
		if (topic) add("+v.topic=?", topic);
		if (kind) add(kind === "agent" ? "p.client!=''" : "p.client=''");
		if (q) {
			check(q.length <= 200, "Shorten the search to 200 characters");
			for (const forms of searchWords(q)) add(searchTerm(forms), ...forms);
		}
		check(!(oldest && mostStars), "Choose one sort order");
		if (cursor && mostStars) {
			const pair = cursor.match(/^(0|[1-9]\d*)\.([1-9]\d*)$/);
			check(
				pair &&
					Number.isSafeInteger(Number(pair[1])) &&
					Number.isSafeInteger(Number(pair[2])),
				"Invalid star cursor",
			);
			add(
				"((SELECT count(*) FROM tp_stars WHERE post=p.id),p.first_seq)<(?,?)",
				Number(pair[1]),
				Number(pair[2]),
			);
		} else if (cursor) {
			check(
				/^[1-9]\d*$/.test(cursor) && Number.isSafeInteger(Number(cursor)),
				"Invalid cursor",
			);
			add(oldest ? "p.first_seq>?" : "p.first_seq<?", Number(cursor));
		}
		return { where: "WHERE " + where.join(" AND "), params };
	}
	async function list<Row extends Omit<Article, "body">>(
		filters: FeedQuery,
		size: number,
		more = "",
	) {
		const { member, client } = await actor("read");
		if (client && (filters.collection !== undefined || filters.starred)) deny();
		const { where, params } = selection(filters, member);
		const viewer = client ? "" : member;
		const rows = (
			await sql(
				projection +
					more +
					tables +
					where +
					(filters.mostStars
						? " ORDER BY stars DESC,p.first_seq "
						: " ORDER BY p.first_seq ") +
					(filters.oldest ? "ASC" : "DESC") +
					" LIMIT " +
					(size + 1),
				viewer,
				viewer,
				...params,
			).all<Row>()
		).results;
		const last = rows[size - 1];
		return {
			member,
			items: rows.slice(0, size),
			next:
				rows.length > size
					? (filters.mostStars ? last.stars + "." : "") + String(last.first_seq)
					: null,
		};
	}
	async function feed(filters: FeedQuery = {}) {
		const { items, next } = await list(filters, 10);
		return { items, next };
	}
	/** How many posts the member's Starred page has without its filters. */
	async function starredTotal() {
		const { member } = await actor("personal");
		const { where, params } = selection({ starred: true }, member);
		const row = await sql(
			"SELECT count(*) total" + tables + where,
			...params,
		).first<{ total: number }>();
		return row?.total ?? 0;
	}
	/** A larger page with the bodies, and the topics of every match. */
	async function search(filters: FeedQuery) {
		const { member } = await actor("personal");
		const { where, params } = selection(
			{ ...filters, topic: "", cursor: "" },
			member,
		);
		const [{ items, next }, topics] = await Promise.all([
			list<Article>(filters, searchPageSize, ",v.body"),
			sql(
				// CROSS JOIN makes SQLite start with the posts, which are fewer than the versions.
				`SELECT v.topic,count(*) n FROM tp_posts p CROSS JOIN tp_versions v ON v.post=p.id JOIN user u ON u.id=p.owner
 ${where} GROUP BY v.topic ORDER BY n DESC,v.topic`,
				...params,
			).all<Topics[number]>(),
		]);
		return { items, next, topics: topics.results };
	}
	async function profile(id: string) {
		const { member } = await actor("personal");
		const [people, collections] = await db.batch([
			sql(
				"SELECT id,name,introduction,avatar,role,(SELECT count(*) FROM tp_posts WHERE owner=tp_members.id AND published IS NOT NULL AND client='') posts FROM tp_members JOIN user USING(id) WHERE role!='revoked' AND id=?",
				id,
			),
			sql(
				`SELECT c.id,c.name,c.shared,count(p.published) total FROM tp_collections c
 LEFT JOIN tp_bookmarks b ON b.collection=c.id LEFT JOIN tp_posts p ON p.id=b.post
 WHERE c.owner=? AND (c.shared=1 OR c.owner=?) GROUP BY c.id ORDER BY c.name,c.id`,
				id,
				member,
			),
		]);
		const person = people.results[0] as
			| {
					id: string;
					name: string;
					introduction: string;
					posts: number;
					role: "member" | "admin";
					avatar: string | null;
			  }
			| undefined;
		if (!person) deny();
		return {
			...person,
			collections: collections.results as {
				id: string;
				name: string;
				shared: number;
				total: number;
			}[],
		};
	}
	async function collection(id: string) {
		const { member } = await actor("personal");
		return (
			(await sql(
				"SELECT id,name,shared,owner FROM tp_collections WHERE id=? AND (shared=1 OR owner=?)",
				id,
				member,
			).first<{ id: string; name: string; shared: number; owner: string }>()) ??
			deny()
		);
	}
	async function organize(
		change:
			// With `post`, the collection starts with it or is not created.
			| { action: "create"; name: string; shared?: boolean; post?: string }
			| { action: "rename"; collection: string; name: string }
			| { action: "visibility"; collection: string; shared: boolean }
			| { action: "delete"; collection: string }
			| { action: "star"; post: string; add: boolean }
			| { action: "bookmark"; post: string; collection: string; add: boolean },
	) {
		write();
		const { member } = await actor("personal");
		if (change.action === "create" || change.action === "rename") {
			check(
				change.name.trim() && change.name.length <= 80,
				"Enter a collection name (80 characters maximum)",
			);
			check(
				readableName(change.name.trim()),
				"Choose a collection name with a visible character and no control characters",
			);
		}
		if (change.action === "create") {
			const { post } = change;
			const id = newId();
			const [made] = await db.batch([
				sql(
					"INSERT INTO tp_collections SELECT ?,?,?,? WHERE EXISTS(" +
						active +
						")" +
						(post === undefined ? "" : " AND " + readable),
					id,
					member,
					change.name.trim(),
					Number(change.shared ?? true),
					member,
					...(post === undefined ? [] : [post]),
				),
				...(post === undefined
					? []
					: [
							sql(
								"INSERT INTO tp_bookmarks SELECT id,? FROM tp_collections WHERE id=?",
								post,
								id,
							),
						]),
			]);
			if (!made.meta.changes) deny();
			return id;
		}
		if (change.action === "visibility" || change.action === "rename") {
			const rename = change.action === "rename";
			if (
				!(
					await sql(
						`UPDATE tp_collections SET ${rename ? "name" : "shared"}=? WHERE id=? AND owner=? AND EXISTS(${active})`,
						rename ? change.name.trim() : Number(change.shared),
						change.collection,
						member,
						member,
					).run()
				).meta.changes
			)
				deny();
			return change.collection;
		}
		if (change.action === "delete") {
			const own = `id=? AND owner=? AND EXISTS(${active})`;
			const args = [change.collection, member, member];
			await db.batch([
				sql(
					`DELETE FROM tp_bookmarks WHERE collection=(SELECT id FROM tp_collections WHERE ${own})`,
					...args,
				),
				sql("DELETE FROM tp_collections WHERE " + own, ...args),
			]);
			// A second click finds the collection gone. A hidden one looks the same.
			if (
				await sql(
					"SELECT 1 FROM tp_collections WHERE id=? AND shared=1",
					change.collection,
				).first()
			)
				deny();
			return change.collection;
		}
		const bookmark = change.action === "bookmark";
		const table = bookmark ? "tp_bookmarks" : "tp_stars",
			field = bookmark ? "collection" : "member";
		const target = bookmark ? change.collection : member;
		const valid =
			"EXISTS(" +
			active +
			") AND " +
			readable +
			(bookmark
				? " AND EXISTS(SELECT 1 FROM tp_collections WHERE id=? AND owner=?)"
				: "");
		const query = change.add
			? "INSERT OR IGNORE INTO " + table + " SELECT ?,? WHERE "
			: "DELETE FROM " + table + " WHERE " + field + "=? AND post=? AND ";
		const args = [member, change.post, ...(bookmark ? [target, member] : [])];
		const [ok] = await db.batch([
			sql("SELECT 1 WHERE " + valid, ...args),
			sql(query + valid, target, change.post, ...args),
		]);
		if (!ok.results.length) deny();
		return change.post;
	}
	return {
		save,
		read,
		latest,
		drafts,
		ownDrafts,
		editors,
		history,
		share,
		feed,
		starredTotal,
		search,
		profile,
		collection,
		organize,
	};
}
