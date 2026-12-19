import type { Bindings } from "./auth.js";
import { ArticleError } from "./content.js";

/**
 * Capture side of the optional Git checkpoint history (docs/git-history-design.md).
 * The serialization below must stay byte-compatible with `canonicalJson`,
 * `sha256Hex` and `SnapshotManifestV1` of @takazudo/zudo-artifacts-store, whose
 * delivery runner re-verifies `snapshotDigest`; the conformance vectors in
 * tests/git-capture.test.mjs pin it until the runtime imports that package.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type CaptureKind = "named" | "publish" | "agent" | "version";
export interface CaptureInput {
	post: string;
	version: number;
	actor: string;
	fields: { title: string; summary: string; topic: string; body: string };
	assets: readonly string[];
	kind: CaptureKind;
	name?: string;
	notes?: string;
	/** Seconds since the epoch; fixed into the commit signature. */
	time?: number;
}
type Statement = ReturnType<Bindings["DB"]["prepare"]>;
interface AssetObject {
	arrayBuffer(): Promise<ArrayBuffer>;
}
interface AssetReader {
	get(key: string): Promise<AssetObject | null>;
}

export const ARTICLE_PATH = "article.md";
export const OWNERSHIP_SCOPE = "installation";

export function canonicalJson(value: Json): string {
	if (value === null || typeof value === "boolean") return JSON.stringify(value);
	if (typeof value === "number") {
		if (!Number.isSafeInteger(value))
			throw new TypeError("canonical-json-non-integer");
		return JSON.stringify(value);
	}
	if (typeof value === "string") {
		if (!(value as unknown as { isWellFormed(): boolean }).isWellFormed())
			throw new TypeError("canonical-json-ill-formed-string");
		return JSON.stringify(value);
	}
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	const keys = Object.keys(value).sort();
	return `{${keys.map((key) => `${canonicalJson(key)}:${canonicalJson(value[key] as Json)}`).join(",")}}`;
}

const hex = (bytes: ArrayBuffer) =>
	Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join(
		"",
	);
const encoder = new TextEncoder();

export async function sha256Hex(data: Uint8Array | string) {
	const bytes = typeof data === "string" ? encoder.encode(data) : data;
	return hex(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
}

async function hmacHex(salt: string, message: string) {
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(salt),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

/** Opaque repository name: unlinkable to the post id and to other installations. */
export async function repositoryKeyFor(salt: string, post: string) {
	return "tp-" + (await hmacHex(salt, "post:" + post)).slice(0, 32);
}

/**
 * Pseudonymous Git identity keyed by the post's own random key (kept across
 * repository generations), so one member is unlinkable between posts. Names,
 * emails and avatars stay in D1.
 */
export async function memberAddress(actorKey: string, member: string) {
	return "m-" + (await hmacHex(actorKey, "member:" + member)).slice(0, 32) + "@members.invalid";
}

/** The committed article: JSON strings are valid YAML double-quoted scalars. */
export function renderArticle(fields: CaptureInput["fields"]) {
	const body = fields.body.endsWith("\n") ? fields.body : fields.body + "\n";
	return (
		"---\n" +
		`title: ${JSON.stringify(fields.title)}\n` +
		`summary: ${JSON.stringify(fields.summary)}\n` +
		`topic: ${JSON.stringify(fields.topic)}\n` +
		"---\n" +
		body
	);
}

export function commitMessage(input: CaptureInput) {
	const subject =
		input.kind === "named" || input.kind === "publish"
			? (input.name ?? "").trim()
			: `Version ${input.version}`;
	const notes = (input.notes ?? "").trim();
	return notes ? `${subject}\n\n${notes}` : subject;
}

export interface AssetHash {
	id: string;
	bytes: number;
	sha256: string;
}

export async function snapshotManifest(
	fields: CaptureInput["fields"],
	assets: readonly AssetHash[],
) {
	const article = encoder.encode(renderArticle(fields));
	return {
		schema: "zudo-artifacts-store/snapshot",
		version: 1,
		files: [
			{
				path: ARTICLE_PATH,
				mode: "100644",
				byteLength: article.byteLength,
				sha256: await sha256Hex(article),
			},
		],
		assets: {
			schema: "zudo-artifacts-store/asset-manifest",
			version: 1,
			assets: [...assets]
				.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
				.map((a) => ({
					id: a.id,
					path: `assets/${a.id}.png`,
					byteLength: a.bytes,
					sha256: a.sha256,
					mediaType: "image/png",
				})),
		},
	} satisfies Json;
}

/**
 * Statements that capture a delivery intent for a new version, to be placed
 * BEFORE the version insert in the same D1 batch. Returns no statements when
 * the post is not opted in. A post opted in after this read makes the batch
 * fail with `missing delivery intent`, which callers report as `stale`.
 */
export async function captureStatements(
	env: Bindings,
	input: CaptureInput,
): Promise<Statement[]> {
	const db = env.DB;
	const repo = await db
		.prepare(
			"SELECT repository_key,generation,actor_key FROM tp_git_repos WHERE post=? AND state='active'",
		)
		.bind(input.post)
		.first<{ repository_key: string; generation: number; actor_key: string }>()
		.catch((error: unknown) => {
			// Before 0009 is applied nothing can be opted in, so capture is inert.
			if (/no such table: tp_git_/.test(String(error))) return null;
			throw error;
		});
	if (!repo) return [];
	const ids = [...new Set(input.assets)];
	const rows = ids.length
		? ((
				await db
					.prepare(
						`SELECT a.id,a.bytes,h.sha256 FROM tp_assets a LEFT JOIN tp_asset_hashes h ON h.asset=a.id
 WHERE a.id IN (SELECT value FROM json_each(?))`,
					)
					.bind(JSON.stringify(ids))
					.all<{ id: string; bytes: number; sha256: string | null }>()
			).results ?? [])
		: [];
	const statements: Statement[] = [];
	const hashes: AssetHash[] = [];
	const reader = env.MEDIA as unknown as AssetReader;
	for (const row of rows) {
		let sha256 = row.sha256;
		if (!sha256) {
			// Article objects are written once under a fresh id, so hashing late is sound.
			const object = await reader.get("articles/" + row.id);
			if (!object) throw new ArticleError("unavailable");
			const data = new Uint8Array(await object.arrayBuffer());
			if (data.byteLength !== row.bytes) throw new ArticleError("unavailable");
			sha256 = await sha256Hex(data);
			statements.push(
				db
					.prepare(
						"INSERT INTO tp_asset_hashes(asset,sha256) VALUES(?,?) ON CONFLICT(asset) DO NOTHING",
					)
					.bind(row.id, sha256),
			);
		}
		hashes.push({ id: row.id, bytes: row.bytes, sha256 });
	}
	const manifest = await snapshotManifest(input.fields, hashes);
	const manifestText = canonicalJson(manifest);
	const digest = await sha256Hex(manifestText);
	const time = input.time ?? Math.floor(Date.now() / 1000);
	const signature = canonicalJson({
		name: "Team Posts member",
		email: await memberAddress(repo.actor_key, input.actor),
		timestamp: time,
		timezone: "+0000",
	});
	const trailers = canonicalJson([
		{ key: "Team-Posts-Version", value: String(input.version) },
		{ key: "Team-Posts-Kind", value: input.kind },
	]);
	const { title, summary, topic, body } = input.fields;
	statements.push(
		db
			.prepare(
				`INSERT INTO tp_git_intents(operation_id,post,version,repository_key,generation,sequence,
 ownership_scope,aggregate_id,source_revision,snapshot_ref,snapshot_digest,manifest,author,committer,message,trailers)
 SELECT ?17,?1,?2,r.repository_key,r.generation,?2,
 ?3,?1,?4,?5,?6,?7,?8,?8,?9,?10
 FROM tp_git_repos r WHERE r.post=?1 AND r.state='active' AND r.repository_key=?11 AND r.generation=?12
 AND NOT EXISTS(SELECT 1 FROM tp_versions o WHERE o.post=?1 AND o.version=?2-1
   AND o.title=?13 AND o.summary=?14 AND o.topic=?15 AND o.body=?16)`,
			)
			.bind(
				input.post,
				input.version,
				OWNERSHIP_SCOPE,
				String(input.version),
				`${input.post}:${input.version}`,
				digest,
				manifestText,
				signature,
				commitMessage(input),
				trailers,
				repo.repository_key,
				repo.generation,
				title,
				summary,
				topic,
				body,
				`tp:${repo.repository_key}:${repo.generation}:${input.version}`,
			),
	);
	return statements;
}

export type GitHistoryProblem =
	| "conflict"
	| "repository-capacity"
	| "account-capacity"
	| "failed";
export interface GitHistoryState {
	/** The installation has an Artifacts binding, so posts can be opted in. */
	available: boolean;
	state: "off" | "active" | "paused";
	/** The member owns the post; only the owner opts in, pauses or retries. */
	owner: boolean;
	pending: number;
	/** The first stopped delivery, if any; shown to the owner as a banner. */
	problem: GitHistoryProblem | null;
}
const PROBLEMS = ["conflict", "repository-capacity", "account-capacity", "failed"];
const editorOf =
	"(p.owner=?2 OR EXISTS(SELECT 1 FROM tp_editors e WHERE e.post=p.id AND e.member=?2)) AND EXISTS(SELECT 1 FROM tp_members m WHERE m.id=?2 AND m.role IN ('member','admin'))";
const missingTables = (error: unknown) => {
	if (/no such table: tp_git_/.test(String(error))) return null;
	throw error;
};
export const gitHistoryAvailable = (env: Bindings) =>
	!!env.ARTIFACTS && !!env.ARTIFACTS_NAMESPACE;

/** Git history state of one post for its owner or a co-editor; null for anyone else. */
export async function gitHistoryState(
	env: Bindings,
	member: string,
	post: string,
): Promise<GitHistoryState | null> {
	const row = await env.DB.prepare(
		`SELECT p.owner=?2 owner,r.state,
 (SELECT count(*) FROM tp_git_intents i WHERE i.post=p.id AND i.state IN ('queued','leased','dispatched','unknown','retry-wait')) pending,
 (SELECT i.state FROM tp_git_intents i WHERE i.post=p.id AND i.state IN (SELECT value FROM json_each(?3)) ORDER BY i.version LIMIT 1) problem
 FROM tp_posts p LEFT JOIN tp_git_repos r ON r.post=p.id WHERE p.id=?1 AND ${editorOf}`,
	)
		.bind(post, member, JSON.stringify(PROBLEMS))
		.first<{ owner: number; state: string | null; pending: number; problem: string | null }>()
		.catch(missingTables);
	if (!row) return null;
	return {
		available: gitHistoryAvailable(env),
		state: (row.state as "active" | "paused" | null) ?? "off",
		owner: !!row.owner,
		pending: row.pending,
		problem: (row.problem as GitHistoryProblem | null) ?? null,
	};
}

/**
 * The owner turns Git history on (first time: a new repository identity) or
 * pauses it. Pausing keeps the repository and every queued version; versions
 * saved while paused are not copied. Nothing is ever deleted here.
 */
export async function setGitHistory(
	env: Bindings,
	member: string,
	post: string,
	on: boolean,
) {
	const owned = `EXISTS(SELECT 1 FROM tp_posts p WHERE p.id=?1 AND p.owner=?2) AND EXISTS(SELECT 1 FROM tp_members m WHERE m.id=?2 AND m.role IN ('member','admin'))`;
	if (!on) {
		const done = await env.DB.prepare(
			`UPDATE tp_git_repos SET state='paused' WHERE post=?1 AND ${owned}`,
		)
			.bind(post, member)
			.run();
		if (!done.meta.changes) throw new ArticleError("unavailable");
		return;
	}
	if (!gitHistoryAvailable(env)) throw new ArticleError("invalid");
	const salt = await env.DB.prepare("SELECT salt FROM tp_git_settings")
		.first<{ salt: string }>()
		.then((r) => r?.salt);
	if (!salt) throw new ArticleError("unavailable");
	const done = await env.DB.prepare(
		`INSERT INTO tp_git_repos(post,repository_key,opted_by) SELECT ?1,?3,?2 WHERE ${owned}
 ON CONFLICT(post) DO UPDATE SET state='active'`,
	)
		.bind(post, member, await repositoryKeyFor(salt, post))
		.run();
	if (!done.meta.changes) throw new ArticleError("unavailable");
}

/**
 * Requeues the front of one repository's outstanding queue and every later
 * job in a terminal or `retry-wait` state, stopping at an `unknown` or
 * in-flight job (those wait for reconciliation). Returns the number requeued.
 */
export async function requeueGitDelivery(db: Bindings["DB"], repositoryKey: string) {
	const jobs = (
		await db
			.prepare(
				"SELECT operation_id,state FROM tp_git_intents WHERE repository_key=? AND state!='delivered' ORDER BY generation,sequence",
			)
			.bind(repositoryKey)
			.all<{ operation_id: string; state: string }>()
	).results;
	let count = 0;
	for (const job of jobs) {
		if (["unknown", "leased", "dispatched"].includes(job.state)) break;
		if (job.state === "queued") continue;
		await db
			.prepare(
				"UPDATE tp_git_intents SET state='queued',retry_at=NULL,error_class=NULL,attempts=0 WHERE operation_id=? AND state=?",
			)
			.bind(job.operation_id, job.state)
			.run();
		count += 1;
	}
	return count;
}

/**
 * The owner's explicit retry after a stopped delivery. Returns null without
 * requeuing anything while a conflict or a full repository is outstanding:
 * retrying cannot resolve either.
 */
export async function retryGitHistory(env: Bindings, member: string, post: string) {
	const repo = await env.DB.prepare(
		`SELECT r.repository_key FROM tp_git_repos r JOIN tp_posts p ON p.id=r.post
 WHERE r.post=?1 AND p.owner=?2 AND EXISTS(SELECT 1 FROM tp_members m WHERE m.id=?2 AND m.role IN ('member','admin'))`,
	)
		.bind(post, member)
		.first<{ repository_key: string }>();
	if (!repo) throw new ArticleError("unavailable");
	const blocked = await env.DB.prepare(
		"SELECT 1 FROM tp_git_intents WHERE repository_key=? AND state IN ('conflict','repository-capacity') LIMIT 1",
	)
		.bind(repo.repository_key)
		.first();
	if (blocked) return null;
	return requeueGitDelivery(env.DB, repo.repository_key);
}
