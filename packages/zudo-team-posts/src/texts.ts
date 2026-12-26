import {
	type ArtifactsBinding,
	ArtifactsStoreError,
	type CommitTrailer,
	createBindingObjectReader,
	readCommittedFile,
	type RemoteObjectReader,
	type RepositoryIdentity,
} from "@takazudo/zudo-artifacts-store";
import type { Bindings } from "./auth.js";
import { type GitHistoryBindings, repositoryOf } from "./commits.js";
import { ArticleError } from "./content.js";
import type { Fields } from "./fields.js";
import { ARTICLE_PATH, parseArticleFile } from "./githistory.js";
import { report } from "./report.js";

/**
 * An operator can remove the text of old versions from the database, once Git has
 * it (tp_old_texts). `in_git` marks those versions, and their text is read from Git.
 */
export interface StoredText extends Fields {
	version: number;
	in_git: number;
}
interface Commit {
	commit_oid: string;
	/** SHA-256 of the file. */
	digest: string;
	trailers: string;
}

/** The text in a commit, or null when the file isn't the one that was saved. */
export async function committedFields(
	remote: RemoteObjectReader,
	repository: RepositoryIdentity,
	{ commit_oid: commit, digest: sha256, trailers }: Commit,
): Promise<Fields | null> {
	try {
		const bytes = await readCommittedFile({ remote, repository, commit, path: ARTICLE_PATH, sha256 });
		return parseArticleFile(
			new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes),
			JSON.parse(trailers) as CommitTrailer[],
		);
	} catch (error) {
		if (error instanceof ArtifactsStoreError && error.errorClass === "integrity") return null;
		throw error;
	}
}
function artifacts(env: Bindings) {
	const { ARTIFACTS: binding, ARTIFACTS_NAMESPACE: namespace } = env as GitHistoryBindings;
	return binding && namespace ? { binding: binding as ArtifactsBinding, namespace } : null;
}
/** Reads the texts of versions from Git. The titles and so on are in the database too, and have to match. */
async function readTexts(env: Bindings, post: string, rows: readonly StoredText[]) {
	const git = artifacts(env);
	if (!git) throw Error("Missing Artifacts bindings");
	const { results } = await env.DB.prepare(
		`SELECT c.version,c.commit_oid,c.digest,c.trailers,r.repository_key,r.generation FROM tp_commits c
 JOIN tp_repositories r ON r.post=c.post WHERE c.post=? AND c.version IN (SELECT value FROM json_each(?))`,
	)
		.bind(post, JSON.stringify(rows.map(({ version }) => version)))
		.all<Commit & { version: number; repository_key: string; generation: number }>();
	const commits = new Map(results.map((commit) => [commit.version, commit]));
	const remote = createBindingObjectReader(git.binding);
	return Promise.all(
		rows.map(async (row) => {
			const commit = commits.get(row.version);
			const found =
				commit && (await committedFields(remote, repositoryOf(git.namespace, commit), commit));
			if (
				!found ||
				found.title !== row.title ||
				found.summary !== row.summary ||
				found.topic !== row.topic
			)
				throw Error(`Git doesn’t have the text of version ${row.version}`);
			return found.body;
		}),
	);
}
/** Puts the texts that are only in Git into `rows`. */
export async function fillTexts(env: Bindings, post: string, rows: readonly StoredText[]) {
	const missing = rows.filter((row) => row.in_git);
	if (!missing.length) return;
	try {
		const bodies = await readTexts(env, post, missing);
		missing.forEach((row, index) => {
			row.body = bodies[index];
		});
	} catch (error) {
		report("reading an old version from Git", error);
		throw new ArticleError("unread", "This version can’t be read from Git right now. Try again in a moment");
	}
}
const BATCH = 20;
/** Copies texts from Git back into the database: those of one post, or a part of all of them. */
async function bring(env: Bindings, post?: string) {
	const { DB: db } = env;
	const where = post
		? "v.in_git=1 AND v.post=?1"
		: "v.in_git=1 AND ?1 IS NULL AND EXISTS(SELECT 1 FROM tp_text_return)";
	let after = 0;
	let found = 0;
	let complete = true;
	const until = Date.now() + 10_000;
	for (;;) {
		const { results } = await db
			.prepare(
				`SELECT v.seq,v.post,v.version,v.title,v.summary,v.topic,v.body,v.in_git FROM tp_versions v
 WHERE ${where} AND v.seq>?2 ORDER BY v.seq LIMIT ${BATCH}`,
			)
			.bind(post ?? null, after)
			.all<StoredText & { seq: number; post: string }>();
		if (!results.length) return { found, complete };
		if (Date.now() > until) return { found, complete: false };
		after = results[results.length - 1].seq;
		const steps = await Promise.all(
			results.map(async (row) => {
				try {
					const [body] = await readTexts(env, row.post, [row]);
					return db
						.prepare("UPDATE tp_versions SET body=?,in_git=0 WHERE seq=? AND in_git=1")
						.bind(body, row.seq);
				} catch (error) {
					report("bringing a text back from Git", error);
					return null;
				}
			}),
		);
		const updates = steps.filter((step) => step !== null);
		if (updates.length < results.length) complete = false;
		if (updates.length) await db.batch(updates);
		found += updates.length;
	}
}
/** Brings all texts of a post back. Returns whether none is left in Git only. */
export const bringTextsBack = async (env: Bindings, post: string) =>
	(await bring(env, post)).complete;

/** How long texts that Git doesn't give back wait for the next try. */
const PAUSE_MS = 15 * 60_000;
const paused = new WeakMap<object, number>();
export const textsPaused = ({ DB: db }: Bindings, now: number) => now < (paused.get(db) ?? 0);
/** Goes on with all texts while an operator asks for them (tp_text_return). */
export async function bringAllBack(env: Bindings, now: number) {
	const { DB: db } = env;
	if (textsPaused(env, now)) return;
	const asked = await db.prepare("SELECT 1 FROM tp_text_return").first();
	if (!asked) return;
	const { found, complete } = await bring(env);
	// The wish ends with the last text, because looking for one reads all versions.
	if (complete)
		await db
			.prepare("DELETE FROM tp_text_return WHERE NOT EXISTS(SELECT 1 FROM tp_versions WHERE in_git=1)")
			.run();
	else if (!found) paused.set(db, now + PAUSE_MS);
}
