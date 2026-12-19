import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { migrate, post, seed, worker } from "../scripts/local.mjs";
import {
	canonicalJson,
	renderArticle,
	sha256Hex,
	snapshotManifest,
} from "../packages/zudo-team-posts/dist/githistory.js";
import {
	agentArticles,
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";

const key = () => crypto.randomUUID();
const fields = (body, title = "Harbour notes") => ({
	title,
	summary: "Capture test",
	topic: "Design",
	body,
});

async function setup(t) {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const env = await mf.getBindings(),
		url = await mf.ready;
	const admin = await seed(mf, "Kit Vale");
	await post(mf, { action: "invite", email: "mina@example.test" }, admin);
	const coeditor = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	const lookup = (email) =>
		db.prepare("SELECT id FROM user WHERE email=?").bind(email).first("id");
	const ids = {
		owner: await lookup("admin@example.test"),
		coeditor: await lookup("mina@example.test"),
	};
	const request = (cookie) =>
		new Request(url, { method: "POST", headers: { cookie, origin: url.origin } });
	const kit = memberLifecycle(env, request(admin));
	const intents = (id) =>
		db
			.prepare("SELECT * FROM tp_git_intents WHERE post=? ORDER BY version")
			.bind(id)
			.all()
			.then((r) => r.results);
	const optIn = (id) =>
		db
			.prepare(
				"INSERT INTO tp_git_repos(post,repository_key,opted_by) VALUES(?,?,?)",
			)
			.bind(id, "tp-" + id.replaceAll("-", "").slice(0, 32), ids.owner)
			.run();
	return { mf, db, env, url, ids, admin, coeditor, request, kit, intents, optIn };
}

test("canonical serialization matches the shared package's vectors", async () => {
	// Vectors produced by @takazudo/zudo-artifacts-store canonicalJson/canonicalDigest.
	const sample = { b: [1, "é", { z: null, a: true }], a: 'line\n"q"', 日本: 0 };
	assert.equal(
		await sha256Hex(canonicalJson(sample)),
		"a787360df47e320cf649a62590ab92cd9b0e46f3318217f8cca2b920630940cb",
	);
	const manifest = await snapshotManifest(
		{ title: "T", summary: "S", topic: "P", body: "Hello" },
		[
			{ id: "b", bytes: 3, sha256: "a".repeat(64) },
			{ id: "a", bytes: 2, sha256: "b".repeat(64) },
		],
	);
	assert.equal(
		await sha256Hex(canonicalJson(manifest)),
		"3dfe1ba20cc9591e7f4caa95e411a22e9828be71604b141d78e5932185f3d2ca",
	);
	assert.throws(() => canonicalJson({ n: 1.5 }), /non-integer/);
	assert.equal(
		renderArticle({ title: 'A "q"', summary: "", topic: "x", body: "b" }),
		'---\ntitle: "A \\"q\\""\nsummary: ""\ntopic: "x"\n---\nb\n',
	);
});

test("posts that are not opted in record no intents", async (t) => {
	const { kit, db } = await setup(t);
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields("Plain"),
		key: key(),
	});
	await kit.checkpoint(id, { head: 0, revision: 1, name: "One", key: key() });
	await kit.publish(id, { head: 1, revision: 1, key: key() });
	assert.equal(
		await db.prepare("SELECT count(*) n FROM tp_git_intents").first("n"),
		0,
	);
});

test("explicit saves and publication capture exactly one intent per content version", async (t) => {
	const { kit, db, ids, intents, optIn, admin, request, env } = await setup(t);
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields("First"),
		key: key(),
	});
	await optIn(id);
	await kit.checkpoint(id, {
		head: 0,
		revision: 1,
		name: "  First outline ",
		notes: "Editors only",
		key: key(),
	});
	let rows = await intents(id);
	assert.equal(rows.length, 1);
	const [first] = rows;
	const manifest = JSON.parse(first.manifest);
	assert.equal(first.manifest, canonicalJson(manifest));
	assert.equal(first.snapshot_digest, await sha256Hex(first.manifest));
	assert.equal(
		manifest.files[0].sha256,
		await sha256Hex(renderArticle(fields("First"))),
	);
	assert.equal(first.message, "First outline\n\nEditors only");
	assert.equal(first.sequence, 1);
	assert.equal(first.source_revision, "1");
	assert.equal(first.state, "queued");
	assert.match(first.operation_id, /^tp:tp-[0-9a-f]{32}:0:1$/);
	const author = JSON.parse(first.author);
	assert.match(author.email, /^m-[0-9a-f]{32}@members\.invalid$/);
	assert.equal(author.timezone, "+0000");
	for (const value of Object.values(first))
		assert.ok(!String(value).includes(ids.owner), "no member id");
	assert.ok(!JSON.stringify(first).includes("admin@example.test"));
	assert.deepEqual(JSON.parse(first.trailers), [
		{ key: "Team-Posts-Version", value: "1" },
		{ key: "Team-Posts-Kind", value: "named" },
	]);

	// Publishing the unchanged head reuses version 1: no new intent.
	await kit.publish(id, { head: 1, revision: 1, key: key() });
	assert.equal((await intents(id)).length, 1);

	// A permission-only version needs no intent and does not fail.
	await memberArticles(env, request(admin)).share(id, ids.coeditor, true, 1);
	assert.equal(
		await db.prepare("SELECT head FROM tp_posts WHERE id=?").bind(id).first("head"),
		2,
	);
	assert.equal((await intents(id)).length, 1);

	// Update records one implicit checkpoint and one intent.
	await kit.sync(id, { revision: 1, base: 2, fields: fields("Second"), key: key() });
	const state = await kit.draft(id);
	await kit.publish(id, { head: 2, revision: state.revision, key: key() });
	rows = await intents(id);
	assert.equal(rows.length, 2);
	assert.equal(rows[1].version, 3);
	assert.equal(rows[1].message, "Updated for team");
	assert.match(rows[1].trailers, /"publish"/);
	assert.equal(JSON.parse(rows[1].author).email, author.email);
	// The same member gets an unrelated address on another post.
	const other = await kit.sync(undefined, { revision: 0, fields: fields("Other"), key: key() });
	await optIn(other.id);
	await kit.checkpoint(other.id, { head: 0, revision: 1, name: "Other", key: key() });
	assert.notEqual(JSON.parse((await intents(other.id))[0].author).email, author.email);
});

test("a content version for an opted-in post without an intent is refused", async (t) => {
	const { kit, db, ids, optIn } = await setup(t);
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields("Guarded"),
		key: key(),
	});
	await kit.checkpoint(id, { head: 0, revision: 1, name: "Before", key: key() });
	await optIn(id);
	await assert.rejects(
		db
			.prepare(
				"INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live) VALUES(?,2,?,'t','','','changed','[]',0)",
			)
			.bind(id, ids.owner)
			.run(),
		/missing delivery intent/,
	);
	// Identical content (the sharing shape) is accepted without an intent.
	await db
		.prepare(
			"INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live) SELECT post,2,actor,title,summary,topic,body,assets,0 FROM tp_versions WHERE post=? AND version=1",
		)
		.bind(id)
		.run();
});

test("versions and captured intents are immutable; delivery columns are not", async (t) => {
	const { kit, db, intents, optIn } = await setup(t);
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields("Fixed"),
		key: key(),
	});
	await optIn(id);
	await kit.checkpoint(id, { head: 0, revision: 1, name: "Fixed", key: key() });
	const run = (sql) => db.prepare(sql).bind(id).run();
	await assert.rejects(run("UPDATE tp_versions SET body='x' WHERE post=?"), /immutable/);
	await assert.rejects(run("DELETE FROM tp_versions WHERE post=?"), /immutable/);
	await assert.rejects(run("UPDATE tp_git_intents SET manifest='{}' WHERE post=?"), /immutable/);
	await assert.rejects(run("UPDATE tp_git_intents SET message='x' WHERE post=?"), /immutable/);
	await assert.rejects(run("DELETE FROM tp_git_intents WHERE post=?"), /immutable/);
	await run("UPDATE tp_git_intents SET state='leased',attempts=1,lease_token='t' WHERE post=?");
	assert.equal((await intents(id))[0].state, "leased");
	// The history fixture backdates `recorded`, which is not part of the snapshot.
	await run("UPDATE tp_versions SET recorded=1 WHERE post=?");
});

test("asset hashes are recorded at upload and filled for historic assets", async (t) => {
	const { kit, db, env, request, admin, intents, optIn } = await setup(t);
	const media = memberMedia(env, request(admin));
	const bytes = readFileSync("scripts/studio/zudo-team-posts-slack.png");
	const asset = await media.upload(
		new File([bytes], "logo.png", { type: "image/png" }),
		"Logo",
		"Work",
	);
	const stored = await db
		.prepare("SELECT h.sha256,a.bytes FROM tp_asset_hashes h JOIN tp_assets a ON a.id=h.asset WHERE a.id=?")
		.bind(asset)
		.first();
	const object = await (await env.MEDIA.get("articles/" + asset)).arrayBuffer();
	assert.equal(stored.sha256, createHash("sha256").update(Buffer.from(object)).digest("hex"));
	await assert.rejects(
		db.prepare("UPDATE tp_asset_hashes SET sha256=? WHERE asset=?").bind("0".repeat(64), asset).run(),
		/immutable/,
	);
	// Simulate an asset uploaded before 0009.
	await db.prepare("DELETE FROM tp_asset_hashes WHERE asset=?").bind(asset).run();
	const body = "![Logo](asset:" + asset + ")";
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields(body),
		key: key(),
	});
	await optIn(id);
	await kit.checkpoint(id, { head: 0, revision: 1, name: "With image", key: key() });
	const [row] = await intents(id);
	assert.deepEqual(JSON.parse(row.manifest).assets.assets, [
		{
			id: asset,
			path: "assets/" + asset + ".png",
			byteLength: stored.bytes,
			sha256: stored.sha256,
			mediaType: "image/png",
		},
	]);
	assert.equal(
		await db.prepare("SELECT sha256 FROM tp_asset_hashes WHERE asset=?").bind(asset).first("sha256"),
		stored.sha256,
	);
});

test("agent updates capture intents without the byline or client", async (t) => {
	const { db, env, ids, intents, optIn } = await setup(t);
	const agent = agentArticles(env, async () => ({
		member: ids.owner,
		client: "client-x",
		scopes: ["read", "draft", "publish"],
		expiresAt: Date.now() + 10000,
	}));
	const created = await agent.save(
		{ title: "Bot note", body: "One", agentName: "Notebook" },
		{ expected: 0, publish: false, key: key() },
	);
	await optIn(created.id);
	await agent.save(
		{ title: "Bot note", body: "Two" },
		{ id: created.id, expected: 1, publish: false, key: key() },
	);
	const rows = await intents(created.id);
	assert.equal(rows.length, 1);
	assert.match(rows[0].trailers, /"agent"/);
	assert.equal(rows[0].message, "Version 2");
	assert.ok(!JSON.stringify(rows[0]).includes("Notebook"));
	assert.ok(!JSON.stringify(rows[0]).includes("client-x"));
	assert.equal(
		await db.prepare("SELECT count(*) n FROM tp_versions WHERE post=?").bind(created.id).first("n"),
		2,
	);
});

test("0009 rolls back and reapplies cleanly", async (t) => {
	const { db } = await setup(t);
	const down = readFileSync("packages/zudo-team-posts/migrations/0009.down.sql", "utf8");
	await db.batch([
		...down.split("\n-- next\n").map((sql) => db.prepare(sql)),
		db.prepare("DELETE FROM tp_migrations WHERE id='0009'"),
	]);
	assert.equal(
		await db
			.prepare(
				"SELECT count(*) n FROM sqlite_schema WHERE name IN ('tp_git_settings','tp_git_repos','tp_git_intents','tp_git_due','tp_asset_hashes','tp_asset_hash_fixed','tp_asset_hash_drop','tp_version_fixed','tp_version_kept','tp_intent_fixed','tp_intent_kept','tp_git_capture')",
			)
			.first("n"),
		0,
	);
	await migrate(db);
	assert.equal(
		(await db.prepare("SELECT salt FROM tp_git_settings").first("salt")).length,
		64,
	);
});

test("explicit lifecycle operations still work on opted-in posts", async (t) => {
	const { kit, db, ids, intents, optIn, env, request, admin } = await setup(t);
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields("Lifecycle"),
		key: key(),
	});
	await optIn(id);
	await kit.checkpoint(id, { head: 0, revision: 1, name: "One", key: key() });
	await kit.publish(id, { head: 1, revision: 1, key: key() });
	// Move to draft and republish only move the publication pointer.
	await kit.withdraw(id, { published: 1 });
	await kit.publish(id, { head: 1, revision: 1, key: key() });
	// Restore creates a draft state, never a version or intent.
	const state = await kit.draft(id);
	await kit.restore(id, { from: { version: 1 }, revision: state.revision, key: key() });
	assert.equal((await intents(id)).length, 1);
	// Sharing and revoking a co-editor keep versions and intents.
	const articles = memberArticles(env, request(admin));
	await articles.share(id, ids.coeditor, true, 1);
	await db
		.prepare("UPDATE tp_members SET role='revoked',changed_by=? WHERE id=?")
		.bind(ids.owner, ids.coeditor)
		.run();
	assert.equal(
		await db.prepare("SELECT count(*) n FROM tp_versions WHERE post=?").bind(id).first("n"),
		2,
	);
	// The local fixture reset rolls every migration back and reapplies it.
	await migrate(db, true);
	assert.equal(
		await db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name IN ('tp_versions','tp_git_intents')").first("n"),
		0,
	);
	await migrate(db);
	assert.equal(await db.prepare("SELECT count(*) n FROM tp_git_intents").first("n"), 0);
});
