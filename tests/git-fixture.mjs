// Shared fixture for the Git history tests: a local installation with an
// in-memory Artifacts binding and Git remote, and a controllable clock.
import {
	createMemoryArtifactsBinding,
	createMemoryGitRemote,
} from "@takazudo/zudo-artifacts-store/testing";
import { deliverGitHistory } from "../packages/zudo-team-posts/dist/delivery.js";
import { memberLifecycle } from "../packages/zudo-team-posts/dist/server.js";
import { migrate, post, seed, worker } from "../scripts/local.mjs";

export const key = () => crypto.randomUUID();
export const fields = (body, title = "Harbour notes") => ({
	title,
	summary: "Delivery test",
	topic: "Design",
	body,
});

export async function setup(t, { binding = true } = {}) {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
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
	const remote = createMemoryGitRemote();
	const env = {
		...(await mf.getBindings()),
		...(binding
			? { ARTIFACTS: createMemoryArtifactsBinding(remote), ARTIFACTS_NAMESPACE: "default" }
			: {}),
	};
	const request = (cookie, path = "/", method = "POST") =>
		new Request(new URL(path, url), {
			method,
			headers: { cookie, origin: url.origin },
		});
	const kit = memberLifecycle(env, request(admin));
	let clock = Date.now();
	const fetch = (input, init) => remote.fetch(String(input instanceof Request ? input.url : input), init);
	const slice = Object.assign(
		(advance = 0) => {
			clock += advance;
			return deliverGitHistory(env, { now: () => clock, fetch });
		},
		{ fetch },
	);
	const repoKey = (id) => "tp-" + id.replaceAll("-", "").slice(0, 32);
	const optIn = (id) =>
		db
			.prepare("INSERT INTO tp_git_repos(post,repository_key,opted_by) VALUES(?,?,?)")
			.bind(id, repoKey(id), owner)
			.run();
	const commits = (id) => {
		const name = repoKey(id);
		const out = [];
		for (let oid = remote.head(name); oid; ) {
			const text = new TextDecoder().decode(remote.object(name, oid).content);
			out.push({ oid, text });
			oid = text.match(/^parent ([0-9a-f]{40})$/m)?.[1] ?? null;
		}
		return out.reverse();
	};
	return { mf, db, env, url, admin, mina, owner, coeditor, request, kit, remote, slice, optIn, commits, repoKey };
}
