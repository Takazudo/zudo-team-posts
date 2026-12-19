import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";
import {
	createMemoryArtifactsBinding,
	createMemoryGitRemote,
	deliveryStoreConformance,
} from "@takazudo/zudo-artifacts-store/testing";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import {
	deliverGitHistory,
	gitDeliveryStore,
	gitHistoryRoute,
} from "../packages/zudo-team-posts/dist/delivery.js";
import {
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { migrate, post, seed, worker } from "../scripts/local.mjs";

const key = () => crypto.randomUUID();
const fields = (body, title = "Harbour notes") => ({
	title,
	summary: "Delivery test",
	topic: "Design",
	body,
});

const opened = [];
after(() => Promise.all(opened.map((m) => m.dispose())));

// The shared package's DeliveryStore conformance suite against the 0009 tables.
for (const c of deliveryStoreConformance(async () => {
	const mf = new Miniflare(
		convertV4MiniflareOptions({
			modules: true,
			script: "export default { fetch() { return new Response(null) } }",
			d1Databases: ["DB"],
			compatibilityDate: "2026-07-01",
		}),
	);
	opened.push(mf);
	const db = await mf.getD1Database("DB");
	await migrate(db);
	await db.batch([
		db.prepare(
			"INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES('u','U','u@example.test',1,'x','x')",
		),
		db.prepare("INSERT INTO tp_members(id,role,changed_by) VALUES('u','admin','u')"),
	]);
	const known = new Set();
	return {
		store: gitDeliveryStore(db),
		async enqueue(intent) {
			const k = intent.repositoryKey;
			if (!known.has(k)) {
				known.add(k);
				await db.batch([
					db.prepare("INSERT INTO tp_posts(id,owner,client) VALUES(?,'u','')").bind(k),
					db
						.prepare(
							"INSERT INTO tp_git_repos(post,repository_key,generation,opted_by) VALUES(?,?,?,'u')",
						)
						.bind(k, k, intent.destinationGeneration),
				]);
			}
			await db
				.prepare(`INSERT INTO tp_git_intents(operation_id,post,version,repository_key,generation,sequence,ownership_scope,
 aggregate_id,source_revision,snapshot_ref,snapshot_digest,manifest,author,committer,message,trailers) VALUES(?,?,?,?,?,?,?,?,?,?,?,'{}',?,?,?,?)`)
				.bind(
					intent.operationId,
					k,
					intent.sequence,
					k,
					intent.destinationGeneration,
					intent.sequence,
					intent.ownershipScope,
					intent.aggregateId,
					intent.sourceRevision,
					intent.snapshotRef,
					intent.snapshotDigest,
					JSON.stringify(intent.author),
					JSON.stringify(intent.committer),
					intent.message,
					JSON.stringify(intent.trailers),
				)
				.run();
		},
		async state(id) {
			return (
				(await db
					.prepare("SELECT state FROM tp_git_intents WHERE operation_id=?")
					.bind(id)
					.first("state")) ?? undefined
			);
		},
		async head(k) {
			return (
				(await db
					.prepare("SELECT head FROM tp_git_repos WHERE repository_key=?")
					.bind(k)
					.first("head")) ?? null
			);
		},
	};
}))
	test("conformance: " + c.name, async () => {
		await c.run();
	});

async function setup(t, { binding = true } = {}) {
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
	const slice = (advance = 0) => {
		clock += advance;
		return deliverGitHistory(env, { now: () => clock, fetch });
	};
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

test("an opted-in Save reaches Git through the binding; autosaves do not", async (t) => {
	const { kit, db, slice, optIn, commits, repoKey } = await setup(t);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("One"), key: key() });
	await optIn(id);
	await kit.sync(id, { revision: 1, fields: fields("One!"), key: key() });
	assert.equal((await slice()).outcome, "idle");
	await kit.checkpoint(id, { head: 0, revision: 2, name: "First outline", key: key() });
	const report = await slice();
	assert.deepEqual(report.entries.map((e) => e.action), ["delivered"], JSON.stringify(report));
	const log = commits(id);
	assert.equal(log.length, 1);
	assert.match(log[0].text, /\n\nFirst outline\n/);
	const repo = await db
		.prepare("SELECT head,head_sequence FROM tp_git_repos WHERE repository_key=?")
		.bind(repoKey(id))
		.first();
	assert.equal(repo.head, log[0].oid);
	assert.equal(repo.head_sequence, 1);
});

test("without the binding delivery is disabled and intents wait", async (t) => {
	const { kit, db, slice, optIn } = await setup(t, { binding: false });
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Waiting"), key: key() });
	await optIn(id);
	await kit.checkpoint(id, { head: 0, revision: 1, name: "Waiting", key: key() });
	assert.equal((await slice()).outcome, "disabled");
	assert.equal(
		await db.prepare("SELECT state FROM tp_git_intents WHERE post=?").bind(id).first("state"),
		"queued",
	);
});

test("History shows each version's Git status", async (t) => {
	const { mf, db, url, kit, admin, slice, optIn } = await setup(t);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Status"), key: key() });
	await kit.checkpoint(id, { head: 0, revision: 1, name: "Before opting in", key: key() });
	await optIn(id);
	await kit.sync(id, { revision: 1, base: 1, fields: fields("Status two"), key: key() });
	const s = await kit.draft(id);
	await kit.checkpoint(id, { head: 1, revision: s.revision, name: "Opted in", key: key() });
	const statuses = async () =>
		Object.fromEntries(
			(await kit.timeline(id))
				.filter((e) => e.kind === "checkpoint")
				.map((e) => [e.version, e.git]),
		);
	const page = async () =>
		(
			await mf.dispatchFetch(new URL("/?view=history&layout=rows&id=" + id, url), {
				headers: { cookie: admin },
			})
		).text();
	assert.deepEqual(await statuses(), { 1: null, 2: "pending" });
	assert.match(await page(), /class="event-git" data-git="pending">Waiting for Git history</);
	await slice();
	assert.deepEqual(await statuses(), { 1: null, 2: "kept" });
	assert.match(await page(), /data-git="kept">In Git history</);
	// A refused delivery needs attention.
	await kit.sync(id, { revision: s.revision, fields: fields("Status three"), key: key() });
	const next = await kit.draft(id);
	await kit.checkpoint(id, { head: 2, revision: next.revision, name: "Refused", key: key() });
	await db
		.prepare("UPDATE tp_git_intents SET state='conflict' WHERE post=? AND version=3")
		.bind(id)
		.run();
	assert.deepEqual(await statuses(), { 1: null, 2: "kept", 3: "attention" });
	assert.match(await page(), /data-git="attention">Git history needs attention</);
});

test("owner and co-editors get read access and exports; other members do not", async (t) => {
	const { kit, env, admin, mina, coeditor, request, slice, optIn } = await setup(t);
	const media = memberMedia(env, request(admin));
	const bytes = readFileSync("scripts/studio/zudo-team-posts-slack.png");
	const asset = await media.upload(new File([bytes], "logo.png", { type: "image/png" }), "Logo", "Work");
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields("![Logo](asset:" + asset + ")"),
		key: key(),
	});
	await optIn(id);
	await kit.checkpoint(id, { head: 0, revision: 1, name: "With image", key: key() });
	await slice();
	const access = (cookie) =>
		gitHistoryRoute(request(cookie, "/git?action=access&id=" + id), env);
	const exported = (cookie) =>
		gitHistoryRoute(request(cookie, "/git?action=export&version=1&id=" + id, "GET"), env);
	assert.equal((await access(mina)).status, 404, "a member who is not an editor");
	assert.equal((await exported(mina)).status, 404);
	assert.equal((await access("")).status, 401, "no session, no access");
	await memberArticles(env, request(admin)).share(id, coeditor, true, 1);
	for (const cookie of [admin, mina]) {
		const response = await access(cookie);
		assert.equal(response.status, 200);
		const body = await response.json();
		assert.match(body.remote, /\S/);
		assert.match(body.token, /\S/);
		assert.ok(Date.parse(body.expiresAt) > Date.now());
		assert.equal(response.headers.get("cache-control"), "private, no-store");
	}
	const zip = await exported(admin);
	assert.equal(zip.status, 200);
	assert.equal(zip.headers.get("content-type"), "application/zip");
	const archive = Buffer.from(await zip.arrayBuffer());
	assert.equal(archive.readUInt32LE(0), 0x04034b50);
	const text = archive.toString("latin1");
	assert.ok(text.includes("article.md"));
	assert.ok(text.includes("assets/" + asset + ".png"));
	const stored = Buffer.from(await (await env.MEDIA.get("articles/" + asset)).arrayBuffer());
	assert.ok(archive.includes(stored), "asset bytes hydrated from storage");
	assert.match(text, /"complete":true/);
});
