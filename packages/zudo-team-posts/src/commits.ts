import {
	type ArtifactsBinding,
	type CommitRequest,
	type CommitTrailer,
	canonicalJson,
	createSmartHttpTransport,
	ensureRepository,
	generationRepositoryName,
	issueToken,
	type PreparedCommits,
	type PushResult,
	pushPrepared,
	type RemoteObjectReader,
	type TransportCredential,
	type RepositoryIdentity,
	sha256Hex,
} from "@takazudo/zudo-artifacts-store";
import type { Bindings } from "./auth.js";
import type { Fields } from "./fields.js";
import {
	type AssetHash,
	commitText,
	commitTrailers,
	memberAddress,
	renderArticle,
	repositoryKeyFor,
	snapshotManifest,
	trailer,
} from "./githistory.js";

/** Makes the commit of a version and sends it. Saving and copying older versions share it. */

/** What the home route and `pages/git.tsx` need. */
export interface GitHistoryBindings extends Bindings {
	/** The Artifacts Workers binding. */
	ARTIFACTS?: ArtifactsBinding;
	/** The Artifacts namespace the binding writes to. */
	ARTIFACTS_NAMESPACE?: string;
}
type Db = Bindings["DB"];
const WRITE_TTL_SECONDS = 300;

export function repositoryName(key: string, generation: number) {
	const scope = /^tp-([0-9a-f]{32})$/.exec(key);
	if (!scope) throw new TypeError("invalid-repository-key");
	return generationRepositoryName("tp", scope[1], generation);
}
/** Where a post's commits are. Reading needs no `remote`. */
export function repositoryOf(
	namespace: string,
	row: { repository_key: string; generation: number },
	remote = "",
): RepositoryIdentity {
	return {
		namespace,
		name: repositoryName(row.repository_key, row.generation),
		generation: row.generation,
		remote,
		branch: "main",
	};
}
/** The same, and creates the repository if there is none yet. */
export async function openRepository(
	binding: ArtifactsBinding,
	namespace: string,
	row: { repository_key: string; generation: number },
) {
	const { remote } = await ensureRepository(
		binding,
		repositoryName(row.repository_key, row.generation),
	);
	return repositoryOf(namespace, row, remote);
}
export async function installationSalt(db: Db) {
	const row = await db.prepare("SELECT salt FROM tp_git_settings").first<{ salt: string }>();
	return row?.salt ?? "";
}
/** Gives the post its row in tp_repositories. A post without versions saves to Git from its first one. */
export async function enrollment(db: Db, post: string) {
	return db
		.prepare(
			`INSERT INTO tp_repositories(post,repository_key,switched) SELECT id,?2,head=0 FROM tp_posts WHERE id=?1
 ON CONFLICT DO NOTHING`,
		)
		.bind(post, await repositoryKeyFor(await installationSalt(db), post));
}

export interface CommitSource extends Fields {
	version: number;
	actor: string;
	assets: string;
	recorded: number;
	name: string | null;
	notes: string | null;
	agent: number;
	/** Set once the commit was sent, or was about to be. */
	message: string | null;
	trailers: string | null;
}
/** What has to be stored so that the same commit can be made again. */
export interface FrozenCommit {
	digest: string;
	message: string;
	trailers: string;
}
/** The commit of one version. The result depends only on the arguments. */
export async function versionCommit(
	row: CommitSource,
	context: {
		salt: string;
		post: string;
		repository: { repository_key: string; generation: number };
		images: ReadonlyMap<string, AssetHash>;
	},
): Promise<{ request: CommitRequest; frozen: FrozenCommit }> {
	const { salt, post, repository, images } = context;
	const wanted = [...new Set(JSON.parse(row.assets) as string[])];
	const text = commitText(row);
	const trailers: CommitTrailer[] = row.trailers
		? JSON.parse(row.trailers)
		: commitTrailers({
				version: row.version,
				kind: row.agent ? "agent" : "save",
				auto: text.auto,
				body: row.body,
				lostImages: wanted.filter((id) => !images.has(id)),
			});
	const lost = new Set(
		trailers.filter(({ key }) => key === trailer.lostImage).map(({ value }) => value),
	);
	const message = row.message ?? text.message;
	const manifest = await snapshotManifest(
		row,
		wanted.flatMap((id) => (lost.has(id) ? [] : (images.get(id) ?? []))),
	);
	const article = new TextEncoder().encode(renderArticle(row));
	const signature = {
		name: "Team Posts member",
		email: await memberAddress(salt, post, row.actor),
		timestamp: row.recorded,
		timezone: "+0000" as const,
	};
	return {
		request: {
			operationId: operationId(repository, row.version),
			content: { kind: "full", manifest, files: { read: async () => article } },
			author: signature,
			committer: signature,
			message,
			trailers,
		},
		frozen: {
			digest: manifest.files[0].sha256,
			message,
			trailers: canonicalJson(trailers.map(({ key, value }) => ({ key, value }))),
		},
	};
}
export const operationId = (
	repository: { repository_key: string; generation: number },
	version: number,
) => `tp:${repository.repository_key}:${repository.generation}:${version}`;

/** Size and checksum of images. An image whose file is gone is left out. */
export async function imageHashes(env: Bindings, ids: readonly string[]) {
	const found = new Map<string, AssetHash>();
	if (!ids.length) return found;
	const { results } = await env.DB.prepare(
		`SELECT a.id,a.mime,a.bytes,h.sha256 FROM tp_assets a LEFT JOIN tp_asset_hashes h ON h.asset=a.id
 WHERE a.id IN (SELECT value FROM json_each(?))`,
	)
		.bind(JSON.stringify([...new Set(ids)]))
		.all<{ id: string; mime: string; bytes: number; sha256: string | null }>();
	for (const { id, mime, bytes, sha256 } of results) {
		let checksum = sha256;
		if (!checksum) {
			// A picture is written once under a new id, so its file is still the one that was used.
			const object = await (env.MEDIA as unknown as AssetBucket).get("articles/" + id);
			if (!object) continue;
			const data = new Uint8Array(await object.arrayBuffer());
			if (data.byteLength !== bytes) continue;
			checksum = await sha256Hex(data);
			await env.DB.prepare(
				"INSERT INTO tp_asset_hashes(asset,sha256) VALUES(?,?) ON CONFLICT(asset) DO NOTHING",
			)
				.bind(id, checksum)
				.run();
		}
		found.set(id, { id, mime, bytes, sha256: checksum });
	}
	return found;
}
interface AssetObject {
	body: ReadableStream<Uint8Array>;
	arrayBuffer(): Promise<ArrayBuffer>;
}
export interface AssetBucket {
	get(key: string): Promise<AssetObject | null>;
}

export interface PushOptions {
	now?: () => number;
	/** The fetch used for Git smart HTTP; defaults to the global fetch. */
	fetch?: typeof fetch;
	signal?: AbortSignal;
}
/** The right to send commits to a repository. Until it is there, nothing can have been sent. */
export const pushCredential = (binding: ArtifactsBinding, prepared: PreparedCommits) =>
	issueToken(binding, prepared.repository.name, "write", WRITE_TTL_SECONDS);
/** Sends prepared commits within `limit` milliseconds. */
export async function push(
	credential: TransportCredential,
	remote: RemoteObjectReader,
	prepared: PreparedCommits,
	limit: number,
	options: PushOptions,
): Promise<PushResult> {
	const timeout = AbortSignal.timeout(limit);
	return pushPrepared(prepared, {
		transport: createSmartHttpTransport({
			now: options.now ?? (() => Date.now()),
			...(options.fetch ? { fetch: options.fetch } : {}),
		}),
		credential,
		remote,
		signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
	});
}
