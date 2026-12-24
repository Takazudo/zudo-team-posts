// Git history delivery for opted-in posts. This entry imports the optional
// peer @takazudo/zudo-artifacts-store; the rest of the runtime never loads it.
import {
	type ArtifactsBinding,
	type ArtifactsErrorClass,
	type AssetEntry,
	createBindingObjectReader,
	createSmartHttpTransport,
	createZipExport,
	type DeliveryIntent,
	type DeliveryLease,
	type DeliveryReceipt,
	type DeliverySliceReport,
	type DeliveryStore,
	type DestinationResolver,
	ensureRepository,
	generationRepositoryName,
	isRetryableClass,
	issueToken,
	repositoryPresence,
	requestRepositoryDeletion,
	nextDeliveryState,
	type ReconciliationVerdict,
	runDeliverySlice,
	type SnapshotLoader,
	type SnapshotManifestV1,
	type UnknownDelivery,
} from "@takazudo/zudo-artifacts-store";
import type { Bindings, Identity } from "./auth.js";
import { ARTICLE_PATH, renderArticle, requeueGitDelivery } from "./githistory.js";
import { enter } from "./closing.js";
import { report } from "./report.js";
import { withMember } from "./server.js";

export interface GitHistoryBindings extends Bindings {
	/** The Artifacts Workers binding. Without it delivery reports `disabled`. */
	ARTIFACTS?: ArtifactsBinding;
	/** The Artifacts namespace the binding writes to. */
	ARTIFACTS_NAMESPACE?: string;
}
type Db = Bindings["DB"];
type Statement = ReturnType<Db["prepare"]>;
type Row = Record<string, unknown>;
interface IntentRow extends Row {
	operation_id: string;
	repository_key: string;
	generation: number;
	sequence: number;
	state: string;
	retry_at: number | null;
}
interface RepoRow extends Row {
	repository_key: string;
	generation: number;
	state: string;
	head: string | null;
	lease_token: string | null;
	lease_expires: number | null;
}

const ORDER = "ORDER BY generation, sequence";

function intentFromRow(row: Row): DeliveryIntent {
	return {
		operationId: row.operation_id as string,
		repositoryKey: row.repository_key as string,
		destinationGeneration: row.generation as number,
		sequence: row.sequence as number,
		ownershipScope: row.ownership_scope as string,
		aggregateId: row.aggregate_id as string,
		sourceRevision: row.source_revision as string,
		snapshotRef: row.snapshot_ref as string,
		snapshotDigest: row.snapshot_digest as string,
		author: JSON.parse(row.author as string),
		committer: JSON.parse(row.committer as string),
		message: row.message as string,
		trailers: JSON.parse(row.trailers as string),
	} as DeliveryIntent;
}

/**
 * The DeliveryStore port on the 0009 tables. One lease per repository lives on
 * tp_git_repos; leased intents carry the same token. Every write is guarded on
 * that token, and `finish` moves the head only from the expected head.
 */
export function gitDeliveryStore(db: Db): DeliveryStore {
	const q = (sql: string, ...args: unknown[]): Statement =>
		db.prepare(sql).bind(...args);
	const all = async <T extends Row>(sql: string, ...args: unknown[]) =>
		(await q(sql, ...args).all<T>()).results;
	const repo = (key: string) =>
		q("SELECT * FROM tp_git_repos WHERE repository_key=?", key).first<RepoRow>();
	const outstanding = (key: string) =>
		all<IntentRow>(
			`SELECT * FROM tp_git_intents WHERE repository_key=? AND state!='delivered' ${ORDER}`,
			key,
		);
	const leasedOps = (token: string) =>
		all<IntentRow>(`SELECT * FROM tp_git_intents WHERE lease_token=? ${ORDER}`, token);
	const holds = async (lease: DeliveryLease) => {
		const r = await repo(lease.repositoryKey);
		return r && r.lease_token === lease.token ? r : null;
	};
	const endLease = (key: string, token: string) =>
		q(
			"UPDATE tp_git_repos SET lease_token=NULL,lease_expires=NULL WHERE repository_key=? AND lease_token=?",
			key,
			token,
		);
	async function expire(key: string, now: number) {
		const r = await repo(key);
		if (!r?.lease_token || (r.lease_expires ?? 0) > now) return;
		await db.batch([
			q(
				"UPDATE tp_git_intents SET state='queued',lease_token=NULL WHERE lease_token=? AND state='leased'",
				r.lease_token,
			),
			q(
				"UPDATE tp_git_intents SET state='unknown',lease_token=NULL WHERE lease_token=? AND state='dispatched'",
				r.lease_token,
			),
			endLease(key, r.lease_token),
		]);
	}
	async function expireAll(now: number) {
		for (const r of await all<RepoRow>(
			"SELECT repository_key FROM tp_git_repos WHERE lease_token IS NOT NULL AND lease_expires<=?",
			now,
		))
			await expire(r.repository_key, now);
	}

	return {
		async claim(key, now, leaseMs, maxIntents) {
			await expire(key, now);
			const r = await repo(key);
			if (r?.state !== "active" || r.lease_token) return null;
			const prefix: IntentRow[] = [];
			for (const job of await outstanding(key)) {
				if (job.state === "retry-wait" && job.retry_at !== null && job.retry_at <= now) {
					await q(
						"UPDATE tp_git_intents SET state='queued' WHERE operation_id=? AND state='retry-wait'",
						job.operation_id,
					).run();
					job.state = "queued";
				}
				if (job.state !== "queued" || prefix.length >= maxIntents) break;
				prefix.push(job);
			}
			if (prefix.length === 0) return null;
			const token = crypto.randomUUID();
			const got = await q(
				"UPDATE tp_git_repos SET lease_token=?,lease_expires=? WHERE repository_key=? AND lease_token IS NULL AND state='active'",
				token,
				now + leaseMs,
				key,
			).run();
			if (!got.meta.changes) return null;
			const ids = JSON.stringify(prefix.map((j) => j.operation_id));
			const [marked] = await db.batch([
				q(
					"UPDATE tp_git_intents SET state='leased',lease_token=?,attempts=attempts+1 WHERE operation_id IN (SELECT value FROM json_each(?)) AND state='queued'",
					token,
					ids,
				),
			]);
			if (marked.meta.changes !== prefix.length) {
				await db.batch([
					q(
						"UPDATE tp_git_intents SET state='queued',lease_token=NULL,attempts=max(0,attempts-1) WHERE lease_token=?",
						token,
					),
					endLease(key, token),
				]);
				return null;
			}
			const front = await q(
				"SELECT attempts FROM tp_git_intents WHERE operation_id=?",
				prefix[0].operation_id,
			).first<{ attempts: number }>();
			return {
				repositoryKey: key,
				token,
				expiresAt: now + leaseMs,
				expectedHead: r.head ?? null,
				intents: prefix.map(intentFromRow),
				attempt: front?.attempts ?? 1,
			};
		},

		// A released intent was never sent, so the claim does not count as an attempt.
		async release(lease, keep) {
			if (!(await holds(lease))) return false;
			const ops = await leasedOps(lease.token);
			if (!Number.isSafeInteger(keep) || keep < 0 || keep > ops.length) return false;
			if (ops.some((o) => o.state !== "leased")) return false;
			const tail = JSON.stringify(ops.slice(keep).map((o) => o.operation_id));
			await db.batch([
				q(
					"UPDATE tp_git_intents SET state='queued',lease_token=NULL,attempts=max(0,attempts-1) WHERE operation_id IN (SELECT value FROM json_each(?)) AND lease_token=? AND state='leased'",
					tail,
					lease.token,
				),
				...(keep === 0 ? [endLease(lease.repositoryKey, lease.token)] : []),
			]);
			return true;
		},

		async markDispatched(lease) {
			if (!(await holds(lease))) return false;
			await q(
				"UPDATE tp_git_intents SET state='dispatched' WHERE lease_token=? AND state='leased'",
				lease.token,
			).run();
			return true;
		},

		async finish(lease, receipts: DeliveryReceipt[]) {
			const r = await holds(lease);
			if (!r || (r.head ?? null) !== lease.expectedHead) return false;
			const ops = await leasedOps(lease.token);
			if (
				receipts.length === 0 ||
				receipts.length !== ops.length ||
				receipts.some((x, i) => x.operationId !== ops[i].operation_id)
			)
				return false;
			const last = receipts[receipts.length - 1].commit;
			const [moved] = await db.batch([
				q(
					"UPDATE tp_git_repos SET head=?,head_sequence=?,lease_token=NULL,lease_expires=NULL WHERE repository_key=? AND lease_token=? AND head IS ?",
					last,
					ops[ops.length - 1].sequence,
					lease.repositoryKey,
					lease.token,
					lease.expectedHead,
				),
				...receipts.map((x) =>
					q(
						"UPDATE tp_git_intents SET state='delivered',commit_oid=?,tree_oid=?,parent_oid=?,recovered=?,lease_token=NULL WHERE operation_id=? AND lease_token=? AND state='dispatched' AND EXISTS(SELECT 1 FROM tp_git_repos WHERE repository_key=? AND head=?)",
						x.commit,
						x.tree,
						x.parent,
						x.recovered ? 1 : 0,
						x.operationId,
						lease.token,
						lease.repositoryKey,
						last,
					),
				),
			]);
			return moved.meta.changes === 1;
		},

		async markUnknown(lease) {
			if (!(await holds(lease))) return false;
			await db.batch([
				q(
					"UPDATE tp_git_intents SET state='unknown',lease_token=NULL WHERE lease_token=? AND state='dispatched'",
					lease.token,
				),
				q(
					"UPDATE tp_git_intents SET state='queued',lease_token=NULL WHERE lease_token=? AND state='leased'",
					lease.token,
				),
				endLease(lease.repositoryKey, lease.token),
			]);
			return true;
		},

		async fail(lease, errorClass: ArtifactsErrorClass, retryAt: number | null) {
			if (!(await holds(lease))) return false;
			if (isRetryableClass(errorClass) !== (retryAt !== null))
				throw new TypeError("retry-at-required-for-retryable-only");
			const ops = await leasedOps(lease.token);
			await db.batch([
				...ops.map((o) => {
					const next = nextDeliveryState(o.state as never, {
						type: "refused",
						errorClass,
					});
					if (!next) throw new Error(`illegal-transition:${o.state}:refused`);
					return q(
						"UPDATE tp_git_intents SET state=?,error_class=?,retry_at=?,lease_token=NULL WHERE operation_id=? AND lease_token=?",
						next,
						errorClass,
						retryAt,
						o.operation_id,
						lease.token,
					);
				}),
				endLease(lease.repositoryKey, lease.token),
			]);
			return true;
		},

		async due(now, limit) {
			await expireAll(now);
			const fronts = await all<IntentRow>(
				`SELECT i.repository_key,i.state,i.retry_at,i.sequence FROM tp_git_intents i
 JOIN tp_git_repos r ON r.repository_key=i.repository_key
 WHERE NOT EXISTS(SELECT 1 FROM tp_closure)
 AND r.lease_token IS NULL AND r.state='active' AND i.state!='delivered' AND NOT EXISTS(
  SELECT 1 FROM tp_git_intents o WHERE o.repository_key=i.repository_key AND o.state!='delivered'
  AND (o.generation<i.generation OR (o.generation=i.generation AND o.sequence<i.sequence)))
 ORDER BY i.sequence, i.repository_key`,
			);
			return fronts
				.filter(
					(f) =>
						f.state === "queued" ||
						(f.state === "retry-wait" && f.retry_at !== null && f.retry_at <= now),
				)
				.slice(0, limit)
				.map((f) => f.repository_key);
		},

		async needsReconciliation(now, limit) {
			await expireAll(now);
			const result: UnknownDelivery[] = [];
			for (const { repository_key: key, head } of await all<RepoRow>(
				`SELECT DISTINCT r.repository_key,r.head FROM tp_git_repos r
 JOIN tp_git_intents i ON i.repository_key=r.repository_key AND i.state='unknown'
 WHERE NOT EXISTS(SELECT 1 FROM tp_closure)`,
			)) {
				const intents: DeliveryIntent[] = [];
				for (const job of await outstanding(key)) {
					if (job.state !== "unknown") break;
					intents.push(intentFromRow(job));
				}
				if (intents.length)
					result.push({ repositoryKey: key, expectedHead: head ?? null, intents });
			}
			return result
				.sort((a, b) => a.intents[0].sequence - b.intents[0].sequence)
				.slice(0, limit);
		},

		async resolveUnknown(unknown, verdict: ReconciliationVerdict) {
			const r = await repo(unknown.repositoryKey);
			const ids = unknown.intents.map((i) => i.operationId);
			const front = (await outstanding(unknown.repositoryKey)).slice(0, ids.length);
			if (
				!r ||
				r.lease_token ||
				(r.head ?? null) !== unknown.expectedHead ||
				front.length !== ids.length ||
				front.some((o, i) => o.operation_id !== ids[i] || o.state !== "unknown")
			)
				return false;
			const guard =
				"AND state='unknown' AND EXISTS(SELECT 1 FROM tp_git_repos WHERE repository_key=? AND head IS ? AND lease_token IS NULL)";
			const scope = [unknown.repositoryKey, unknown.expectedHead] as const;
			if (verdict.verdict === "present") {
				const { receipts } = verdict;
				if (
					receipts.length !== ids.length ||
					receipts.some((x, i) => x.operationId !== ids[i] || !x.recovered)
				)
					return false;
				const last = receipts[receipts.length - 1].commit;
				const [first] = await db.batch([
					...receipts.map((x) =>
						q(
							`UPDATE tp_git_intents SET state='delivered',commit_oid=?,tree_oid=?,parent_oid=?,recovered=1 WHERE operation_id=? ${guard}`,
							x.commit,
							x.tree,
							x.parent,
							x.operationId,
							...scope,
						),
					),
					q(
						"UPDATE tp_git_repos SET head=?,head_sequence=? WHERE repository_key=? AND head IS ? AND lease_token IS NULL",
						last,
						unknown.intents[unknown.intents.length - 1].sequence,
						...scope,
					),
				]);
				return first.meta.changes === 1;
			}
			if (verdict.verdict === "absent") {
				if ((verdict.observedHead ?? null) !== unknown.expectedHead) return false;
				await db.batch(
					ids.map((id) =>
						q(
							`UPDATE tp_git_intents SET state='retry-wait',retry_at=? WHERE operation_id=? ${guard}`,
							verdict.retryAt,
							id,
							...scope,
						),
					),
				);
				return true;
			}
			await db.batch(
				ids.map((id) =>
					q(
						`UPDATE tp_git_intents SET state='conflict',error_class='destination-conflict' WHERE operation_id=? ${guard}`,
						id,
						...scope,
					),
				),
			);
			return true;
		},

		operatorRetry: (key) => requeueGitDelivery(db, key),
	};
}

/** Loads a captured snapshot from immutable rows only: the intent's manifest and its version. */
export function gitSnapshots(db: Db): SnapshotLoader {
	return {
		async load(intent) {
			const row = await db
				.prepare(
					`SELECT i.manifest,v.title,v.summary,v.topic,v.body FROM tp_git_intents i
 JOIN tp_versions v ON v.post=i.post AND v.version=i.version WHERE i.operation_id=?`,
				)
				.bind(intent.operationId)
				.first<{ manifest: string; title: string; summary: string; topic: string; body: string }>();
			if (!row) throw new Error("snapshot-missing");
			const article = new TextEncoder().encode(renderArticle(row));
			return {
				manifest: JSON.parse(row.manifest) as SnapshotManifestV1,
				files: {
					async read(file) {
						if (file.path !== ARTICLE_PATH) throw new Error("unknown-file");
						return article;
					},
				},
			};
		},
	};
}

const WRITE_TTL_SECONDS = 300;
// Each read token is a billed provider operation, so minting is limited per member and repository.
export const TOKEN_WINDOW_SECONDS = 600;
export const TOKENS_PER_WINDOW = 5;

async function admitTokenMint(db: Db, member: string, repositoryKey: string) {
	const now = Math.floor(Date.now() / 1000);
	const [, admitted] = await db.batch([
		db
			.prepare("DELETE FROM tp_git_tokens WHERE member=? AND minted<=?")
			.bind(member, now - TOKEN_WINDOW_SECONDS),
		db
			.prepare(
				`INSERT INTO tp_git_tokens(member,repository_key,minted) SELECT ?1,?2,?3
 WHERE (SELECT count(*) FROM tp_git_tokens WHERE member=?1 AND repository_key=?2 AND minted>?4)<?5`,
			)
			.bind(member, repositoryKey, now, now - TOKEN_WINDOW_SECONDS, TOKENS_PER_WINDOW),
	]);
	return admitted.meta.changes === 1;
}
const READ_TTL_SECONDS = 900;

async function readRemote(binding: ArtifactsBinding, name: string) {
	if ((await repositoryPresence(binding, name)) === "absent") return null;
	// Present, so this reads the existing repository's info and creates nothing.
	return (await ensureRepository(binding, name)).remote;
}

function repositoryName(key: string, generation: number) {
	const scope = /^tp-([0-9a-f]{32})$/.exec(key);
	if (!scope) throw new TypeError("invalid-repository-key");
	return generationRepositoryName("tp", scope[1], generation);
}

/** Resolves each opted-in post's repository; null (disabled) without the binding. */
export function gitDestinations(env: GitHistoryBindings): DestinationResolver {
	return {
		async resolve(key, generation) {
			const binding = env.ARTIFACTS;
			const namespace = env.ARTIFACTS_NAMESPACE;
			if (!binding || !namespace) return null;
			const name = repositoryName(key, generation);
			const created = await ensureRepository(binding, name);
			return {
				repository: {
					namespace,
					name: created.name,
					generation,
					remote: created.remote,
					branch: "main",
				},
				credential: await issueToken(binding, name, "write", WRITE_TTL_SECONDS),
			};
		},
	};
}

export interface DeliveryOptions {
	now?: () => number;
	maxMs?: number;
	maxRepositories?: number;
	leaseMs?: number;
	signal?: AbortSignal;
	/** The fetch used for Git smart HTTP; defaults to the global fetch. */
	fetch?: typeof fetch;
}

/**
 * Asks for the deletion of the repositories of deleted posts. A push that
 * started before the deletion may create its repository again, so each one
 * stays listed and is asked for again until such a push has ended.
 */
async function deleteRepositories(env: GitHistoryBindings) {
	if (!env.ARTIFACTS) return;
	const { results } = await env.DB.prepare(
		"SELECT name,queued<unixepoch()-3600 settled FROM tp_trash WHERE kind='repository' ORDER BY tried,queued LIMIT 4",
	).all<{ name: string; settled: number }>();
	for (const { name, settled } of results) {
		// Noted first, so that one that fails does not hold up the others.
		await env.DB.prepare(
			"UPDATE tp_trash SET tried=unixepoch() WHERE kind='repository' AND name=?",
		)
			.bind(name)
			.run();
		const [key = "", generation] = name.split("/");
		try {
			await requestRepositoryDeletion(
				env.ARTIFACTS,
				repositoryName(key, Number(generation)),
			);
		} catch (error) {
			report("a deleted Git repository", error);
			continue;
		}
		if (settled)
			await env.DB.prepare(
				"DELETE FROM tp_trash WHERE kind='repository' AND name=?",
			)
				.bind(name)
				.run();
	}
}

/**
 * Runs one bounded delivery slice. Hosts call it from `waitUntil` after a
 * request, or from a scheduled handler; editing never waits for it.
 */
export async function deliverGitHistory(
	env: GitHistoryBindings,
	options: DeliveryOptions = {},
): Promise<DeliverySliceReport> {
	await deleteRepositories(env).catch((error) =>
		report("deleted Git repositories", error),
	);
	return runDeliverySlice({
		store: gitDeliveryStore(env.DB),
		transport: createSmartHttpTransport({
			...(options.fetch ? { fetch: options.fetch } : {}),
			...(options.now ? { now: options.now } : {}),
		}),
		snapshots: gitSnapshots(env.DB),
		destinations: gitDestinations(env),
		...(env.ARTIFACTS ? { remote: createBindingObjectReader(env.ARTIFACTS) } : {}),
		now: options.now ?? (() => Date.now()),
		maxMs: options.maxMs ?? 20_000,
		maxRepositories: options.maxRepositories ?? 4,
		leaseMs: options.leaseMs ?? 60_000,
		...(options.signal ? { signal: options.signal } : {}),
	});
}

const editable = `SELECT r.repository_key,r.generation,r.head FROM tp_git_repos r JOIN tp_posts p ON p.id=r.post
 WHERE r.post=?1 AND (p.owner=?2 OR EXISTS(SELECT 1 FROM tp_editors e WHERE e.post=p.id AND e.member=?2))`;

async function editableRepository(env: GitHistoryBindings, me: Identity, post: string) {
	return env.DB.prepare(editable)
		.bind(post, me.id)
		.first<{ repository_key: string; generation: number; head: string | null }>();
}

interface AssetObject {
	body: ReadableStream<Uint8Array>;
}
interface AssetBucket {
	get(key: string): Promise<AssetObject | null>;
}

/** Streams a ZIP of one delivered version with its asset bytes hydrated from storage. */
async function exportVersion(env: GitHistoryBindings, me: Identity, post: string, version: number) {
	if (!(await editableRepository(env, me, post))) return null;
	// Only versions already in Git are exported, so an export always matches the repository.
	const intent = await env.DB.prepare(
		"SELECT operation_id,captured FROM tp_git_intents WHERE post=? AND version=? AND state='delivered'",
	)
		.bind(post, version)
		.first<{ operation_id: string; captured: number }>();
	if (!intent) return null;
	const snapshot = await gitSnapshots(env.DB).load({
		operationId: intent.operation_id,
	} as DeliveryIntent);
	const bucket = env.MEDIA as unknown as AssetBucket;
	const listed = new Set(snapshot.manifest.assets.assets.map((a: AssetEntry) => a.id));
	const zip = await createZipExport(
		snapshot,
		{
			async open(asset) {
				const object = await bucket.get("articles/" + asset.id);
				return object?.body ?? null;
			},
		},
		{
			authorize: async (asset) => listed.has(asset.id),
			modifiedAt: new Date(intent.captured * 1000),
		},
	);
	return zip.stream;
}

/**
 * Human-session routes for a post's Git history, for its owner and active
 * co-editors only. Agent credentials never reach them: identity reads the
 * session cookie.
 * - POST ?action=access&id=<post>: a short-lived read token and the remote.
 * - GET ?action=export&id=<post>&version=<n>: a ZIP of that captured version.
 */
export function gitHistoryRoute(request: Request, env: GitHistoryBindings) {
	return enter(request, env, () => gitHistoryMember(request, env));
}
function gitHistoryMember(request: Request, env: GitHistoryBindings) {
	return withMember(request, env, "member", async (me) => {
		const url = new URL(request.url);
		const post = url.searchParams.get("id") ?? "";
		const action = url.searchParams.get("action");
		const missing = () => Response.json({ error: "unavailable" }, { status: 404 });
		if (action === "access" && request.method === "POST") {
			const repo = await editableRepository(env, me, post);
			if (!repo) return missing();
			if (!env.ARTIFACTS) return Response.json({ error: "disabled" }, { status: 409 });
			// Nothing delivered yet: no repository to read, and none is created here.
			if (!repo.head) return Response.json({ state: "empty", remote: null });
			if (!(await admitTokenMint(env.DB, me.id, repo.repository_key)))
				return Response.json(
					{ error: "rate-limited" },
					{ status: 429, headers: { "Retry-After": String(TOKEN_WINDOW_SECONDS) } },
				);
			const name = repositoryName(repo.repository_key, repo.generation);
			const remote = await readRemote(env.ARTIFACTS, name);
			if (!remote) return Response.json({ state: "empty", remote: null });
			const credential = await issueToken(env.ARTIFACTS, name, "read", READ_TTL_SECONDS);
			return Response.json({ state: "ready", remote, ...credential });
		}
		if (action === "export" && request.method === "GET") {
			const version = Number(url.searchParams.get("version"));
			if (!Number.isSafeInteger(version) || version < 1) return missing();
			const stream = await exportVersion(env, me, post, version);
			if (!stream) return missing();
			return new Response(stream, {
				headers: {
					"Content-Type": "application/zip",
					"Content-Disposition": `attachment; filename="post-version-${version}.zip"`,
				},
			});
		}
		return Response.json({ error: "unsupported" }, { status: 405 });
	});
}

interface WaitUntil {
	waitUntil(promise: Promise<unknown>): void;
}
const OUTSTANDING = `SELECT 1 WHERE EXISTS(SELECT 1 FROM tp_trash WHERE kind='repository') OR
 EXISTS(SELECT 1 FROM tp_git_intents WHERE state IN ('queued','retry-wait','unknown','leased','dispatched')
 AND NOT EXISTS(SELECT 1 FROM tp_closure))`;

/**
 * Starts one delivery slice after the response, never before it: after a
 * successful write, and when someone opens a post's history (a sweep that
 * also picks up retries and unknown pushes). Returns the response unchanged.
 * Without the binding, or with nothing outstanding, it does nothing.
 */
export function afterGitWrites(
	request: Request,
	response: Response,
	env: GitHistoryBindings,
	ctx: WaitUntil,
	options: DeliveryOptions = {},
): Response {
	if (!env.ARTIFACTS || !env.ARTIFACTS_NAMESPACE) return response;
	const wrote = request.method === "POST" && response.status < 400;
	// Only a History page that rendered (an authorized viewer) sweeps.
	const viewing =
		request.method === "GET" &&
		response.status === 200 &&
		new URL(request.url).searchParams.get("view") === "history";
	if (wrote || viewing)
		ctx.waitUntil(
			(async () => {
				if (!(await env.DB.prepare(OUTSTANDING).first())) return;
				await deliverGitHistory(env, options);
			})().catch(() => {
				// Delivery state lives in D1; a failed slice is retried by the next one.
			}),
		);
	return response;
}

/** For hosts with their own Worker entry: call from a `scheduled` handler (for example every 15 minutes). */
export async function scheduledGitDelivery(env: GitHistoryBindings, options: DeliveryOptions = {}) {
	if (!env.ARTIFACTS || !env.ARTIFACTS_NAMESPACE) return null;
	if (!(await env.DB.prepare(OUTSTANDING).first())) return null;
	return deliverGitHistory(env, options);
}
