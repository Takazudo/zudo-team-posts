// Shared fixture for the tests of the Git copies: a local installation with an
// in-memory Artifacts binding and Git remote, and a controllable clock.
import { generationRepositoryName } from "@takazudo/zudo-artifacts-store";
import {
	createMemoryArtifactsBinding,
	createMemoryGitRemote,
} from "@takazudo/zudo-artifacts-store/testing";
import { deliverGitHistory } from "../packages/zudo-team-posts/dist/delivery.js";
import {
	memberArticles,
	memberLifecycle,
} from "../packages/zudo-team-posts/dist/server.js";
import { migrate, post, seed, worker } from "../scripts/local.mjs";

export const key = () => crypto.randomUUID();
export const fields = (body, title = "Harbour notes") => ({
	title,
	summary: "Copy test",
	topic: "Design",
	body,
});

export async function setup(t, { until } = {}) {
	// Without a namespace the app itself copies nothing, so that each test decides when.
	const mf = await worker(false, undefined, [], undefined, undefined, {
		ARTIFACTS_NAMESPACE: "",
	});
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db, false, until);
	const url = await mf.ready;
	const admin = await seed(mf, "Kit Vale");
	await post(mf, { action: "invite", email: "mina@example.test" }, admin);
	const mina = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	const lookup = (email) =>
		db.prepare("SELECT id FROM user WHERE email=?").bind(email).first("id");
	const owner = await lookup("admin@example.test");
	const coeditor = await lookup("mina@example.test");
	let clock = Date.now();
	const remote = createMemoryGitRemote({ now: () => clock });
	const env = {
		...(await mf.getBindings()),
		ARTIFACTS: createMemoryArtifactsBinding(remote),
		ARTIFACTS_NAMESPACE: "default",
	};
	const request = (cookie, path = "/", method = "POST") =>
		new Request(new URL(path, url), {
			method,
			headers: { cookie, origin: url.origin },
		});
	const kit = memberLifecycle(env, request(admin));
	const share = (id, member, allowed, expected) =>
		memberArticles(env, request(admin)).share(id, member, allowed, expected);

	const git = (input, init) =>
		remote.fetch(String(input instanceof Request ? input.url : input), init);
	/** Copies what is due, `advance` milliseconds after the last time. */
	const copy = (advance = 0, options = {}) => {
		clock += advance;
		return deliverGitHistory(env, { now: () => clock, fetch: git, ...options });
	};
	const run = (sql, ...values) =>
		db
			.prepare(sql)
			.bind(...values)
			.run();
	const all = async (sql, ...values) =>
		(
			await db
				.prepare(sql)
				.bind(...values)
				.all()
		).results;
	const state = async (id) =>
		(await all("SELECT * FROM tp_repositories WHERE post=?", id))[0];
	const stored = (id) =>
		all("SELECT * FROM tp_commits WHERE post=? ORDER BY version", id);
	/** The name of the repository of a post, now or in an earlier generation. */
	const repository = async (id, generation) => {
		const row = await state(id);
		return generationRepositoryName(
			"tp",
			row.repository_key.slice(3),
			generation ?? row.generation,
		);
	};
	/** The commits of a repository, the oldest first. */
	const commits = (name) => {
		const out = [];
		for (let oid = remote.head(name); oid; ) {
			const text = new TextDecoder().decode(remote.object(name, oid).content);
			out.push({ oid, text, subject: text.match(/\n\n([^\n]*)/)[1] });
			oid = text.match(/^parent ([0-9a-f]{40})$/m)?.[1] ?? null;
		}
		return out.reverse();
	};
	/** Saves a new version of a post, or of a new one, and returns its id. */
	const save = async (id, content, name = "", who = kit) => {
		const revision = id ? (await who.draft(id)).revision : 0;
		const synced = await who.sync(id, {
			revision,
			fields: typeof content === "string" ? fields(content) : content,
			key: key(),
		});
		const { head } = await who.draft(synced.id);
		await who.checkpoint(synced.id, {
			head,
			revision: synced.revision,
			name,
			key: key(),
		});
		return synced.id;
	};
	return {
		mf,
		db,
		env,
		url,
		admin,
		mina,
		owner,
		coeditor,
		request,
		kit,
		remote,
		git,
		copy,
		run,
		all,
		state,
		stored,
		repository,
		commits,
		save,
		share,
	};
}
