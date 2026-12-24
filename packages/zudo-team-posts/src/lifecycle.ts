import {
	type Bindings,
	type Identity,
	sameOrigin,
	viewer,
} from "./auth.js";
import { ArticleError, check, identifier, parseArticle } from "./content.js";
import { captureStatements } from "./githistory.js";

export interface Fields {
	title: string;
	summary: string;
	topic: string;
	body: string;
}
export interface DraftState {
	id: string;
	owner: string;
	head: number;
	base: number;
	revision: number;
	published: number | null;
	fields: Fields;
	publishedFields: Fields | null;
	headFields: Fields | null;
}
export type PostFilter = "all" | "drafts" | "published";
export interface PostRow {
	id: string;
	owner: string;
	title: string;
	topic: string;
	head: number;
	published: number | null;
	changed: number;
	updated: number;
	comments: number;
}
export interface TimelineEntry {
	kind: "checkpoint" | "save" | "publish" | "withdraw";
	at: number;
	actor: string;
	name: string;
	version: number | null;
	save: number | null;
	label: string;
	notes: string;
	published: boolean;
	/** Delivery of this version to Git history; null when the post is not opted in. */
	git?: GitStatus | null;
}
export type GitStatus = "kept" | "pending" | "attention";
const gitStatus = (state: unknown): GitStatus | null =>
	typeof state !== "string"
		? null
		: state === "delivered"
			? "kept"
			: ["queued", "leased", "dispatched", "unknown", "retry-wait"].includes(state)
				? "pending"
				: "attention";
export interface Comment {
	id: string;
	author: string;
	name: string;
	avatar: string | null;
	body: string;
	recorded: number;
	isOwner: number;
}
export interface Notice {
	id: number;
	kind: "comment" | "checkpoint" | "publish" | "withdraw";
	post: string;
	title: string;
	actor: string;
	name: string;
	subject: string;
	recorded: number;
	seen: number | null;
}

const active =
	"SELECT 1 FROM tp_members WHERE id=?1 AND role IN ('member','admin')";
const editor =
	"(p.owner=?1 OR EXISTS(SELECT 1 FROM tp_editors e WHERE e.post=p.id AND e.member=?1))";
const keys = ["title", "summary", "topic", "body"] as const;
function deny(): never {
	throw new ArticleError("unavailable");
}

export function sameFields(a: Fields | null, b: Fields | null) {
	return !!a && !!b && keys.every((k) => a[k] === b[k]);
}
export function fieldsOf(value: unknown): Fields {
	check(
		value &&
			typeof value === "object" &&
			Object.keys(value).every((k) => (keys as readonly string[]).includes(k)),
		"Unexpected article field",
	);
	const { title = "", summary = "", topic = "", body = "" } = value as Fields;
	check(
		[title, summary, topic, body].every((v) => typeof v === "string") &&
			title.length <= 240 &&
			summary.length <= 600 &&
			topic.length <= 80,
		"Invalid title, summary or topic",
	);
	check(body.length <= 100000, "Body must be at most 100000 characters");
	return { title, summary, topic, body: body.replace(/\r\n?/g, "\n") };
}
function assetsOf(body: string) {
	try {
		return JSON.stringify(parseArticle(body).assets);
	} catch {
		// Working drafts may hold unfinished Markdown. Validation runs on checkpoint and publish.
		return "[]";
	}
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
function checkpointText(name: unknown, notes: unknown) {
	check(
		typeof name === "string" &&
			typeof notes === "string" &&
			name.trim().length >= 1 &&
			[...name.trim()].length <= 100 &&
			[...notes].length <= 1200,
		"Name the checkpoint (1–100 characters) and keep notes under 1,200 characters",
	);
	return { name: name.trim(), notes: notes.trim() };
}
function key(value: unknown) {
	check(
		typeof value === "string" && identifier.test(value),
		"Invalid request key",
	);
	return value;
}
function count(value: unknown) {
	check(
		Number.isSafeInteger(value) && (value as number) >= 0,
		"Invalid revision",
	);
	return value as number;
}

/**
 * Member-only editing lifecycle: shared working drafts, checkpoints, publication,
 * comments and notifications. Agents never reach these surfaces.
 */
export function memberLifecycle(
	env: Bindings,
	request: Request,
	known?: Identity,
) {
	const db = env.DB;
	const sql = (query: string, ...params: unknown[]) =>
		db.prepare(query).bind(...params);
	async function me(write = false) {
		if (!sameOrigin(request, env) || (write && request.method !== "POST"))
			deny();
		const who = await viewer(request, env, known);
		if (!who) deny();
		return who.id;
	}
	async function draft(id: string): Promise<DraftState> {
		const member = await me();
		check(typeof id === "string" && identifier.test(id), "Invalid post");
		const row = await sql(
			`SELECT p.id,p.owner,p.head,p.published,d.base,d.revision,
 d.title dt,d.summary ds,d.topic dp,d.body db,
 h.title ht,h.summary hs,h.topic hp,h.body hb,
 v.title vt,v.summary vs,v.topic vp,v.body vb
 FROM tp_posts p LEFT JOIN tp_drafts d ON d.post=p.id
 LEFT JOIN tp_versions h ON h.post=p.id AND h.version=p.head
 LEFT JOIN tp_versions v ON v.post=p.id AND v.version=p.published
 WHERE p.id=?2 AND ${editor} AND EXISTS(${active})`,
			member,
			id,
		).first<Record<string, string | number | null>>();
		if (!row) deny();
		const pick = (p: string): Fields | null =>
			row[p + "t"] === null
				? null
				: {
						title: row[p + "t"] as string,
						summary: row[p + "s"] as string,
						topic: row[p + "p"] as string,
						body: row[p + "b"] as string,
					};
		const headFields = pick("h"),
			drafted = pick("d");
		return {
			id,
			owner: row.owner as string,
			head: row.head as number,
			published: row.published as number | null,
			base: (row.base as number | null) ?? (row.head as number),
			revision: (row.revision as number | null) ?? 0,
			fields: drafted ??
				headFields ?? { title: "", summary: "", topic: "", body: "" },
			headFields,
			publishedFields: pick("v"),
		};
	}
	async function replayOf(
		member: string,
		requestKey: string,
		fingerprint: string,
	) {
		const row = await sql(
			"SELECT post,revision,digest FROM tp_draft_requests WHERE member=? AND request_key=?",
			member,
			requestKey,
		).first<{ post: string; revision: number; digest: string }>();
		if (!row) return null;
		if (row.digest !== fingerprint) throw new ArticleError("replay");
		return { id: row.post, revision: row.revision };
	}
	function remember(
		member: string,
		requestKey: string,
		fingerprint: string,
		post: string,
		guard: string,
	) {
		return [
			sql(
				`INSERT INTO tp_draft_requests(member,request_key,digest,post,revision)
 SELECT ?1,?2,?3,post,revision FROM tp_drafts WHERE post=?4 AND last_key=?5`,
				member,
				requestKey,
				fingerprint,
				post,
				guard,
			),
			sql(
				"DELETE FROM tp_draft_requests WHERE member=?1 AND recorded<unixepoch()-86400",
				member,
			),
		];
	}
	/**
	 * Store the working draft. `revision` is the draft revision the client last saw.
	 * Pass `base` (the current head) after reconciling a draft that fell behind.
	 */
	async function sync(
		id: string | undefined,
		input: { revision: number; fields: unknown; key: unknown; base?: number },
	) {
		const member = await me(true);
		const requestKey = key(input.key),
			expected = count(input.revision),
			fields = fieldsOf(input.fields),
			base = input.base === undefined ? null : count(input.base);
		const fingerprint = await digest([id ?? null, expected, base, fields]);
		const prior = await replayOf(member, requestKey, fingerprint);
		if (prior) return prior;
		const assets = assetsOf(fields.body);
		const statements = [];
		let post = id;
		if (!post) {
			check(expected === 0 && !base, "A new draft starts at revision 0");
			post = crypto.randomUUID();
			statements.push(
				sql(
					`INSERT INTO tp_posts(id,owner,client) SELECT ?2,?1,'' WHERE EXISTS(${active})`,
					member,
					post,
				),
				sql(
					`INSERT INTO tp_drafts(post,base,revision,actor,last_key,title,summary,topic,body,assets)
 VALUES(?2,0,1,?1,?3,?4,?5,?6,?7,?8)`,
					member,
					post,
					requestKey,
					fields.title,
					fields.summary,
					fields.topic,
					fields.body,
					assets,
				),
			);
		} else {
			check(identifier.test(post), "Invalid post");
			const state = await draft(post);
			if (state.revision !== expected) throw new ArticleError("stale");
			if (base !== null && base !== state.head) throw new ArticleError("stale");
			const nextBase = base ?? state.base;
			if (sameFields(state.fields, fields) && nextBase === state.base)
				return { id: post, revision: expected };
			statements.push(
				expected === 0
					? sql(
							`INSERT INTO tp_drafts(post,base,revision,actor,last_key,title,summary,topic,body,assets)
 SELECT ?2,p.head,1,?1,?3,?4,?5,?6,?7,?8 FROM tp_posts p WHERE p.id=?2 AND ${editor}`,
							member,
							post,
							requestKey,
							fields.title,
							fields.summary,
							fields.topic,
							fields.body,
							assets,
						)
					: sql(
							`UPDATE tp_drafts SET revision=revision+1,actor=?1,last_key=?3,title=?4,summary=?5,topic=?6,body=?7,assets=?8,
 base=?10,updated=unixepoch()
 WHERE post=?2 AND revision=?9 AND ?10<=(SELECT head FROM tp_posts WHERE id=?2)`,
							member,
							post,
							requestKey,
							fields.title,
							fields.summary,
							fields.topic,
							fields.body,
							assets,
							expected,
							nextBase,
						),
			);
		}
		statements.push(
			...remember(member, requestKey, fingerprint, post, requestKey),
		);
		try {
			await db.batch(statements);
		} catch (error) {
			const other = await replayOf(member, requestKey, fingerprint);
			if (other) return other;
			if (/unavailable|FOREIGN KEY/.test(String(error))) deny();
			if (/UNIQUE constraint failed: tp_drafts/.test(String(error)))
				throw new ArticleError("stale");
			throw error;
		}
		const done = await replayOf(member, requestKey, fingerprint);
		if (!done) throw new ArticleError("stale");
		return done;
	}
	async function receipt(
		member: string,
		requestKey: string,
		fingerprint: string,
	) {
		const prior = await sql(
			"SELECT post,version,digest FROM tp_requests WHERE owner=? AND client='' AND request_key=?",
			member,
			requestKey,
		).first<{ post: string; version: number; digest: string }>();
		if (!prior) return null;
		if (prior.digest !== fingerprint) throw new ArticleError("replay");
		return { id: prior.post, version: prior.version };
	}
	/** Create a named checkpoint from the working draft. */
	async function checkpoint(
		id: string,
		input: {
			head: number;
			revision: number;
			name: unknown;
			notes?: unknown;
			key: unknown;
		},
	) {
		const member = await me(true);
		const text = checkpointText(input.name, input.notes ?? "");
		const requestKey = key(input.key);
		const head = count(input.head),
			revision = count(input.revision);
		const fingerprint = await digest(["checkpoint", id, head, revision, text]);
		const prior = await receipt(member, requestKey, fingerprint);
		if (prior) return prior;
		const state = await draft(id);
		if (
			state.head !== head ||
			state.revision !== revision ||
			state.base !== state.head
		)
			throw new ArticleError("stale");
		parseArticle(state.fields.body);
		check(
			state.fields.title.trim(),
			"Title is required (240 characters maximum)",
		);
		const reuse = sameFields(state.fields, state.headFields);
		const version = reuse ? state.head : state.head + 1;
		const statements = [];
		if (reuse) {
			check(state.head > 0, "Write something before saving");
			statements.push(
				sql(
					`INSERT INTO tp_checkpoints(revision,name,notes,kind)
 SELECT v.seq,?3,?4,'named' FROM tp_versions v JOIN tp_posts p ON p.id=v.post
 WHERE v.post=?2 AND v.version=p.head AND p.head=?5 AND ${editor} AND EXISTS(${active})
 ON CONFLICT(revision) DO UPDATE SET name=excluded.name,notes=excluded.notes,kind='named' WHERE kind='publish'`,
					member,
					id,
					text.name,
					text.notes,
					state.head,
				),
			);
		} else
			statements.push(
				...(await captureStatements(env, {
					post: id,
					version,
					actor: member,
					fields: state.fields,
					assets: parseArticle(state.fields.body).assets,
					kind: "named",
					name: text.name,
					notes: text.notes,
				})),
				versionInsert(member, id, version, state.fields, 0),
				sql(
					"INSERT INTO tp_checkpoints SELECT seq,?,?,'named' FROM tp_versions WHERE post=? AND version=?",
					text.name,
					text.notes,
					id,
					version,
				),
			);
		statements.push(
			sql(
				`INSERT INTO tp_requests SELECT ?1,'',?2,?3,?4,?5 WHERE EXISTS(
 SELECT 1 FROM tp_checkpoints c JOIN tp_versions v ON v.seq=c.revision
 WHERE v.post=?4 AND v.version=?5 AND c.kind='named' AND c.name=?6 AND c.notes=?7)`,
				member,
				requestKey,
				fingerprint,
				id,
				version,
				text.name,
				text.notes,
			),
		);
		try {
			await db.batch(statements);
		} catch (error) {
			const other = await receipt(member, requestKey, fingerprint);
			if (other) return other;
			throw translate(error);
		}
		const done = await receipt(member, requestKey, fingerprint);
		if (!done) throw new ArticleError("stale", "Nothing new to save");
		return done;
	}
	function versionInsert(
		member: string,
		id: string,
		version: number,
		f: Fields,
		live: number,
	) {
		return sql(
			"INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live) VALUES(?,?,?,?,?,?,?,?,?)",
			id,
			version,
			member,
			f.title,
			f.summary,
			f.topic,
			f.body,
			JSON.stringify(parseArticle(f.body).assets),
			live,
		);
	}
	function translate(error: unknown) {
		const message = String(error);
		if (/stale revision|missing delivery intent|UNIQUE constraint failed/.test(message))
			return new ArticleError("stale");
		if (/invalid asset|unavailable|FOREIGN KEY/.test(message))
			return new ArticleError("unavailable");
		return error;
	}
	/**
	 * Publish or update the team-visible article from the working draft. Reuses the
	 * head version when it already holds the draft content, otherwise records exactly
	 * one implicit checkpoint.
	 */
	async function publish(
		id: string,
		input: { head: number; revision: number; key: unknown },
	) {
		const member = await me(true);
		const requestKey = key(input.key);
		const head = count(input.head),
			revision = count(input.revision);
		const fingerprint = await digest(["publish", id, head, revision]);
		const prior = await receipt(member, requestKey, fingerprint);
		if (prior) return prior;
		const state = await draft(id);
		if (
			state.head !== head ||
			state.revision !== revision ||
			state.base !== state.head
		)
			throw new ArticleError("stale");
		check(
			state.fields.title.trim(),
			"Title is required (240 characters maximum)",
		);
		parseArticle(state.fields.body);
		if (
			state.published !== null &&
			sameFields(state.fields, state.publishedFields)
		)
			throw new ArticleError("stale", "The published version already matches");
		const reuse = sameFields(state.fields, state.headFields);
		const version = reuse ? state.head : state.head + 1;
		const label =
			state.published === null ? "Published to team" : "Updated for team";
		const statements = [
			...(reuse
				? []
				: await captureStatements(env, {
						post: id,
						version,
						actor: member,
						fields: state.fields,
						assets: parseArticle(state.fields.body).assets,
						kind: "publish",
						name: label,
					})),
			reuse
				? sql(
						`UPDATE tp_posts SET published=head WHERE id=?2 AND head=?3 AND ${editor.replaceAll("p.", "tp_posts.")} AND EXISTS(${active})`,
						member,
						id,
						state.head,
					)
				: versionInsert(member, id, version, state.fields, 1),
		];
		const published =
			"EXISTS(SELECT 1 FROM tp_posts WHERE id=?1 AND published=?2)";
		statements.push(
			sql(
				`INSERT INTO tp_checkpoints SELECT v.seq,?3,'','publish' FROM tp_versions v
 WHERE v.post=?1 AND v.version=?2 AND ${published} AND NOT EXISTS(SELECT 1 FROM tp_checkpoints c WHERE c.revision=v.seq)`,
				id,
				version,
				label,
			),
			sql(
				`INSERT INTO tp_publications(post,actor,action,version) SELECT ?1,?3,'publish',?2 WHERE ${published}`,
				id,
				version,
				member,
			),
			sql(
				`INSERT INTO tp_requests SELECT ?3,'',?4,?5,?1,?2 WHERE ${published}`,
				id,
				version,
				member,
				requestKey,
				fingerprint,
			),
		);
		try {
			await db.batch(statements);
		} catch (error) {
			const other = await receipt(member, requestKey, fingerprint);
			if (other) return other;
			throw translate(error);
		}
		const done = await receipt(member, requestKey, fingerprint);
		if (!done) throw new ArticleError("stale");
		return done;
	}
	async function withdraw(id: string, input: { published: number }) {
		const member = await me(true);
		const expected = count(input.published);
		const [logged] = await db.batch([
			sql(
				`INSERT INTO tp_publications(post,actor,action,version)
 SELECT ?2,?1,'withdraw',?3 FROM tp_posts p WHERE p.id=?2 AND p.published=?3 AND ${editor} AND EXISTS(${active})`,
				member,
				id,
				expected,
			),
			sql(
				`UPDATE tp_posts SET published=NULL WHERE id=?1 AND published=?2
 AND EXISTS(SELECT 1 FROM tp_publications WHERE post=?1 AND action='withdraw' AND version=?2
   AND seq=(SELECT max(seq) FROM tp_publications WHERE post=?1))`,
				id,
				expected,
			),
		]);
		if (!logged.meta.changes) {
			await draft(id);
			throw new ArticleError("stale");
		}
		return { id };
	}
	/** Replace the working draft with an earlier state after sealing the current one. */
	/**
	 * Replace the working draft with an earlier state after sealing the current one.
	 * The restored draft counts as reconciled with the current head.
	 */
	async function restore(
		id: string,
		input: {
			from: { version: number } | { save: number };
			revision: number;
			key: unknown;
		},
	) {
		const member = await me(true);
		const requestKey = key(input.key);
		const revision = count(input.revision);
		const from =
			"version" in input.from
				? { version: count(input.from.version) }
				: { save: count(input.from.save) };
		const fingerprint = await digest(["restore", id, revision, from]);
		const prior = await replayOf(member, requestKey, fingerprint);
		if (prior) return prior;
		const state = await draft(id);
		if (state.revision !== revision) throw new ArticleError("stale");
		const source = await snapshotOf(id, from);
		const label = "version" in from ? "v" + from.version : "save:" + from.save;
		const restoreKey = "restore:" + requestKey;
		const restored =
			"EXISTS(SELECT 1 FROM tp_drafts WHERE post=?2 AND last_key=?3)";
		const statements = [];
		if (state.revision === 0)
			statements.push(
				sql(
					`INSERT INTO tp_drafts(post,base,revision,actor,last_key,title,summary,topic,body,assets)
 SELECT p.id,p.head,0,?1,'version:open',?3,?4,?5,?6,'[]' FROM tp_posts p WHERE p.id=?2 AND ${editor}`,
					member,
					id,
					state.fields.title,
					state.fields.summary,
					state.fields.topic,
					state.fields.body,
				),
			);
		statements.push(
			sql(
				`UPDATE tp_drafts SET revision=revision+1,actor=?1,last_key=?3,title=?4,summary=?5,topic=?6,body=?7,assets=?8,
 base=(SELECT head FROM tp_posts WHERE id=?2),updated=unixepoch()
 WHERE post=?2 AND revision=?9 AND EXISTS(SELECT 1 FROM tp_posts p WHERE p.id=?2 AND ${editor}) AND EXISTS(${active})`,
				member,
				id,
				restoreKey,
				source.title,
				source.summary,
				source.topic,
				source.body,
				assetsOf(source.body),
				revision,
			),
			// Keep the state being replaced unless it already exists as the head version.
			sql(
				`INSERT INTO tp_saves(post,actor,revision,title,summary,topic,body,started,recorded,sealed)
 SELECT ?2,?1,?4,?5,?6,?7,?8,unixepoch(),unixepoch(),1 WHERE ${restored}
 AND NOT EXISTS(SELECT 1 FROM tp_saves WHERE post=?2 AND revision=?4)
 AND NOT EXISTS(SELECT 1 FROM tp_versions v JOIN tp_posts p ON p.id=v.post AND v.version=p.head WHERE p.id=?2
   AND v.title=?5 AND v.summary=?6 AND v.topic=?7 AND v.body=?8)`,
				member,
				id,
				restoreKey,
				state.revision,
				state.fields.title,
				state.fields.summary,
				state.fields.topic,
				state.fields.body,
			),
			sql(
				`UPDATE tp_saves SET sealed=1 WHERE post=?2 AND sealed=0 AND ${restored}`,
				member,
				id,
				restoreKey,
			),
			sql(
				`INSERT INTO tp_saves(post,actor,revision,title,summary,topic,body,started,recorded,kind,source,sealed)
 SELECT post,actor,revision,title,summary,topic,body,updated,updated,'restore',?3,1 FROM tp_drafts
 WHERE post=?1 AND last_key=?2`,
				id,
				restoreKey,
				label,
			),
			...remember(member, requestKey, fingerprint, id, restoreKey),
		);
		await db.batch(statements);
		const done = await replayOf(member, requestKey, fingerprint);
		if (!done) throw new ArticleError("stale");
		return done;
	}
	async function posts(filter: PostFilter = "all", cursor = "") {
		const member = await me();
		check(["all", "drafts", "published"].includes(filter), "Invalid filter");
		check(!cursor || /^[1-9]\d{0,15}$/.test(cursor), "Invalid cursor");
		const scope = `FROM tp_posts p LEFT JOIN tp_drafts d ON d.post=p.id
 LEFT JOIN tp_versions h ON h.post=p.id AND h.version=p.head
 LEFT JOIN tp_versions v ON v.post=p.id AND v.version=p.published
 WHERE ${editor} AND EXISTS(${active}) AND (h.post IS NOT NULL OR d.post IS NOT NULL)`;
		const where = {
			all: "",
			drafts: " AND p.published IS NULL",
			published: " AND p.published IS NOT NULL",
		};
		const [counts, rows] = await db.batch([
			sql(
				`SELECT count(*) total,count(p.published) published ${scope}`,
				member,
			),
			sql(
				`SELECT p.rowid position,p.id,p.owner,coalesce(d.title,h.title) title,coalesce(d.topic,h.topic,'') topic,p.head,p.published,
 coalesce(d.updated,h.recorded) updated,
 (v.post IS NOT NULL AND NOT (v.title=coalesce(d.title,h.title) AND v.summary=coalesce(d.summary,h.summary)
   AND v.topic=coalesce(d.topic,h.topic) AND v.body=coalesce(d.body,h.body))) changed,
 (SELECT count(*) FROM tp_comments c WHERE c.post=p.id) comments
 ${scope}${where[filter]} AND p.rowid<?2 ORDER BY p.rowid DESC LIMIT 21`,
				member,
				cursor ? Number(cursor) : Number.MAX_SAFE_INTEGER,
			),
		]);
		const totals = counts.results[0] as { total: number; published: number };
		const items = (rows.results as (PostRow & { position: number })[]).slice(
			0,
			20,
		);
		return {
			counts: {
				all: totals.total,
				published: totals.published,
				drafts: totals.total - totals.published,
			},
			items: items.map(({ position: _, ...row }) => row),
			next: rows.results.length > 20 ? String(items[19].position) : null,
		};
	}
	async function timeline(id: string) {
		const member = await me();
		await draft(id);
		const [versions, saves, publications] = await db.batch([
			sql(
				`SELECT v.version,v.seq,v.actor,u.name,v.recorded,v.live,c.name label,c.notes,c.kind,
 EXISTS(SELECT 1 FROM tp_sharing s WHERE s.post=v.post AND s.expected=v.version-1) permission,g.state git
 FROM tp_versions v JOIN user u ON u.id=v.actor LEFT JOIN tp_checkpoints c ON c.revision=v.seq
 LEFT JOIN tp_git_intents g ON g.post=v.post AND g.version=v.version
 WHERE v.post=?2 AND EXISTS(${active}) ORDER BY v.version DESC`,
				member,
				id,
			),
			sql(
				`SELECT s.id,s.actor,u.name,s.recorded,s.kind,s.source FROM tp_saves s JOIN user u ON u.id=s.actor
 WHERE s.post=?2 AND EXISTS(${active}) ORDER BY s.id DESC LIMIT 500`,
				member,
				id,
			),
			sql(
				`SELECT t.seq,t.actor,u.name,t.action,t.version,t.recorded FROM tp_publications t JOIN user u ON u.id=t.actor
 WHERE t.post=?2 AND EXISTS(${active}) ORDER BY t.seq DESC`,
				member,
				id,
			),
		]);
		const entries: TimelineEntry[] = [];
		for (const v of versions.results as Record<
			string,
			string | number | null
		>[]) {
			if (v.permission) continue;
			entries.push({
				kind: "checkpoint",
				at: v.recorded as number,
				actor: v.actor as string,
				name: v.name as string,
				version: v.version as number,
				save: null,
				label:
					(v.label as string | null) ??
					(v.live ? "Published to team" : "Saved version " + v.version),
				notes: (v.notes as string | null) ?? "",
				published: !!v.live || v.kind === "publish",
				git: gitStatus(v.git),
			});
		}
		for (const s of saves.results as Record<string, string | number | null>[])
			entries.push({
				kind: "save",
				at: s.recorded as number,
				actor: s.actor as string,
				name: s.name as string,
				version: null,
				save: s.id as number,
				label:
					s.kind === "restore" ? "Restored " + (s.source ?? "") : "Autosave",
				notes: "",
				published: false,
			});
		for (const t of publications.results as Record<
			string,
			string | number | null
		>[])
			entries.push({
				kind: t.action as "publish" | "withdraw",
				at: t.recorded as number,
				actor: t.actor as string,
				name: t.name as string,
				version: t.version as number | null,
				save: null,
				label: t.action === "publish" ? "Published to team" : "Moved to draft",
				notes: "",
				published: t.action === "publish",
			});
		return entries.sort((a, b) => b.at - a.at);
	}
	async function snapshotOf(
		id: string,
		ref: { version: number } | { save: number },
	): Promise<Fields> {
		await draft(id);
		const row =
			"version" in ref
				? await sql(
						"SELECT title,summary,topic,body FROM tp_versions WHERE post=? AND version=?",
						id,
						count(ref.version),
					).first<Fields>()
				: await sql(
						"SELECT title,summary,topic,body FROM tp_saves WHERE post=? AND id=?",
						id,
						count(ref.save),
					).first<Fields>();
		return row ?? deny();
	}
	async function comments(id: string) {
		const member = await me();
		return (
			await sql(
				`SELECT c.id,c.author,u.name,CASE WHEN m.role!='revoked' THEN m.avatar END avatar,c.body,c.recorded,c.author=p.owner isOwner
 FROM tp_comments c JOIN tp_posts p ON p.id=c.post AND p.published IS NOT NULL
 JOIN user u ON u.id=c.author JOIN tp_members m ON m.id=c.author
 WHERE c.post=?2 AND EXISTS(${active}) ORDER BY c.recorded,c.rowid LIMIT 500`,
				member,
				id,
			).all<Comment>()
		).results;
	}
	async function comment(id: string, input: { body: unknown; key: unknown }) {
		const member = await me(true);
		const requestKey = key(input.key);
		check(typeof input.body === "string", "Write a comment");
		const body = input.body.replace(/\r\n?/g, "\n");
		check(
			body.trim().length > 0 && [...body].length <= 3000,
			"Write a comment (3,000 characters maximum)",
		);
		const fingerprint = await digest([id, body]);
		const existing = async () => {
			const row = await sql(
				"SELECT id,digest FROM tp_comments WHERE author=? AND request_key=?",
				member,
				requestKey,
			).first<{ id: string; digest: string }>();
			if (row && row.digest !== fingerprint) throw new ArticleError("replay");
			return row?.id;
		};
		const prior = await existing();
		if (prior) return { id: prior };
		const commentId = crypto.randomUUID();
		try {
			await sql(
				`INSERT INTO tp_comments(id,post,author,body,request_key,digest)
 SELECT ?3,?2,?1,?4,?5,?6 WHERE EXISTS(${active})`,
				member,
				id,
				commentId,
				body,
				requestKey,
				fingerprint,
			).run();
		} catch (error) {
			const other = await existing();
			if (other) return { id: other };
			throw translate(error);
		}
		if (!(await existing())) deny();
		return { id: commentId };
	}
	async function notices(unread = false, cursor = "") {
		const member = await me();
		check(!cursor || /^[1-9]\d{0,15}$/.test(cursor), "Invalid cursor");
		const visible = `FROM tp_inbox n JOIN tp_posts p ON p.id=n.post
 WHERE n.member=?1 AND EXISTS(${active}) AND (${editor} OR (n.kind='comment' AND p.published IS NOT NULL))`;
		const [rows, total] = await db.batch([
			sql(
				`SELECT n.id,n.kind,n.post,coalesce((SELECT title FROM tp_versions v WHERE v.post=p.id AND v.version=coalesce(p.published,p.head)),'') title,
 n.actor,(SELECT name FROM user WHERE id=n.actor) name,n.subject,n.recorded,n.seen ${visible}
 ${unread ? "AND n.seen IS NULL" : ""} AND n.id<?2 ORDER BY n.id DESC LIMIT 31`,
				member,
				cursor ? Number(cursor) : Number.MAX_SAFE_INTEGER,
			),
			sql(`SELECT count(*) unread ${visible} AND n.seen IS NULL`, member),
		]);
		const items = (rows.results as Notice[]).slice(0, 30);
		return {
			items,
			unread: (total.results[0] as { unread: number }).unread,
			next: rows.results.length > 30 ? String(items[29].id) : null,
		};
	}
	async function unread() {
		return (await notices(true)).unread;
	}
	async function markRead(ids: number[] | "all") {
		const member = await me(true);
		if (ids === "all")
			await sql(
				`UPDATE tp_inbox SET seen=unixepoch() WHERE member=?1 AND seen IS NULL AND EXISTS(${active})`,
				member,
			).run();
		else {
			check(
				Array.isArray(ids) &&
					ids.length <= 100 &&
					ids.every((n) => Number.isSafeInteger(n)),
				"Invalid notifications",
			);
			await db.batch(
				ids.map((n) =>
					sql(
						`UPDATE tp_inbox SET seen=unixepoch() WHERE member=?1 AND id=?2 AND seen IS NULL AND EXISTS(${active})`,
						member,
						n,
					),
				),
			);
		}
	}
	return {
		draft,
		sync,
		checkpoint,
		publish,
		withdraw,
		restore,
		posts,
		timeline,
		snapshotOf,
		comments,
		comment,
		notices,
		unread,
		markRead,
	};
}
