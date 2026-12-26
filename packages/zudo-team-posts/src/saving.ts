import {
	type ArtifactsBinding,
	ArtifactsStoreError,
	createBindingObjectReader,
	gitBlobId,
	prepareCommits,
	readHead,
	sha256Hex,
	walkCommits,
} from "@takazudo/zudo-artifacts-store";
import type { Bindings, Statement } from "./auth.js";
import {
	type CommitSource,
	enrollment,
	type FrozenCommit,
	type GitHistoryBindings,
	imageHashes,
	installationSalt,
	openRepository,
	type PushOptions,
	push,
	pushCredential,
	versionCommit,
} from "./commits.js";
import { ArticleError, parseArticle } from "./content.js";
import { describeEdits } from "./edits.js";
import { type Fields, sameFields } from "./fields.js";
import { ARTICLE_PATH, memberAddress, parseArticleFile, trailer } from "./githistory.js";
import { report } from "./report.js";

/**
 * A Save has three steps. Prepare: one transaction checks it and fixes its
 * inputs in tp_pending. Push: the commit goes to Git, which is where versions
 * are kept. Finish: one transaction makes the version. Whatever stops in
 * between is picked up by the next Save, a visit or the scheduled run.
 */
export interface SavingOptions extends PushOptions {
	/** How long one push may take. */
	pushMs?: number;
	/** How long to wait for a Save of the same post by somebody else. */
	waitMs?: number;
}
const PUSH_MS = 10_000;
const WAIT_MS = 8_000;
/** Longer than a push may take, so that nobody else sends the same commit meanwhile. */
const LEASE_MS = 30_000;
/** After this time a push without a known end can't arrive any more. */
const LOST_MS = 15 * 60_000;

export interface SaveRequest {
	post: string;
	/** A new post of an AI client. It exists from its first version on. */
	create?: { agent: string | null };
	kind: "save" | "agent";
	member: string;
	client: string;
	key: string;
	fingerprint: string;
	/** The version that this one follows. */
	head: number;
	fields: Fields;
	assets: string;
	live: boolean;
	name: string;
	notes: string;
	/** The revision of the member's draft that holds `fields`. */
	revision: number | null;
}
interface PendingRow extends Fields {
	post: string;
	operation: string;
	kind: "save" | "agent" | "import";
	member: string;
	client: string;
	request_key: string;
	version: number;
	live: number;
	recorded: number;
	assets: string;
	name: string;
	notes: string;
	commit_oid: string | null;
	file_digest: string | null;
	message: string | null;
	trailers: string | null;
	sent: number | null;
	repository_key: string;
	generation: number;
	switched: number;
	/** The newest commit of the post. */
	base: string | null;
}

const setupMessage =
	"Saving isn’t set up on this site yet. An administrator has to add Cloudflare Artifacts.";
/** Without Artifacts there is no place for a version, so nothing may be saved. */
export function requireArtifacts(env: Bindings) {
	const { ARTIFACTS: binding, ARTIFACTS_NAMESPACE: namespace } = env as GitHistoryBindings;
	if (!binding || !namespace) throw new ArticleError("setup", setupMessage);
	return { binding, namespace };
}
const refusals: Record<ArtifactsStoreError["errorClass"], string> = {
	"repository-capacity": "The Git repository of this post is full.",
	"account-capacity": "The Cloudflare account has no room or operations left.",
	"credential-expired": "Cloudflare Artifacts didn’t answer in time.",
	transient: "Cloudflare Artifacts didn’t answer.",
	integrity: "An image of this post can’t be read.",
	"invalid-input": "Git can’t hold this text.",
};
const refused = (errorClass: ArtifactsStoreError["errorClass"]) =>
	new ArticleError("unsaved", "Not saved. " + refusals[errorClass]);
const unconfirmed = () =>
	new ArticleError("checking", "Checking whether this was saved. Send the same request again");

class Saver {
	private readonly token = crypto.randomUUID();
	private readonly db: Bindings["DB"];
	private readonly now: () => number;
	constructor(
		private readonly env: Bindings,
		private readonly binding: ArtifactsBinding,
		private readonly namespace: string,
		private readonly options: SavingOptions,
	) {
		this.db = env.DB;
		this.now = options.now ?? (() => Date.now());
	}
	private sql(query: string, ...args: unknown[]) {
		return this.db.prepare(query).bind(...args);
	}
	async prepare(input: SaveRequest) {
		const { post, fields, create } = input;
		const before = await this.sql(
			"SELECT title,summary,topic,body FROM tp_versions WHERE post=? AND version=?",
			post,
			input.head,
		).first<Fields>();
		const statements: Statement[] = create
			? [
					// Without the post nothing else is stored either. The same request may have ended meanwhile.
					this.sql(
						`INSERT INTO tp_posts(id,owner,client,agent) SELECT ?1,?2,?3,?4
 WHERE NOT EXISTS(SELECT 1 FROM tp_requests WHERE owner=?2 AND client=?3 AND request_key=?5)`,
						post,
						input.member,
						input.client,
						create.agent,
						input.key,
					),
				]
			: [];
		statements.push(
			await enrollment(this.db, post),
			this.sql(
				`INSERT INTO tp_pending(post,operation,kind,member,client,request_key,digest,version,live,recorded,
 title,summary,topic,body,assets,edits,name,notes,revision,lease,leased)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
				post,
				crypto.randomUUID(),
				input.kind,
				input.member,
				input.client,
				input.key,
				input.fingerprint,
				input.head + 1,
				Number(input.live),
				Math.floor(this.now() / 1000),
				fields.title,
				fields.summary,
				fields.topic,
				fields.body,
				input.assets,
				describeEdits(before, fields),
				input.name,
				input.notes,
				input.revision,
				this.token,
				this.now() + LEASE_MS,
			),
		);
		await this.db.batch(statements);
	}
	/** Takes over a Save that nobody works on. */
	async claim(post: string) {
		const { meta } = await this.sql(
			"UPDATE tp_pending SET lease=?,leased=? WHERE post=? AND coalesce(leased,0)<=?",
			this.token,
			this.now() + LEASE_MS,
			post,
			this.now(),
		).run();
		return meta.changes > 0;
	}
	private held(post: string) {
		return this.sql(
			`SELECT n.*,r.repository_key,r.generation,r.switched,r.head base FROM tp_pending n
 JOIN tp_repositories r ON r.post=n.post WHERE n.post=? AND n.lease=?`,
			post,
			this.token,
		).first<PendingRow>();
	}
	/** Pushes and finishes a Save that this run holds. Throws an ArticleError when it isn't a version afterwards. */
	async complete(post: string) {
		const row = await this.held(post);
		if (!row) throw unconfirmed();
		// The earlier versions are still being copied, and this one will be copied after them.
		if (row.switched) await this.commit(row);
		let finished: boolean;
		try {
			finished =
				(await this.finish(row)) ||
				// Another run got there first, and either finished it too or gave it up.
				!!(await this.sql(
					"SELECT 1 FROM tp_requests WHERE owner=? AND client=? AND request_key=?",
					row.member,
					row.client,
					row.request_key,
				).first());
		} catch (error) {
			// The commit is there, so another try only has to do this step.
			report("finishing a Save", error);
			await this.wait(row);
			throw unconfirmed();
		}
		if (!finished) throw unconfirmed();
	}
	private async commit(row: PendingRow) {
		const before = await this.sql(
			`SELECT v.title,v.summary,v.topic,v.body,c.digest,c.message,c.trailers FROM tp_versions v
 JOIN tp_commits c ON c.post=v.post AND c.version=v.version WHERE v.post=? AND v.version=?`,
			row.post,
			row.version - 1,
		).first<Fields & FrozenCommit>();
		if (row.base && sameFields(before, row)) {
			// Same text, same commit: there is nothing to send.
			await this.freeze(row, row.base, before as FrozenCommit, null);
			return;
		}
		let sending = false;
		try {
			const source: CommitSource = {
				...row,
				actor: row.member,
				agent: Number(row.kind === "agent"),
			};
			const { request, frozen } = await versionCommit(source, {
				salt: await installationSalt(this.db),
				post: row.post,
				repository: row,
				images: await imageHashes(this.env, JSON.parse(row.assets) as string[]),
			});
			const repository = await openRepository(this.binding, this.namespace, row);
			const result = await prepareCommits({ repository, base: row.base, commits: [request] });
			if (result.kind !== "prepared") throw Error("Full content was not prepared");
			const { prepared } = result;
			if (row.commit_oid && row.commit_oid !== prepared.head)
				throw Error("The commit of a Save could not be made again");
			const remote = createBindingObjectReader(this.binding);
			const credential = await pushCredential(this.binding, prepared).catch(async (error) => {
				// An earlier push may have arrived, and after a while one that didn't never will.
				if (row.sent !== null) {
					const head = await readHead(remote, repository);
					if (head === prepared.head) return null;
					if (head === row.base && this.now() - row.sent > LOST_MS) row.sent = null;
				}
				throw error;
			});
			if (!credential) return;
			await this.freeze(row, prepared.head, frozen, this.now());
			sending = true;
			const outcome = await push(
				credential,
				remote,
				prepared,
				this.options.pushMs ?? PUSH_MS,
				this.options,
			);
			if (outcome.kind === "committed") return;
			if (outcome.kind === "diverged") {
				// It can never arrive any more. Nothing in Git is overwritten.
				await this.drop(row, "diverged");
				throw new ArticleError(
					"stopped",
					"Saving is stopped for this post, because Git holds a newer version. An administrator can bring it back in Team settings.",
				);
			}
			if (outcome.kind === "refused") {
				let lost = row.sent === null;
				if (row.sent !== null) {
					// It says nothing about an earlier push that nobody heard back from.
					await this.sql(
						"UPDATE tp_pending SET sent=? WHERE operation=?",
						row.sent,
						row.operation,
					).run();
					const head = await readHead(remote, repository);
					if (head === prepared.head) return;
					lost = head === row.base && this.now() - row.sent > LOST_MS;
				}
				if (lost) {
					await this.drop(row);
					throw refused(outcome.errorClass);
				}
			}
			await this.wait(row);
			throw unconfirmed();
		} catch (error) {
			if (error instanceof ArticleError) throw error;
			const known = error instanceof ArtifactsStoreError;
			if (!known) report("a Save", error);
			if (!sending && row.sent === null) {
				await this.drop(row);
				throw refused(known ? error.errorClass : "transient");
			}
			await this.wait(row);
			throw unconfirmed();
		}
	}
	/** Notes the commit before it is sent. */
	private async freeze(row: PendingRow, commit: string, frozen: FrozenCommit, sent: number | null) {
		const { meta } = await this.sql(
			`UPDATE tp_pending SET commit_oid=?,file_digest=?,message=?,trailers=?,sent=?,leased=?
 WHERE operation=? AND lease=?`,
			commit,
			frozen.digest,
			frozen.message,
			frozen.trailers,
			sent,
			this.now() + LEASE_MS,
			row.operation,
			this.token,
		).run();
		if (!meta.changes) throw unconfirmed();
	}
	/** Lets the next request go on with it at once. */
	private async wait(row: PendingRow) {
		await this.sql(
			"UPDATE tp_pending SET lease=NULL,leased=NULL WHERE operation=? AND lease=?",
			row.operation,
			this.token,
		).run();
	}
	/**
	 * Gives a Save up that is certainly not in Git. The text is still in the member's draft.
	 * It isn't certain any more when another run took over meanwhile.
	 */
	private async drop(row: PendingRow, problem?: "diverged") {
		// A new post of an app has nothing else in it.
		const empty =
			"(SELECT id FROM tp_posts p JOIN tp_pending n ON n.post=p.id WHERE p.id=?1 AND n.operation=?2 AND n.lease=?3 AND p.head=0 AND NOT EXISTS(SELECT 1 FROM tp_drafts WHERE post=p.id))";
		const steps = [
			...(problem
				? [
						`UPDATE tp_repositories SET problem='${problem}' WHERE post=?1
 AND EXISTS(SELECT 1 FROM tp_pending WHERE operation=?2 AND lease=?3)`,
					]
				: []),
			`INSERT OR IGNORE INTO tp_trash(kind,name) SELECT 'repository',repository_key||'/'||generation
 FROM tp_repositories WHERE post IN ${empty}`,
			`DELETE FROM tp_repositories WHERE post IN ${empty}`,
			"DELETE FROM tp_pending WHERE post=?1 AND operation=?2 AND lease=?3",
		];
		const results = await this.db.batch([
			...steps.map((step) => this.sql(step, row.post, row.operation, this.token)),
			this.sql(
				`DELETE FROM tp_posts WHERE id=?1 AND head=0 AND NOT EXISTS(SELECT 1 FROM tp_pending WHERE post=?1)
 AND NOT EXISTS(SELECT 1 FROM tp_repositories WHERE post=?1) AND NOT EXISTS(SELECT 1 FROM tp_drafts WHERE post=?1)`,
				row.post,
			),
		]);
		if (!results[steps.length - 1].meta.changes) throw unconfirmed();
	}
	/** Makes the version. Doing it twice changes nothing, because the last step removes what the others read. */
	private async finish(row: { post: string; operation: string }) {
		const pending = "FROM tp_pending n WHERE n.operation=?1";
		// Whoever moves a post to draft while an app's update waits for Git wants it to stay a draft.
		const live = `n.live=1 AND NOT EXISTS(SELECT 1 FROM tp_publications w
 WHERE w.post=n.post AND w.action='withdraw' AND w.recorded>n.recorded)`;
		const results = await this.db.batch(
			[
				// What was typed since stays, as changes on top of this version.
				`UPDATE tp_drafts SET base=n.version FROM tp_pending n WHERE n.operation=?1 AND n.revision IS NOT NULL
 AND tp_drafts.post=n.post AND tp_drafts.member=n.member`,
				`INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live,recorded,edits)
 SELECT n.post,n.version,n.member,n.title,n.summary,n.topic,n.body,n.assets,${live},n.recorded,n.edits ${pending}`,
				`INSERT INTO tp_publications(post,actor,action,version) SELECT n.post,n.member,'publish',n.version ${pending} AND ${live}`,
				`INSERT INTO tp_commits(post,version,commit_oid,digest,message,trailers,verified)
 SELECT n.post,n.version,n.commit_oid,n.file_digest,n.message,n.trailers,1 ${pending} AND n.commit_oid IS NOT NULL`,
				// A push that Git accepted ends every problem. The first of several versions that come back
				// from there doesn't, and neither does a version for which nothing had to be sent.
				`UPDATE tp_repositories SET copied=n.version,checked=n.version,head=n.commit_oid,
 problem=CASE WHEN n.kind='import' OR n.sent IS NULL THEN problem END
 FROM tp_pending n WHERE n.operation=?1 AND n.commit_oid IS NOT NULL AND tp_repositories.post=n.post`,
				`INSERT INTO tp_checkpoints(revision,name,notes,kind) SELECT v.seq,n.name,n.notes,'named'
 FROM tp_pending n JOIN tp_versions v ON v.post=n.post AND v.version=n.version WHERE n.operation=?1 AND n.name!=''`,
				// An app may have sent the same key for two posts at once. This version is in Git by now, so it stays.
				`INSERT INTO tp_requests(owner,client,request_key,digest,post,version)
 SELECT n.member,n.client,n.request_key,n.digest,n.post,n.version ${pending} AND n.kind!='import'
 ON CONFLICT DO NOTHING`,
				`DELETE FROM tp_saves WHERE post=(SELECT n.post ${pending}) AND actor=(SELECT n.member ${pending})
 AND revision<=(SELECT n.revision ${pending})`,
				"DELETE FROM tp_pending WHERE operation=?1",
			].map((step) => this.sql(step, row.operation)),
		);
		return !!results.at(-1)?.meta.changes;
	}
	/**
	 * Adds the versions that Git has and the database lost, for example after the
	 * database went back to an earlier point. Returns how many, or null when the
	 * newest version of the database isn't in Git either.
	 */
	async recover(post: string): Promise<number | null> {
		const row = await this.sql(
			`SELECT r.repository_key,r.generation,r.head base,p.head latest,p.owner FROM tp_repositories r
 JOIN tp_posts p ON p.id=r.post WHERE r.post=?`,
			post,
		).first<{
			repository_key: string;
			generation: number;
			base: string | null;
			latest: number;
			owner: string;
		}>();
		if (!row) return null;
		const remote = createBindingObjectReader(this.binding);
		// Somebody may have deleted it. An empty one has nothing in common with the database.
		const repository = await openRepository(this.binding, this.namespace, row);
		const head = await readHead(remote, repository);
		if (!head) return null;
		const { commits, complete } = await walkCommits({
			remote,
			repository,
			from: head,
			until: row.base,
			limit: Number.POSITIVE_INFINITY,
		});
		if (!complete) return null;
		const members = await this.members(post);
		let version = row.latest;
		for (const commit of commits.reverse()) {
			const tree = await remote.readTree(repository, commit.tree);
			const entry = tree?.find(({ name }) => name === ARTICLE_PATH);
			const bytes = entry && (await remote.readBlob(repository, entry.id));
			// The commit is there, so what it holds is too. Without it nothing is given up.
			if (!tree || (entry && (!bytes || gitBlobId(bytes) !== entry.id)))
				throw new ArtifactsStoreError("transient", "remote-read-failed");
			const fields =
				bytes &&
				parseArticleFile(
					new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes),
					commit.trailers,
				);
			// Somebody else’s commit.
			if (!fields) return null;
			const own = commit.trailers.filter(({ key }) => !key.startsWith("Zas-"));
			const of = (key: string) => own.find((item) => item.key === key)?.value;
			const [subject = "", ...rest] = commit.message.split("\n");
			// A version with the text of the one before it has no commit of its own, so its number is missing here.
			const wanted = Number(of(trailer.version)) || 0;
			for (; version > 0 && version + 1 < wanted; version++) await this.repeat(post, version);
			await this.import(
				post,
				`VALUES(?1,?2,'import',?3,'',?2,'',?4,0,?5,?6,?7,?8,?9,(SELECT json_group_array(id) FROM tp_assets
 WHERE purpose='article' AND id IN (SELECT value FROM json_each(?10))),?11,?12,?13,?14,?15,?16)`,
				members.get(commit.author.email) ?? row.owner,
				++version,
				commit.author.timestamp,
				fields.title,
				fields.summary,
				fields.topic,
				fields.body,
				assetsOf(fields.body),
				of(trailer.message) === "auto" ? "" : [...subject].slice(0, 100).join("").trim(),
				[...rest.join("\n").trim()].slice(0, 1200).join(""),
				commit.id,
				await sha256Hex(bytes),
				commit.message,
				JSON.stringify(own),
			);
		}
		await this.sql(
			"UPDATE tp_repositories SET problem=NULL WHERE post=? AND problem='diverged'",
			post,
		).run();
		return commits.length;
	}
	/** The pseudonyms in the commits of a post, and who they are. */
	private async members(post: string) {
		const salt = await installationSalt(this.db);
		const { results } = await this.db.prepare("SELECT id FROM tp_members").all<{ id: string }>();
		return new Map(
			await Promise.all(
				results.map(async ({ id }) => [await memberAddress(salt, post, id), id] as const),
			),
		);
	}
	/** Adds a version whose commit exists. `values` selects a row for `?1`, the post, and `?2`, its operation. */
	private async import(post: string, values: string, ...args: unknown[]) {
		const operation = crypto.randomUUID();
		await this.sql(
			`INSERT INTO tp_pending(post,operation,kind,member,client,request_key,digest,version,live,recorded,
 title,summary,topic,body,assets,name,notes,commit_oid,file_digest,message,trailers) ${values}`,
			post,
			operation,
			...args,
		).run();
		await this.finish({ post, operation });
	}
	private repeat(post: string, version: number) {
		return this.import(
			post,
			`SELECT v.post,?2,'import',v.actor,'',?2,'',v.version+1,0,v.recorded,v.title,v.summary,v.topic,v.body,v.assets,
 '','',c.commit_oid,c.digest,c.message,c.trailers FROM tp_versions v
 JOIN tp_commits c ON c.post=v.post AND c.version=v.version WHERE v.post=?1 AND v.version=?3`,
			version,
		);
	}
}

/** Finishes the Save of a post that is under way, or waits for it. Returns once none is left. */
export async function settle(env: Bindings, post: string, options: SavingOptions = {}) {
	const until = Date.now() + (options.waitMs ?? WAIT_MS);
	for (;;) {
		const row = await env.DB.prepare("SELECT 1 FROM tp_pending WHERE post=?").bind(post).first();
		if (!row) return;
		const { binding, namespace } = requireArtifacts(env);
		const saver = new Saver(env, binding, namespace, options);
		if (await saver.claim(post)) {
			try {
				await saver.complete(post);
			} catch (error) {
				// One that was given up is out of the way.
				if (!(error instanceof ArticleError) || error.code === "checking") throw error;
			}
			return;
		}
		if (Date.now() >= until)
			throw new ArticleError(
				"checking",
				"Another save of this post is still being checked. Try again in a moment",
			);
		await new Promise((done) => setTimeout(done, 250));
	}
}
/** Saves one version. Call `settle` first. It throws unless the version exists afterwards. */
export async function submit(env: Bindings, input: SaveRequest, options: SavingOptions = {}) {
	const { binding, namespace } = requireArtifacts(env);
	const saver = new Saver(env, binding, namespace, options);
	await saver.prepare(input);
	await saver.complete(input.post);
	return { id: input.post, version: input.head + 1 };
}
/** Posts with a Save that nobody works on. */
export const abandoned = "SELECT post FROM tp_pending WHERE coalesce(leased,0)<=?1";
/** Finishes what is left of Saves that were interrupted. */
export async function settleAll(env: Bindings, options: SavingOptions = {}) {
	const now = (options.now ?? Date.now)();
	const { results } = await env.DB.prepare(abandoned + " ORDER BY recorded LIMIT 25")
		.bind(now)
		.all<{ post: string }>();
	for (const { post } of results)
		await settle(env, post, { ...options, waitMs: 0 }).catch((error) => {
			if (!(error instanceof ArticleError)) report("an unfinished Save", error);
		});
}
/** See `Saver.recover`. */
export async function recoverVersions(env: Bindings, post: string, options: SavingOptions = {}) {
	const { binding, namespace } = requireArtifacts(env);
	await settle(env, post, options);
	return new Saver(env, binding, namespace, options).recover(post);
}
function assetsOf(body: string) {
	try {
		return JSON.stringify(parseArticle(body).assets);
	} catch {
		return "[]";
	}
}
