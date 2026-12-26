import { createBindingObjectReader, readHead } from "@takazudo/zudo-artifacts-store";
import type { Bindings } from "./auth.js";
import { repositoryOf } from "./commits.js";
import { startAgain } from "./githistory.js";
import { recoverVersions, requireArtifacts } from "./saving.js";
import { bringTextsBack } from "./texts.js";
import { report } from "./report.js";

/** How many versions are in Git. */
export interface Copies {
	versions: number;
	copied: number;
	verified: number;
	/** The first posts with a problem, by address only: an administrator may not read somebody's draft. */
	problems: { post: string; problem: string }[];
}
export async function copies({ DB: db }: Bindings): Promise<Copies> {
	const [counts, problems] = await db.batch<Record<string, unknown>>([
		db.prepare(`SELECT (SELECT count(*) FROM tp_versions) versions,
 (SELECT coalesce(sum(copied),0) FROM tp_repositories) copied,
 (SELECT count(*) FROM tp_commits WHERE verified=1) verified`),
		db.prepare(
			"SELECT post,problem FROM tp_repositories WHERE problem IS NOT NULL ORDER BY post LIMIT 10",
		),
	]);
	return {
		...(counts.results[0] as Omit<Copies, "problems">),
		problems: problems.results as unknown as Copies["problems"],
	};
}
/** A few posts at a time. Other ones each time, so that those that can't be read don't keep the rest waiting. */
const some = "ORDER BY random() LIMIT 5";
/**
 * Tries posts with a problem again now. A post gets a new repository when its copies aren't what was
 * saved, or when several tries in a row could not finish. The old repository stays as it is. An account
 * without room has none for a new one either.
 */
export async function copyAgain(env: Bindings) {
	const { DB: db } = env;
	await bringBack(env);
	const broken = `SELECT post FROM tp_repositories WHERE coalesce(leased,0)<=?1 AND (problem='mismatch'
 OR (problem!='account-capacity' AND attempts>=3 AND (target IS NOT NULL OR checked<copied)))`;
	const now = Date.now();
	// A new repository is made from the texts in the database, so all of them have to be there first.
	const { results } = await db
		.prepare(
			`SELECT post FROM tp_versions WHERE in_git=1 AND post IN (${broken}) GROUP BY post ${some}`,
		)
		.bind(now)
		.all<{ post: string }>();
	for (const { post } of results) await bringTextsBack(env, post);
	const ready = `${broken} AND post NOT IN (SELECT post FROM tp_versions WHERE in_git=1)`;
	await db.batch([
		db.prepare(`DELETE FROM tp_commits WHERE post IN (${ready})`).bind(now),
		db
			.prepare(
				`UPDATE tp_repositories SET ${startAgain},lease=NULL,leased=NULL WHERE post IN (${ready})`,
			)
			.bind(now),
		db.prepare("UPDATE tp_repositories SET retry=NULL WHERE retry IS NOT NULL"),
	]);
}

/** Adds the versions that Git has and the database lost. Without a common version, the post gets a new repository. */
async function bringBack(env: Bindings) {
	const { DB: db } = env;
	const { results } = await db
		.prepare(
			"SELECT post,repository_key,generation,head FROM tp_repositories WHERE problem='diverged' ORDER BY random() LIMIT 100",
		)
		.all<{ post: string; repository_key: string; generation: number; head: string | null }>();
	if (!results.length) return;
	// After restoring the database, an operator marks all posts (docs/setup.md). Most of them lack nothing.
	const { binding, namespace } = requireArtifacts(env);
	const remote = createBindingObjectReader(binding);
	const heads = await Promise.all(
		results.map((row) => readHead(remote, repositoryOf(namespace, row)).catch(() => undefined)),
	);
	const complete = results.filter((row, index) => row.head === heads[index]);
	await db
		.prepare(
			"UPDATE tp_repositories SET problem=NULL WHERE problem='diverged' AND post IN (SELECT value FROM json_each(?))",
		)
		.bind(JSON.stringify(complete.map(({ post }) => post)))
		.run();
	for (const { post } of results.filter((row) => !complete.includes(row)).slice(0, 5))
		try {
			if ((await recoverVersions(env, post)) !== null) continue;
			if (!(await bringTextsBack(env, post))) continue;
			await db.batch([
				// Another "Try again" may have started the copies again meanwhile.
				db
					.prepare(
						"DELETE FROM tp_commits WHERE post=?1 AND EXISTS(SELECT 1 FROM tp_repositories WHERE post=?1 AND problem='diverged')",
					)
					.bind(post),
				db
					.prepare(
						`UPDATE tp_repositories SET ${startAgain},lease=NULL,leased=NULL WHERE post=? AND problem='diverged'`,
					)
					.bind(post),
			]);
		} catch (error) {
			report("versions that only Git has", error);
		}
}

const reason: Record<string, string> = {
	diverged:
		"Git has versions that the database lost. Saving is stopped until they are back. Choose “Try again”.",
	mismatch: "The copy differs from the saved text.",
	"repository-capacity": "The repository is full.",
	"account-capacity": "The Cloudflare account has no room or operations left.",
	transient: "Cloudflare Artifacts didn’t answer.",
	"credential-expired": "Cloudflare Artifacts didn’t answer in time.",
};
const number = (n: number) => n.toLocaleString("en-US");
/** The "Saved versions" section of Team settings. */
export function CopiesBox({ status, ready }: { status: Copies; ready: boolean }) {
	const { versions, copied, verified, problems } = status;
	const done = verified >= versions;
	return (
		<>
			<h2>Saved versions</h2>
			<form id="copy" method="post" action="/?view=team" hidden />
			<section class="box" id="copies">
				<div class="line">
					<div>
						<strong>Git</strong>
						<em>
							{!ready
								? "Cloudflare Artifacts isn’t set up for this site, so nothing can be saved."
								: done
									? versions
										? `Every saved version is in Git and checked (${number(versions)}).`
										: "Nothing is saved yet."
									: `${number(copied)} of ${number(versions)} saved versions are in Git, ${number(verified)} are checked. The older ones are copied while people use the site.`}
						</em>
						{problems.map(({ post, problem }) => (
							<em key={post}>
								Post {post}: {reason[problem] ?? "The copy was refused."}
							</em>
						))}
					</div>
					{ready && (!done || problems.length > 0) && (
						<button class="outlined" type="submit" form="copy" name="action" value="copy">
							{problems.length ? "Try again" : "Copy now"}
						</button>
					)}
				</div>
			</section>
		</>
	);
}
