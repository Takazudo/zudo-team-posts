// Copies every version of every post to its Git repository. The database is
// still the source of truth: a copy that went wrong is made again in a new repository.
import {
	type ArtifactsBinding,
	ArtifactsStoreError,
	type CommitRequest,
	type CommitTrailer,
	createBindingObjectReader,
	createZipExport,
	ensureRepository,
	issueToken,
	prepareCommits,
	type RemoteObjectReader,
	repositoryPresence,
	requestRepositoryDeletion,
} from "@takazudo/zudo-artifacts-store";
import type { Bindings, Identity } from "./auth.js";
import { enter } from "./closing.js";
import {
	type AssetBucket,
	type CommitSource,
	enrollment,
	type FrozenCommit,
	type GitHistoryBindings,
	imageHashes,
	installationSalt,
	openRepository,
	operationId,
	push,
	pushCredential,
	repositoryName,
	repositoryOf,
	versionCommit,
} from "./commits.js";
import { type Fields, sameFields } from "./fields.js";
import {
	bringAllBack,
	bringTextsBack,
	committedFields,
	fillTexts,
	type StoredText,
	textsPaused,
} from "./texts.js";
import {
	type AssetHash,
	renderArticle,
	snapshotManifest,
	startAgain,
	trailer,
} from "./githistory.js";
import { report } from "./report.js";
import { abandoned, settleAll } from "./saving.js";
import { withMember } from "./server.js";

export type { GitHistoryBindings } from "./commits.js";
type Db = Bindings["DB"];
type Statement = ReturnType<Db["prepare"]>;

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
 * Each autosave comes here, and Cloudflare counts every request for a deletion: 1,000 operations
 * a day are free. So a repository is asked for at once, and again when it is settled. If a request
 * failed, `tried` is negative, and the next one follows after ten minutes.
 */
const trashed = `tp_trash WHERE kind='repository' AND abs(tried)<=unixepoch()-600
 AND (tried<=0 OR queued<unixepoch()-3600)`;
/**
 * Asks for the deletion of the repositories of deleted posts. A push that
 * started before the deletion may create its repository again, so each one
 * stays listed and is asked for once more when such a push has ended.
 */
async function deleteRepositories(env: GitHistoryBindings) {
	if (!env.ARTIFACTS) return;
	const { results } = await env.DB.prepare(
		`SELECT name,queued<unixepoch()-3600 settled FROM ${trashed} ORDER BY abs(tried),queued LIMIT 4`,
	).all<{ name: string; settled: number }>();
	for (const { name, settled } of results) {
		const note = (change: string) =>
			env.DB.prepare(`${change} WHERE kind='repository' AND name=?`)
				.bind(name)
				.run();
		// Noted first, so that one that fails does not hold up the others.
		await note("UPDATE tp_trash SET tried=-unixepoch()");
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
		await note(
			settled ? "DELETE FROM tp_trash" : "UPDATE tp_trash SET tried=unixepoch()",
		);
	}
}

/** One push holds at most this many versions, and about this many characters. */
const CHUNK_VERSIONS = 32;
const CHUNK_CHARACTERS = 2_000_000;
const PUSH_MS = 30_000;
const LONGEST_WAIT_MS = 6 * 3600_000;

interface Repository {
	post: string;
	repository_key: string;
	generation: number;
	copied: number;
	head: string | null;
	sending: number | null;
	target: string | null;
	checked: number;
	attempts: number;
	/** The newest version of the post. */
	latest: number;
}
type VersionRow = CommitSource;
interface CommitRow extends FrozenCommit {
	version: number;
	commit: string;
}
/** Another run took over, or the post was deleted. */
class Superseded extends Error {}

/** The two named problems wait for an administrator. Any other one is over once every version is copied and checked. */
const unfinished = `(r.post IS NULL OR r.copied<p.head OR r.checked<r.copied OR (r.switched=0 AND r.problem IS NULL)
 OR r.problem NOT IN ('mismatch','diverged'))`;
const allPosts = "tp_posts p LEFT JOIN tp_repositories r ON r.post=p.id";
/** Leaves out posts from before Git was needed whose copying has not started. */
const startedPosts = "tp_repositories r JOIN tp_posts p ON p.id=r.post AND r.switched=0";
/** Those with something to copy or check that nobody works on. `?1` is the time in milliseconds. */
const due = (posts: string) => `FROM ${posts}
 WHERE p.head>0 AND ${unfinished} AND coalesce(r.leased,0)<=?1 AND coalesce(r.retry,0)<=?1
 AND NOT EXISTS(SELECT 1 FROM tp_closure)`;

/** The copying of one post by one run. Every write needs the lease, so that a slower run can't undo a later one. */
class Copy {
	readonly token = crypto.randomUUID();
	private readonly db: Db;
	private readonly remote: RemoteObjectReader;
	constructor(
		private readonly env: GitHistoryBindings,
		private readonly binding: ArtifactsBinding,
		private readonly namespace: string,
		private readonly post: string,
		private readonly now: () => number,
		private readonly options: DeliveryOptions,
	) {
		this.db = env.DB;
		this.remote = createBindingObjectReader(binding);
	}
	private sql(query: string, ...args: unknown[]) {
		return this.db.prepare(query).bind(...args);
	}
	/** Takes the lease, or renews it. */
	async claim(): Promise<Repository | null> {
		const now = this.now();
		const { meta } = await this.sql(
			`UPDATE tp_repositories SET lease=?2,leased=?3 WHERE post=?1 AND (lease=?2 OR
 (coalesce(leased,0)<=?4 AND coalesce(retry,0)<=?4)) AND NOT EXISTS(SELECT 1 FROM tp_closure)`,
			this.post,
			this.token,
			now + (this.options.leaseMs ?? 120_000),
			now,
		).run();
		if (!meta.changes) return null;
		return this.sql(
			`SELECT r.post,r.repository_key,r.generation,r.copied,r.head,r.sending,r.target,r.checked,r.attempts,p.head latest
 FROM tp_repositories r JOIN tp_posts p ON p.id=r.post WHERE r.post=? AND r.lease=?`,
			this.post,
			this.token,
		).first<Repository>();
	}
	async enroll() {
		await (await enrollment(this.db, this.post)).run();
	}
	/** Changes the row while the lease holds, after `first` in the same transaction. */
	private async change(set: string, args: unknown[] = [], first: Statement[] = []) {
		const results = await this.db.batch([
			...first,
			this.sql(
				`UPDATE tp_repositories SET ${set} WHERE post=? AND lease=?`,
				...args,
				this.post,
				this.token,
			),
		]);
		if (!results.at(-1)?.meta.changes) throw new Superseded();
	}
	release(problem?: string, attempts = 0) {
		return problem
			? this.change("lease=NULL,leased=NULL,problem=CASE problem WHEN 'mismatch' THEN problem ELSE ? END,attempts=attempts+1,retry=?", [
					problem,
					this.now() + Math.min(60_000 * 2 ** Math.min(attempts, 20), LONGEST_WAIT_MS),
				])
			: this.change("lease=NULL,leased=NULL");
	}
	/** Leaves the repository as it is and starts again in a new one. */
	private async restart() {
		// The new repository is made from the texts in the database.
		if (!(await bringTextsBack(this.env, this.post)))
			throw new ArtifactsStoreError("transient", "remote-read-failed");
		return this.change(startAgain, [], [
			this.sql(
				"DELETE FROM tp_commits WHERE post=?1 AND EXISTS(SELECT 1 FROM tp_repositories WHERE post=?1 AND lease=?2)",
				this.post,
				this.token,
			),
		]);
	}
	/** Does the next piece of work. Returns whether there was any. */
	async step(repo: Repository): Promise<boolean> {
		if (repo.target || repo.copied < repo.latest) await this.send(repo);
		else if (repo.checked < repo.copied) await this.check(repo);
		else {
			await this.adopt();
			return false;
		}
		return true;
	}
	/** Every version is in Git and was read back, so from now on versions are saved there first. */
	private adopt() {
		return this.sql(
			`UPDATE tp_repositories SET switched=1,problem=NULL,attempts=0,retry=NULL WHERE post=?1 AND lease=?2
 AND (switched=0 OR problem IS NOT NULL) AND coalesce(problem,'') NOT IN ('mismatch','diverged')
 AND copied>0 AND checked=copied AND copied=(SELECT head FROM tp_posts WHERE id=?1)
 AND NOT EXISTS(SELECT 1 FROM tp_commits WHERE post=?1 AND verified IS NOT 1)
 AND NOT EXISTS(SELECT 1 FROM tp_pending WHERE post=?1)`,
			this.post,
			this.token,
		).run();
	}

	private async send(repo: Repository) {
		const rows = await this.versions(repo);
		const { commits, frozen } = await this.requests(repo, rows);
		const stored = frozen.map((row) => ({ ...row, commit: repo.head ?? "" }));
		if (!commits.length) return this.record(repo, stored, null);
		const repository = await openRepository(this.binding, this.namespace, repo);
		const result = await prepareCommits({ repository, base: repo.head, commits });
		if (result.kind !== "prepared") throw Error("Full content was not prepared");
		const { prepared } = result;
		if (repo.target) {
			// What was sent before can't be made again, so nobody can tell whether it arrived.
			if (prepared.head !== repo.target) return this.restart();
		} else {
			// The commits that fit in one push, and the versions that share them.
			const ids = new Map(prepared.commits.map((c) => [c.operationId, c.commit]));
			let commit = repo.head ?? "";
			const sent: CommitRow[] = [];
			for (const row of stored) {
				const own = commits.some((c) => c.operationId === operationId(repo, row.version));
				const id = ids.get(operationId(repo, row.version));
				if (own && !id) break;
				commit = id ?? commit;
				sent.push({ ...row, commit });
			}
			await this.record(repo, sent, prepared.head);
		}
		const outcome = await push(await pushCredential(this.binding, prepared), this.remote, prepared, PUSH_MS, {
			...this.options,
			now: this.now,
		});
		switch (outcome.kind) {
			case "committed":
				return this.change(
					"copied=sending,head=target,sending=NULL,target=NULL,attempts=0,retry=NULL,problem=CASE problem WHEN 'mismatch' THEN problem END",
				);
			case "diverged":
				// Somebody else wrote to it, or the database went back to an earlier point.
				return this.restart();
			case "refused":
				throw new ArtifactsStoreError(outcome.errorClass, "push-refused");
			case "unknown":
				throw new ArtifactsStoreError("transient", "push-unknown");
		}
	}
	/** Notes what the next push holds before it is sent. Without a `target` nothing has to be sent. */
	private record(repo: Repository, rows: CommitRow[], target: string | null) {
		const last = rows.at(-1)?.version ?? repo.copied;
		return this.change(target ? "sending=?,target=?" : "copied=?", target ? [last, target] : [last], [
			this.sql(
				`INSERT INTO tp_commits(post,version,commit_oid,digest,message,trailers)
 SELECT ?1,value->>'version',value->>'commit',value->>'digest',value->>'message',value->>'trailers' FROM json_each(?2)
 WHERE EXISTS(SELECT 1 FROM tp_repositories WHERE post=?1 AND lease=?3)`,
				this.post,
				JSON.stringify(rows),
				this.token,
			),
		]);
	}
	/** The versions of the next push, with the one before them for comparison. */
	private async versions({ copied, sending }: Repository) {
		const sizes = (
			await this.sql(
				`SELECT version,length(title)+length(summary)+length(body) size FROM tp_versions
 WHERE post=? AND version>? AND version<=? ORDER BY version`,
				this.post,
				copied,
				sending ?? copied + CHUNK_VERSIONS,
			).all<{ version: number; size: number }>()
		).results;
		let last = copied;
		let characters = 0;
		for (const { version, size } of sizes) {
			characters += size;
			if (!sending && last > copied && characters > CHUNK_CHARACTERS) break;
			last = version;
		}
		const { results } = await this.sql(
			`SELECT v.version,v.actor,v.title,v.summary,v.topic,v.body,v.in_git,v.assets,v.recorded,c.name,c.notes,g.message,g.trailers,
 EXISTS(SELECT 1 FROM tp_requests q WHERE q.post=v.post AND q.version=v.version AND q.client!='') agent
 FROM tp_versions v LEFT JOIN tp_checkpoints c ON c.revision=v.seq AND c.kind='named'
 LEFT JOIN tp_commits g ON g.post=v.post AND g.version=v.version
 WHERE v.post=? AND v.version BETWEEN ? AND ? ORDER BY v.version`,
			this.post,
			copied,
			last,
		).all<VersionRow & StoredText>();
		// Never commits an empty text for one that is only in Git.
		await fillTexts(this.env, this.post, results);
		return results;
	}
	/** One commit for each version whose text differs from the version before it. */
	private async requests(repo: Repository, rows: VersionRow[]) {
		const salt = await installationSalt(this.db);
		const images = await imageHashes(
			this.env,
			rows.flatMap((row) => JSON.parse(row.assets) as string[]),
		);
		const commits: CommitRequest[] = [];
		const frozen: Omit<CommitRow, "commit">[] = [];
		let previous = rows.find(({ version }) => version === repo.copied) ?? null;
		for (const row of rows) {
			if (row === previous) continue;
			const shared = frozen.at(-1) ?? (previous && (await this.stored(previous.version)));
			if (shared && sameFields(previous, row)) {
				const { digest, message, trailers } = shared;
				frozen.push({ version: row.version, digest, message, trailers });
				previous = row;
				continue;
			}
			previous = row;
			const { request, frozen: stored } = await versionCommit(row, {
				salt,
				post: this.post,
				repository: repo,
				images,
			});
			commits.push(request);
			frozen.push({ version: row.version, ...stored });
		}
		return { commits, frozen };
	}
	private stored(version: number) {
		return this.sql(
			"SELECT digest,message,trailers FROM tp_commits WHERE post=? AND version=?",
			this.post,
			version,
		).first<Pick<CommitRow, "digest" | "message" | "trailers">>();
	}
	/** Reads the next copied versions back and compares them with the database. */
	private async check(repo: Repository) {
		const { results } = await this.sql(
			`SELECT v.version,v.title,v.summary,v.topic,v.body,v.in_git,g.commit_oid,g.digest,g.trailers
 FROM tp_versions v JOIN tp_commits g ON g.post=v.post AND g.version=v.version
 WHERE v.post=? AND v.version>? AND v.version<=? ORDER BY v.version LIMIT 16`,
			this.post,
			repo.checked,
			repo.copied,
		).all<StoredText & { commit_oid: string; digest: string; trailers: string }>();
		await fillTexts(this.env, this.post, results);
		const repository = repositoryOf(this.namespace, repo);
		const verdicts: { version: number; same: boolean }[] = [];
		let last: { commit: string; fields: Fields | null } | undefined;
		for (const row of results) {
			if (last?.commit !== row.commit_oid)
				last = {
					commit: row.commit_oid,
					fields: await committedFields(this.remote, repository, row),
				};
			verdicts.push({ version: row.version, same: sameFields(last.fields, row) });
		}
		const wrong = verdicts.some(({ same }) => !same);
		await this.change(
			"checked=?,attempts=0,retry=NULL,problem=CASE WHEN ? OR problem='mismatch' THEN 'mismatch' END",
			[verdicts.at(-1)?.version ?? repo.copied, Number(wrong)],
			[
				this.sql(
					`UPDATE tp_commits SET verified=(SELECT value->>'same' FROM json_each(?2) WHERE value->>'version'=tp_commits.version)
 WHERE post=?1 AND version IN (SELECT value->>'version' FROM json_each(?2))
 AND EXISTS(SELECT 1 FROM tp_repositories WHERE post=?1 AND lease=?3)`,
					this.post,
					JSON.stringify(verdicts.map((v) => ({ ...v, same: Number(v.same) }))),
					this.token,
				),
			],
		);
	}
}
export interface CopyReport {
	/** Posts that this run worked on. */
	posts: number;
	/** Those that ran into a problem. They are tried again later. */
	problems: number;
}
/**
 * Copies and checks versions for a limited time. Hosts call it from `waitUntil`
 * after a request, or from a scheduled handler; nobody waits for it. It can stop
 * at any point, and the next run goes on from there.
 */
export async function deliverGitHistory(
	env: GitHistoryBindings,
	options: DeliveryOptions = {},
): Promise<CopyReport> {
	const result: CopyReport = { posts: 0, problems: 0 };
	const { ARTIFACTS: binding, ARTIFACTS_NAMESPACE: namespace } = env;
	if (!binding || !namespace) return result;
	await deleteRepositories(env).catch((error) =>
		report("deleted Git repositories", error),
	);
	await settleAll(env, options);
	const now = options.now ?? (() => Date.now());
	await bringAllBack(env, now());
	const started = Date.now();
	const over = () =>
		options.signal?.aborted || Date.now() - started >= (options.maxMs ?? 20_000);
	const { results } = await env.DB.prepare(
		`SELECT p.id ${due(allPosts)} ORDER BY coalesce(r.attempts,0),p.rowid LIMIT ?2`,
	)
		.bind(now(), options.maxRepositories ?? 25)
		.all<{ id: string }>();
	for (const { id } of results) {
		if (over()) break;
		const copy = new Copy(env, binding, namespace, id, now, options);
		await copy.enroll();
		let repo = await copy.claim();
		if (!repo) continue;
		result.posts++;
		try {
			while (!over() && (await copy.step(repo))) {
				repo = await copy.claim();
				if (!repo) throw new Superseded();
			}
			await copy.release();
		} catch (error) {
			if (error instanceof Superseded) continue;
			result.problems++;
			const known = error instanceof ArtifactsStoreError;
			if (!known) report("the Git copy of a post", error);
			await copy
				.release(known ? error.errorClass : "transient", repo?.attempts)
				.catch((lost) => {
					if (!(lost instanceof Superseded)) throw lost;
				});
		}
	}
	return result;
}

const editable = `SELECT r.repository_key,r.generation,r.head FROM tp_repositories r JOIN tp_posts p ON p.id=r.post
 WHERE r.post=?1 AND (p.owner=?2 OR EXISTS(SELECT 1 FROM tp_editors e WHERE e.post=p.id AND e.member=?2))`;

async function editableRepository(env: GitHistoryBindings, me: Identity, post: string) {
	return env.DB.prepare(editable)
		.bind(post, me.id)
		.first<{ repository_key: string; generation: number; head: string | null }>();
}

/** Stands for the checksum of an image whose file was gone before it could be read. */
const neverSeen = "0".repeat(64);
/** Streams a ZIP of one copied version, with the bytes of its images from storage. */
async function exportVersion(env: GitHistoryBindings, me: Identity, post: string, version: number) {
	if (!(await editableRepository(env, me, post))) return null;
	// Only versions already in Git are exported, so an export always matches the repository.
	const row = await env.DB.prepare(
		`SELECT v.version,v.title,v.summary,v.topic,v.body,v.in_git,v.assets,v.recorded,g.trailers FROM tp_versions v
 JOIN tp_commits g ON g.post=v.post AND g.version=v.version
 JOIN tp_repositories r ON r.post=v.post AND r.copied>=v.version WHERE v.post=? AND v.version=?`,
	)
		.bind(post, version)
		.first<StoredText & { assets: string; recorded: number; trailers: string }>();
	if (!row) return null;
	await fillTexts(env, post, [row]);
	const lost = new Set(
		(JSON.parse(row.trailers) as CommitTrailer[])
			.filter(({ key }) => key === trailer.lostImage)
			.map(({ value }) => value),
	);
	const { results } = await env.DB.prepare(
		`SELECT a.id,a.mime,a.bytes,h.sha256 FROM tp_assets a LEFT JOIN tp_asset_hashes h ON h.asset=a.id
 WHERE a.id IN (SELECT value FROM json_each(?))`,
	)
		.bind(row.assets)
		.all<Omit<AssetHash, "sha256"> & { sha256: string | null }>();
	// The archive lists these as missing.
	const assets = results.map((asset) => ({
		...asset,
		sha256: (!lost.has(asset.id) && asset.sha256) || neverSeen,
	}));
	const article = new TextEncoder().encode(renderArticle(row));
	const listed = new Set(assets.map(({ id }) => id));
	const zip = await createZipExport(
		{
			manifest: await snapshotManifest(row, assets),
			files: { read: async () => article },
		},
		{
			async open(asset) {
				if (asset.sha256 === neverSeen) return null;
				const object = await (env.MEDIA as unknown as AssetBucket).get("articles/" + asset.id);
				return object?.body ?? null;
			},
		},
		{
			authorize: async (asset) => listed.has(asset.id),
			modifiedAt: new Date(row.recorded * 1000),
		},
	);
	return zip.stream;
}

/**
 * Human-session routes for a post's Git history, for its owner and active
 * co-editors only. Agent credentials never reach them: identity reads the
 * session cookie.
 * - POST ?action=access&id=<post>: a short-lived read token and the remote.
 * - GET ?action=export&id=<post>&version=<n>: a ZIP of that version.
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
			// Nothing copied yet: no repository to read, and none is created here.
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
async function outstanding(env: GitHistoryBindings, now: number, posts: string) {
	return !!(await env.DB.prepare(
		`SELECT 1 WHERE EXISTS(SELECT 1 FROM ${trashed}) OR EXISTS(SELECT 1 ${due(posts)})
 OR EXISTS(${abandoned}) OR (?2 AND EXISTS(SELECT 1 FROM tp_text_return))`,
	)
		.bind(now, Number(!textsPaused(env, now)))
		.first());
}
async function deliverOutstanding(env: GitHistoryBindings, options: DeliveryOptions, posts: string) {
	if (!env.ARTIFACTS || !env.ARTIFACTS_NAMESPACE) return null;
	if (!(await outstanding(env, (options.now ?? Date.now)(), posts))) return null;
	return deliverGitHistory(env, options);
}

/**
 * Copies new versions to Git after the response, never before it: after a
 * successful write, and when someone opens the editor, a post's history or Team
 * settings, which also finds posts that nothing was copied of yet. Returns the
 * response unchanged.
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
	// A page that rendered means an authorized viewer.
	const viewing =
		request.method === "GET" &&
		response.status === 200 &&
		["history", "team", "write"].includes(new URL(request.url).searchParams.get("view") ?? "");
	if (wrote || viewing)
		ctx.waitUntil(
			// Every autosave comes here, so it must not read all posts.
			// Whatever fails is still in the database for the next run.
			deliverOutstanding(env, options, wrote ? startedPosts : allPosts).catch(
				(error) => report("copying to Git", error),
			),
		);
	return response;
}

/** For hosts with their own Worker entry: call from a `scheduled` handler (for example every 15 minutes). */
export async function scheduledGitDelivery(env: GitHistoryBindings, options: DeliveryOptions = {}) {
	return deliverOutstanding(env, options, allPosts);
}
