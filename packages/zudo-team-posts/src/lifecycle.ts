import {
	type Bindings,
	type Identity,
	sameOrigin,
	viewer,
} from "./auth.js";
import { ArticleError, check, identifier, parseArticle, unusableImage } from "./content.js";
import { describeEdits, type Edits } from "./edits.js";
import { type SavingOptions, settle, submit } from "./saving.js";
import { orphaned } from "./leaving.js";
import { fillTexts, type StoredText } from "./texts.js";
import { type Fields, fieldNames, sameFields } from "./fields.js";
export { type Fields, sameFields };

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
	/** A Save of this post isn't confirmed yet. */
	pending: boolean;
}
export type PostFilter = "all" | "drafts" | "published";
export interface PostRow {
	id: string;
	owner: string;
	/** Whether the owner deleted the account. */
	orphaned: number;
	title: string;
	topic: string;
	head: number;
	published: number | null;
	changed: number;
	updated: number;
	comments: number;
	/** Whether it has co-editors. */
	shared: number;
	/** Whether its text shows images. */
	pictures: number;
}
export interface TimelineEntry {
	kind: "version" | "publish" | "withdraw";
	at: number;
	actor: string;
	name: string;
	version: number | null;
	/** What the member wrote about the version, if anything. */
	comment: string;
	notes: string;
	edits: Edits | null;
}
/** How many comments of a post are shown at once. */
export const commentPart = 500;
export interface Comment {
	id: string;
	author: string;
	name: string;
	avatar: string | null;
	body: string;
	recorded: number;
	isOwner: number;
	/** How many the post has, where they are listed. */
	total?: number;
	/** What the author's browser sent it with, for the author where they are listed. */
	key?: string | null;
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
/** Whether the editor opens the post `p` for the member ?1. Co-editors wait for its first version. */
export const editable = `${editor} AND (p.head>0 OR p.owner=?1)`;
function deny(): never {
	throw new ArticleError("unavailable");
}

export function fieldsOf(value: unknown): Fields {
	check(
		value &&
			typeof value === "object" &&
			Object.keys(value).every((k) => (fieldNames as readonly string[]).includes(k)),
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
/** The images that a draft names, also while its Markdown is unfinished and can't be read. */
function assetsOf(body: string) {
	return JSON.stringify([...new Set(body.match(/(?<=asset:)[\w-]{1,80}/g))]);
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
function commentText(name: unknown, notes: unknown) {
	check(typeof name === "string" && typeof notes === "string", "Invalid comment");
	// Forms send two characters for a line break. The database counts only up to a zero character.
	const [title, more] = [name, notes].map((text) =>
		text.replace(/\r\n?/g, "\n").replaceAll("\0", "").trim(),
	);
	check(
		[...title].length <= 100 && [...more].length <= 1200,
		"Keep the comment under 100 characters and the notes under 1,200",
	);
	return { name: title, notes: title && more };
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
 * Member-only editing lifecycle: each member's draft, Save, publication,
 * comments and notifications. Agents never reach these surfaces.
 */
export function memberLifecycle(
	env: Bindings,
	request: Request,
	known?: Identity,
	saving?: SavingOptions,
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
	const draft = async (id: string) => stateOf(await me(), id);
	/** For a write, which has just asked who `member` is. */
	async function stateOf(member: string, id: string): Promise<DraftState> {
		check(typeof id === "string" && identifier.test(id), "Invalid post");
		const row = await sql(
			`SELECT p.id,p.owner,p.head,p.published,d.base,d.revision,EXISTS(SELECT 1 FROM tp_pending WHERE post=p.id) pending,
 d.title dt,d.summary ds,d.topic dp,d.body db,
 h.title ht,h.summary hs,h.topic hp,h.body hb,
 v.title vt,v.summary vs,v.topic vp,v.body vb
 FROM tp_posts p LEFT JOIN tp_drafts d ON d.post=p.id AND d.member=?1
 LEFT JOIN tp_versions h ON h.post=p.id AND h.version=p.head
 LEFT JOIN tp_versions v ON v.post=p.id AND v.version=p.published
 WHERE p.id=?2 AND ${editable} AND EXISTS(${active})`,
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
			pending: !!row.pending,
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
 SELECT ?1,?2,?3,post,revision FROM tp_drafts WHERE post=?4 AND member=?1 AND last_key=?5`,
				member,
				requestKey,
				fingerprint,
				post,
				guard,
			),
			// A page that never heard its last answer asks for it when the post is opened there again.
			sql(
				"DELETE FROM tp_draft_requests WHERE member=?1 AND recorded<unixepoch()-7*86400",
				member,
			),
		];
	}
	/**
	 * Store the member's draft. `revision` is the draft revision the client last saw.
	 * Pass `base` with the head that the text is based on: for the first write to a
	 * post, and after reconciling a draft that fell behind.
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
					`INSERT INTO tp_drafts(post,base,revision,member,last_key,title,summary,topic,body,assets)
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
			const state = await stateOf(member, post);
			if (state.revision !== expected) throw new ArticleError("stale");
			if (base !== null && base !== state.head) throw new ArticleError("stale");
			const nextBase = base ?? state.base;
			if (sameFields(state.fields, fields) && nextBase === state.base)
				return { id: post, revision: expected };
			statements.push(
				expected === 0
					? sql(
							`INSERT INTO tp_drafts(post,base,revision,member,last_key,title,summary,topic,body,assets)
 SELECT ?2,p.head,1,?1,?3,?4,?5,?6,?7,?8 FROM tp_posts p WHERE p.id=?2 AND p.head=?9 AND ${editor}`,
							member,
							post,
							requestKey,
							fields.title,
							fields.summary,
							fields.topic,
							fields.body,
							assets,
							nextBase,
						)
					: sql(
							// A Save that ended meanwhile has moved the base, so only a new one is written.
							`UPDATE tp_drafts SET revision=revision+1,last_key=?3,title=?4,summary=?5,topic=?6,body=?7,assets=?8,
 base=coalesce(?10,base),updated=unixepoch()
 WHERE post=?2 AND member=?1 AND revision=?9 AND coalesce(?10,base)<=(SELECT head FROM tp_posts WHERE id=?2)`,
							member,
							post,
							requestKey,
							fields.title,
							fields.summary,
							fields.topic,
							fields.body,
							assets,
							expected,
							base,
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
	/** Runs `work` again once when another Save of the post got in between. */
	async function serialized<T>(id: string, work: () => Promise<T>) {
		await settle(env, id, saving);
		try {
			return await work();
		} catch (error) {
			if (!/UNIQUE constraint failed: tp_pending/.test(String(error))) throw translate(error);
		}
		await settle(env, id, saving);
		return work().catch((error) => {
			throw translate(error);
		});
	}
	/**
	 * Saves the member's draft as a new version. It is one commit, and the version
	 * exists once Git confirmed it. Without changes, only the comment is stored.
	 * `published` tells what readers see, because a co-editor can have changed that.
	 */
	async function checkpoint(
		id: string,
		input: {
			head: number;
			revision: number;
			name?: unknown;
			notes?: unknown;
			key: unknown;
		},
	) {
		const member = await me(true);
		const text = commentText(input.name ?? "", input.notes ?? "");
		const requestKey = key(input.key);
		const head = count(input.head),
			revision = count(input.revision);
		const fingerprint = await digest(["checkpoint", id, head, revision, text]);
		const replay = async () => {
			const done = await receipt(member, requestKey, fingerprint);
			if (!done) return null;
			const post = await sql("SELECT published FROM tp_posts WHERE id=?", id).first<{
				published: number | null;
			}>();
			return { ...done, published: post?.published ?? null };
		};
		const prior = await replay();
		if (prior) return prior;
		await stateOf(member, id);
		return serialized(id, async () => {
			const settled = await replay();
			if (settled) return settled;
			const state = await stateOf(member, id);
			if (
				state.head !== head ||
				state.revision !== revision ||
				state.base !== state.head
			)
				throw new ArticleError("stale");
			const { assets } = parseArticle(state.fields.body);
			check(
				state.fields.title.trim(),
				"Title is required (240 characters maximum)",
			);
			if (sameFields(state.fields, state.headFields)) {
				if (!text.name) throw new ArticleError("stale", "Nothing new to save");
				await setComment(member, id, state.head, text);
				await sql(
					"INSERT INTO tp_requests VALUES(?,'',?,?,?,?) ON CONFLICT DO NOTHING",
					member,
					requestKey,
					fingerprint,
					id,
					state.head,
				).run();
				return { id, version: state.head, published: state.published };
			}
			const saved = await submit(
				env,
				{
					post: id,
					kind: "save",
					member,
					client: "",
					key: requestKey,
					fingerprint,
					head,
					fields: state.fields,
					assets: JSON.stringify(assets),
					live: false,
					...text,
					revision,
				},
				saving,
			);
			return { ...saved, published: state.published };
		});
	}
	async function setComment(
		member: string,
		id: string,
		version: number,
		text: { name: string; notes: string },
	) {
		const target = `FROM tp_versions v JOIN tp_posts p ON p.id=v.post
 WHERE v.post=?2 AND v.version=?3 AND ${editor} AND EXISTS(${active})`;
		const [changed] = await db.batch([
			sql(`SELECT 1 ${target}`, member, id, version),
			// A trigger tells every editor but the author of the version, so also a co-editor who comments
			// on it. This row keeps the place of that notice while the comment is stored.
			sql(
				`INSERT OR IGNORE INTO tp_inbox(member,kind,post,actor,subject)
 SELECT ?1,'checkpoint',p.id,?1,CAST(v.seq AS TEXT) ${target}`,
				member,
				id,
				version,
			),
			text.name
				? sql(
						`INSERT INTO tp_checkpoints(revision,name,notes,kind) SELECT v.seq,?4,?5,'named' ${target}
 ON CONFLICT(revision) DO UPDATE SET name=excluded.name,notes=excluded.notes,kind='named'`,
						member,
						id,
						version,
						text.name,
						text.notes,
					)
				: sql(
						`DELETE FROM tp_checkpoints WHERE revision IN (SELECT v.seq ${target})`,
						member,
						id,
						version,
					),
			sql(
				`DELETE FROM tp_inbox WHERE member=?1 AND actor=?1 AND kind='checkpoint'
 AND subject=(SELECT CAST(seq AS TEXT) FROM tp_versions WHERE post=?2 AND version=?3)`,
				member,
				id,
				version,
			),
		]);
		if (!changed.results.length) deny();
	}
	/** Adds, changes or removes what History says about a version. The commit keeps its message. */
	async function annotate(id: string, input: { version: unknown; name: unknown; notes?: unknown }) {
		const member = await me(true);
		const version = count(input.version);
		await setComment(member, id, version, commentText(input.name, input.notes ?? ""));
		return { id, version };
	}
	/** Removes a post that was never saved, with its draft. */
	async function discard(id: string) {
		const member = await me(true);
		const state = await stateOf(member, id);
		if (state.head > 0) throw new ArticleError("stale");
		await settle(env, id, saving);
		const unsaved = `(SELECT id FROM tp_posts p WHERE p.id=?2 AND p.owner=?1 AND p.head=0
 AND NOT EXISTS(SELECT 1 FROM tp_pending WHERE post=p.id))`;
		const results = await db.batch(
			[
				`INSERT OR IGNORE INTO tp_trash(kind,name) SELECT 'repository',repository_key||'/'||generation
 FROM tp_repositories WHERE post IN ${unsaved}`,
				...[
					"tp_draft_requests",
					"tp_drafts",
					"tp_saves",
					"tp_editors",
					"tp_editor_changes",
					"tp_sharing",
					"tp_repositories",
				].map((table) => `DELETE FROM ${table} WHERE post IN ${unsaved}`),
				`DELETE FROM tp_posts WHERE id IN ${unsaved}`,
			].map((step) => sql(step, member, id)),
		);
		if (!results.at(-1)?.meta.changes) throw new ArticleError("stale");
		return { id };
	}
	function translate(error: unknown) {
		if (error instanceof ArticleError) return error;
		const message = String(error);
		if (/stale revision|UNIQUE constraint failed/.test(message))
			return new ArticleError("stale");
		if (/invalid asset/.test(message)) return unusableImage();
		if (/unavailable|FOREIGN KEY/.test(message))
			return new ArticleError("unavailable");
		return error;
	}
	/**
	 * Shows the newest saved version to the team. `head` is the version that the
	 * member sees. It never makes a version, so unsaved changes have to be saved first.
	 * With `published`, the version that a page shows as published, it only updates:
	 * a post that was moved to draft meanwhile stays a draft.
	 */
	async function publish(
		id: string,
		input: { head: number; key: unknown; published?: number | null },
	) {
		const member = await me(true);
		const requestKey = key(input.key);
		const head = count(input.head);
		const fingerprint = await digest(["publish", id, head]);
		const prior = await receipt(member, requestKey, fingerprint);
		if (prior) return prior;
		const state = await stateOf(member, id);
		if (!sameFields(state.fields, state.headFields))
			throw new ArticleError("unsaved", "Save your changes first");
		if (state.head !== head) throw new ArticleError("stale");
		if (state.published === head)
			throw new ArticleError("stale", "The published version already matches");
		const live = input.published != null;
		if (live && state.published === null) throw new ArticleError("stale");
		const published =
			"EXISTS(SELECT 1 FROM tp_posts WHERE id=?1 AND published=?2)";
		try {
			await db.batch([
				sql(
					`UPDATE tp_posts SET published=head WHERE id=?2 AND head=?3 AND (?4=0 OR published IS NOT NULL)
 AND ${editor.replaceAll("p.", "tp_posts.")} AND EXISTS(${active})`,
					member,
					id,
					head,
					Number(live),
				),
				sql(
					`INSERT INTO tp_publications(post,actor,action,version) SELECT ?1,?3,'publish',?2 WHERE ${published}
 AND NOT EXISTS(SELECT 1 FROM tp_publications WHERE post=?1 AND action='publish' AND version=?2
   AND seq=(SELECT max(seq) FROM tp_publications WHERE post=?1))`,
					id,
					head,
					member,
				),
				sql(
					`INSERT INTO tp_requests SELECT ?3,'',?4,?5,?1,?2 WHERE ${published}`,
					id,
					head,
					member,
					requestKey,
					fingerprint,
				),
			]);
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
			await stateOf(member, id);
			throw new ArticleError("stale");
		}
		return { id };
	}
	async function posts(filter: PostFilter = "all", cursor = "") {
		const member = await me();
		check(["all", "drafts", "published"].includes(filter), "Invalid filter");
		check(!cursor || /^[1-9]\d{0,15}$/.test(cursor), "Invalid cursor");
		const scope = `FROM tp_posts p LEFT JOIN tp_drafts d ON d.post=p.id AND d.member=?1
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
				`SELECT p.rowid position,p.id,p.owner,${orphaned} orphaned,coalesce(d.title,h.title) title,coalesce(d.topic,h.topic,'') topic,p.head,p.published,
 coalesce(d.updated,h.recorded) updated,
 (v.post IS NOT NULL AND NOT (v.title=coalesce(d.title,h.title) AND v.summary=coalesce(d.summary,h.summary)
   AND v.topic=coalesce(d.topic,h.topic) AND v.body=coalesce(d.body,h.body))) changed,
 (SELECT count(*) FROM tp_comments c WHERE c.post=p.id) comments,
 EXISTS(SELECT 1 FROM tp_editors WHERE post=p.id AND member!=p.owner) shared,coalesce(d.assets,h.assets)!='[]' pictures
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
		await stateOf(member, id);
		const [versions, publications] = await db.batch<Record<string, string | number | null>>([
			sql(
				`SELECT v.version,v.actor,u.name,v.recorded,v.edits,c.name label,c.notes
 FROM tp_versions v JOIN user u ON u.id=v.actor LEFT JOIN tp_checkpoints c ON c.revision=v.seq AND c.kind='named'
 WHERE v.post=?2 AND EXISTS(${active})
 AND NOT EXISTS(SELECT 1 FROM tp_sharing s WHERE s.post=v.post AND s.expected=v.version-1) ORDER BY v.version DESC`,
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
		await describeOlder(id, versions.results);
		const entries: TimelineEntry[] = [
			...versions.results.map((v) => ({
				kind: "version" as const,
				at: v.recorded as number,
				actor: v.actor as string,
				name: v.name as string,
				version: v.version as number,
				comment: (v.label as string | null) ?? "",
				notes: (v.notes as string | null) ?? "",
				edits: v.edits ? (JSON.parse(v.edits as string) as Edits) : null,
			})),
			...publications.results.map((t) => ({
				kind: t.action as "publish" | "withdraw",
				at: t.recorded as number,
				actor: t.actor as string,
				name: t.name as string,
				version: t.version as number | null,
				comment: "",
				notes: "",
				edits: null,
			})),
		];
		return entries.sort((a, b) => b.at - a.at);
	}
	/** Works out what versions from before release 0.19 changed, a few at a time, and keeps it. */
	async function describeOlder(id: string, versions: Record<string, string | number | null>[]) {
		const missing = versions.filter((v) => v.edits === null).slice(0, 20);
		if (!missing.length) return;
		const { results } = await sql(
			`SELECT version,title,summary,topic,body,in_git FROM tp_versions WHERE post=?1
 AND version IN (SELECT value FROM json_each(?2) UNION SELECT value-1 FROM json_each(?2))`,
			id,
			JSON.stringify(missing.map((v) => v.version)),
		).all<StoredText>();
		const known = await fillTexts(env, id, results).then(
			() => true,
			() => false,
		);
		// Without an answer from Git, History works and says less.
		if (!known) return;
		const texts = new Map(results.map((row) => [row.version, row]));
		const until = Date.now() + 200;
		const updates = [];
		for (const entry of missing) {
			const version = entry.version as number;
			const after = texts.get(version);
			if (!after || Date.now() > until) break;
			entry.edits = describeEdits(texts.get(version - 1) ?? null, after);
			updates.push(
				sql("UPDATE tp_versions SET edits=? WHERE post=? AND version=?", entry.edits, id, version),
			);
		}
		if (updates.length) await db.batch(updates);
	}
	/** The text of a saved version. */
	async function snapshotOf(id: string, ref: { version: number }): Promise<Fields> {
		await draft(id);
		const row = await sql(
			"SELECT version,title,summary,topic,body,in_git FROM tp_versions WHERE post=? AND version=?",
			id,
			count(ref.version),
		).first<StoredText>();
		if (!row) throw new ArticleError("unavailable", "This version doesn’t exist");
		await fillTexts(env, id, [row]);
		const { title, summary, topic, body } = row;
		return { title, summary, topic, body };
	}
	/** The newest comments in the order they were written. Part 2 has those before them. */
	async function comments(id: string, part = 1) {
		const member = await me();
		return (
			await sql(
				`SELECT c.id,c.author,u.name,CASE WHEN m.role!='revoked' THEN m.avatar END avatar,c.body,c.recorded,c.author=p.owner isOwner,
 (SELECT count(*) FROM tp_comments WHERE post=?2) total,CASE WHEN c.author=?1 THEN c.request_key END key
 FROM tp_comments c JOIN tp_posts p ON p.id=c.post AND p.published IS NOT NULL
 JOIN user u ON u.id=c.author JOIN tp_members m ON m.id=c.author
 WHERE c.post=?2 AND EXISTS(${active}) ORDER BY c.recorded DESC,c.rowid DESC LIMIT ${commentPart} OFFSET ?3`,
				member,
				id,
				(part - 1) * commentPart,
			).all<Comment>()
		).results.reverse();
	}
	async function comment(id: string, input: { body: unknown; key: unknown }) {
		const member = await me(true);
		const requestKey = key(input.key);
		check(typeof input.body === "string", "Write a comment");
		// The database counts only up to a zero character.
		const body = input.body.replace(/\r\n?/g, "\n").replaceAll("\0", "");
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
	/** Deletes a comment and the notices about it. Administrators can delete anybody's. */
	async function uncomment(id: string) {
		const member = await me(true);
		const deletable = `SELECT 1 FROM tp_comments WHERE id=?2 AND EXISTS(${active})
 AND (author=?1 OR EXISTS(SELECT 1 FROM tp_members WHERE id=?1 AND role='admin'))`;
		await db.batch(
			[
				`INSERT INTO tp_audit(actor,subject,event) SELECT ?1,author,'comment' FROM tp_comments
 WHERE id=?2 AND author!=?1 AND EXISTS(${deletable})`,
				`DELETE FROM tp_inbox WHERE kind='comment' AND subject=?2 AND EXISTS(${deletable})`,
				`DELETE FROM tp_comments WHERE id=?2 AND EXISTS(${deletable})`,
			].map((step) => sql(step, member, id)),
		);
		// A second click finds the comment gone.
		if (await sql("SELECT 1 FROM tp_comments WHERE id=?", id).first()) deny();
	}
	const visible = `FROM tp_inbox n JOIN tp_posts p ON p.id=n.post
 WHERE n.member=?1 AND EXISTS(${active}) AND (${editor} OR (n.kind='comment' AND p.published IS NOT NULL))`;
	const unreadCount = (member: string) =>
		sql(`SELECT count(*) unread ${visible} AND n.seen IS NULL`, member);
	async function notices(unread = false, cursor = "") {
		const member = await me();
		check(!cursor || /^[1-9]\d{0,15}$/.test(cursor), "Invalid cursor");
		const [rows, total] = await db.batch([
			sql(
				`SELECT n.id,n.kind,n.post,coalesce((SELECT title FROM tp_versions v WHERE v.post=p.id AND v.version=coalesce(p.published,p.head)),'') title,
 n.actor,(SELECT name FROM user WHERE id=n.actor) name,n.subject,n.recorded,n.seen ${visible}
 ${unread ? "AND n.seen IS NULL" : ""} AND n.id<?2 ORDER BY n.id DESC LIMIT 31`,
				member,
				cursor ? Number(cursor) : Number.MAX_SAFE_INTEGER,
			),
			unreadCount(member),
		]);
		const items = (rows.results as Notice[]).slice(0, 30);
		return {
			items,
			unread: (total.results[0] as { unread: number }).unread,
			next: rows.results.length > 30 ? String(items[29].id) : null,
		};
	}
	async function unread() {
		const row = await unreadCount(await me()).first<{ unread: number }>();
		return row?.unread ?? 0;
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
		annotate,
		discard,
		posts,
		timeline,
		snapshotOf,
		comments,
		comment,
		uncomment,
		notices,
		unread,
		markRead,
	};
}
