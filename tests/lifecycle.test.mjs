import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { worker, migrate, seed, post } from "../scripts/local.mjs";
import {
	memberArticles,
	memberLifecycle,
} from "../packages/zudo-team-posts/dist/server.js";

const fields = (body, title = "Harbour notes") => ({
	title,
	summary: "Fold test",
	topic: "Design",
	body,
});
const key = () => crypto.randomUUID();
const migrationDir = "packages/zudo-team-posts/migrations/";
const checksum = (id) =>
	createHash("sha256")
		.update(readFileSync(migrationDir + id + ".sql", "utf8"))
		.update(readFileSync(migrationDir + id + ".down.sql", "utf8"))
		.digest("hex");

const steps = (db, file) =>
	readFileSync(migrationDir + file, "utf8")
		.split("\n-- next\n")
		.map((q) => db.prepare(q));

async function setup(t, until = "0013") {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db, false, until);
	// Signing in reads the member's theme and inviting stores the email, so an
	// older schema borrows both for the seeding; the upgrade test drops them again.
	if (until < "0011")
		await db.batch(
			["0011.sql", "0013.sql"].flatMap((file) => steps(db, file)),
		);
	const env = await mf.getBindings(),
		url = await mf.ready;
	const admin = await seed(mf, "Kit Vale");
	const join = async (email) => {
		await post(mf, { action: "invite", email }, admin);
		const result = await post(mf, {
			action: "verify",
			code: mf.messages.at(-1).code,
		});
		return result.headers.get("set-cookie").split(";")[0];
	};
	const coeditor = await join("mina@example.test"),
		reader = await join("ren@example.test");
	const lookup = (email) =>
		db.prepare("SELECT id FROM user WHERE email=?").bind(email).first("id");
	const ids = {
		owner: await lookup("admin@example.test"),
		coeditor: await lookup("mina@example.test"),
		reader: await lookup("ren@example.test"),
	};
	const request = (cookie, method = "POST") =>
		new Request(url, {
			method,
			headers: { cookie, origin: url.origin },
		});
	const as = (cookie) => memberLifecycle(env, request(cookie));
	const articles = (cookie) => memberArticles(env, request(cookie));
	const count = (query, ...args) =>
		db
			.prepare(query)
			.bind(...args)
			.first("n");
	return {
		mf,
		db,
		env,
		url,
		ids,
		cookies: { admin, coeditor, reader },
		as,
		articles,
		count,
	};
}

test("migrations 0008 to 0013 keep earlier checksums and register everywhere", () => {
	const auth = readFileSync("packages/zudo-team-posts/src/auth.ts", "utf8");
	for (const id of [
		"0001",
		"0002",
		"0003",
		"0005",
		"0006",
		"0007",
		"0008",
		"0009",
		"0010",
		"0011",
		"0012",
		"0013",
	])
		assert.ok(auth.includes(checksum(id)), "readiness pins " + id);
	for (const file of [
		"scripts/local.mjs",
		"scripts/release/pack.mjs",
		"packages/create-zudo-team-posts/template/v1/local.mjs",
		"ops/isolated/ledger.mjs",
	])
		assert.match(
			readFileSync(file, "utf8"),
			/"0007", "0008", "0009", "0010", "0011", "0012", "0013"/,
			file,
		);
});

test("working drafts sync idempotently and reject stale writes", async (t) => {
	const { as, cookies, ids, count, db } = await setup(t);
	const kit = as(cookies.admin),
		mina = as(cookies.coeditor),
		ren = as(cookies.reader);
	const first = key();
	const created = await kit.sync(undefined, {
		revision: 0,
		fields: fields("Draft one"),
		key: first,
	});
	assert.equal(created.revision, 1);
	// Lost acknowledgement: the same key returns the same result without a second write.
	assert.deepEqual(
		await kit.sync(undefined, {
			revision: 0,
			fields: fields("Draft one"),
			key: first,
		}),
		created,
	);
	await assert.rejects(
		kit.sync(undefined, {
			revision: 0,
			fields: fields("Changed"),
			key: first,
		}),
		{ code: "replay" },
	);
	assert.equal(await count("SELECT count(*) n FROM tp_posts"), 1);
	const id = created.id;
	const second = await kit.sync(id, {
		revision: 1,
		fields: fields("Draft two"),
		key: key(),
	});
	assert.equal(second.revision, 2);
	// Unchanged content performs no write.
	assert.deepEqual(
		await kit.sync(id, {
			revision: 2,
			fields: fields("Draft two"),
			key: key(),
		}),
		{ id, revision: 2 },
	);
	await assert.rejects(
		kit.sync(id, { revision: 1, fields: fields("Late tab"), key: key() }),
		{ code: "stale" },
	);
	// Autosaves inside five minutes from one person collapse into one entry.
	assert.equal(
		await count("SELECT count(*) n FROM tp_saves WHERE post=?", id),
		1,
	);
	// Only the owner and co-editors may read or write.
	await assert.rejects(ren.draft(id), { code: "unavailable" });
	await assert.rejects(
		mina.sync(id, { revision: 2, fields: fields("x"), key: key() }),
		{ code: "unavailable" },
	);
	const shared = await db
		.prepare("SELECT head FROM tp_posts WHERE id=?")
		.bind(id)
		.first("head");
	assert.equal(shared, 0);
	const state = await kit.draft(id);
	assert.equal(state.head, 0);
	assert.equal(state.fields.body, "Draft two");
	assert.equal((await kit.posts("drafts")).counts.drafts, 1);
	assert.equal(ids.owner, state.owner);
});

test("checkpoints, publication, withdrawal and republication", async (t) => {
	const { as, articles, cookies, count, db } = await setup(t);
	await db
		.prepare(
			"INSERT INTO tp_notification_policy VALUES(1,'synthetic',1,1,'all',80)",
		)
		.run();
	const kit = as(cookies.admin);
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields("## Pocket\n\nFirst proof"),
		key: key(),
	});
	await assert.rejects(
		kit.checkpoint(id, { head: 0, revision: 1, name: "  ", key: key() }),
		{ code: "invalid" },
	);
	await assert.rejects(
		kit.checkpoint(id, {
			head: 0,
			revision: 1,
			name: "x".repeat(101),
			key: key(),
		}),
		{ code: "invalid" },
	);
	await assert.rejects(
		kit.checkpoint(id, {
			head: 0,
			revision: 1,
			name: "ok",
			notes: "n".repeat(1201),
			key: key(),
		}),
		{ code: "invalid" },
	);
	const saved = await kit.checkpoint(id, {
		head: 0,
		revision: 1,
		name: "First outline",
		notes: "Private note",
		key: key(),
	});
	assert.equal(saved.version, 1);
	await assert.rejects(
		kit.checkpoint(id, { head: 1, revision: 1, name: "Again", key: key() }),
		{ code: "stale" },
	);
	// Publishing the unchanged checkpoint reuses it.
	const published = await kit.publish(id, { head: 1, revision: 1, key: key() });
	assert.equal(published.version, 1);
	assert.equal(
		await count("SELECT count(*) n FROM tp_versions WHERE post=?", id),
		1,
	);
	assert.equal(await count("SELECT count(*) n FROM tp_outbox"), 1);
	const first = await db
		.prepare("SELECT first_seq FROM tp_posts WHERE id=?")
		.bind(id)
		.first("first_seq");
	assert.ok(first);
	await assert.rejects(kit.publish(id, { head: 1, revision: 1, key: key() }), {
		code: "stale",
	});
	// Edit, then Update creates exactly one implicit checkpoint.
	await kit.sync(id, {
		revision: 1,
		fields: fields("## Pocket\n\nSecond proof"),
		key: key(),
	});
	let state = await kit.draft(id);
	assert.equal(state.publishedFields.body, "## Pocket\n\nFirst proof");
	const updated = await kit.publish(id, {
		head: state.head,
		revision: state.revision,
		key: key(),
	});
	assert.equal(updated.version, 2);
	assert.equal(
		await count(
			"SELECT count(*) n FROM tp_checkpoints c JOIN tp_versions v ON v.seq=c.revision WHERE v.post=?",
			id,
		),
		2,
	);
	const team = articles(cookies.reader);
	assert.equal((await team.feed()).items.length, 1);
	await assert.rejects(kit.withdraw(id, { published: 1 }), { code: "stale" });
	await kit.withdraw(id, { published: 2 });
	assert.equal((await team.feed()).items.length, 0);
	await assert.rejects(team.read(id), { code: "unavailable" });
	// Republication keeps the identity and sends no second first-publication event.
	state = await kit.draft(id);
	assert.equal(state.published, null);
	await kit.sync(id, {
		revision: state.revision,
		fields: fields("## Pocket\n\nThird proof"),
		key: key(),
	});
	state = await kit.draft(id);
	await kit.publish(id, {
		head: state.head,
		revision: state.revision,
		key: key(),
	});
	assert.equal(await count("SELECT count(*) n FROM tp_outbox"), 1);
	assert.equal(
		await db
			.prepare("SELECT first_seq FROM tp_posts WHERE id=?")
			.bind(id)
			.first("first_seq"),
		first,
	);
	assert.equal((await team.feed()).items.length, 1);
	const kinds = (await kit.timeline(id)).map((e) => e.kind);
	assert.ok(kinds.includes("withdraw") && kinds.includes("checkpoint"));
	const posts = await kit.posts();
	assert.deepEqual(posts.counts, { all: 1, published: 1, drafts: 0 });
	assert.equal(posts.items[0].changed, 0);
});

test("external versions fast-forward clean drafts and hold dirty ones", async (t) => {
	const { as, articles, cookies } = await setup(t);
	const kit = as(cookies.admin);
	const legacy = articles(cookies.admin);
	const { id } = await legacy.save(fields("One"), {
		expected: 0,
		key: key(),
		publish: false,
	});
	// No draft row yet: the draft reads the head version.
	let state = await kit.draft(id);
	assert.equal(state.revision, 0);
	await kit.sync(id, { revision: 0, fields: fields("One"), key: key() });
	await legacy.save(fields("Two"), {
		id,
		expected: 1,
		key: key(),
		publish: false,
	});
	state = await kit.draft(id);
	assert.equal(state.fields.body, "Two");
	assert.equal(state.base, 2);
	await kit.sync(id, {
		revision: state.revision,
		fields: fields("Mine"),
		key: key(),
	});
	await legacy.save(fields("Three"), {
		id,
		expected: 2,
		key: key(),
		publish: false,
	});
	state = await kit.draft(id);
	assert.equal(state.fields.body, "Mine");
	assert.equal(state.base, 2);
	assert.equal(state.head, 3);
	// Unreconciled drafts cannot be published or checkpointed.
	await assert.rejects(
		kit.publish(id, { head: 3, revision: state.revision, key: key() }),
		{ code: "stale" },
	);
	await assert.rejects(
		kit.checkpoint(id, {
			head: 3,
			revision: state.revision,
			name: "x",
			key: key(),
		}),
		{ code: "stale" },
	);
	// Reconciling with the current head unblocks saving.
	await assert.rejects(
		kit.sync(id, {
			revision: state.revision,
			fields: fields("Mine and Three"),
			base: 2,
			key: key(),
		}),
		{ code: "stale" },
	);
	await kit.sync(id, {
		revision: state.revision,
		fields: fields("Mine and Three"),
		base: 3,
		key: key(),
	});
	state = await kit.draft(id);
	assert.equal(state.base, 3);
	// A lost checkpoint acknowledgement replays instead of reporting a conflict.
	const lost = {
		head: 3,
		revision: state.revision,
		name: "Merged",
		key: key(),
	};
	const saved = await kit.checkpoint(id, lost);
	assert.deepEqual(await kit.checkpoint(id, lost), saved);
	// Publishing reuses the checkpoint; a retry with the same key replays.
	state = await kit.draft(id);
	const retry = { head: state.head, revision: state.revision, key: key() };
	const published = await kit.publish(id, retry);
	assert.deepEqual(await kit.publish(id, retry), published);
	await kit.sync(id, {
		revision: state.revision,
		fields: fields("Newer"),
		key: key(),
	});
	state = await kit.draft(id);
	const update = { head: state.head, revision: state.revision, key: key() };
	const updated = await kit.publish(id, update);
	assert.equal(updated.version, state.head + 1);
	assert.deepEqual(await kit.publish(id, update), updated);
	// Naming a version that holds the implicit publish checkpoint attaches the name.
	state = await kit.draft(id);
	await kit.checkpoint(id, {
		head: state.head,
		revision: state.revision,
		name: "Final",
		key: key(),
	});
	const named = (await kit.timeline(id)).find(
		(e) => e.kind === "checkpoint" && e.version === state.head,
	);
	assert.equal(named.label, "Final");
	// Restore counts as reconciled with the head.
	await kit.restore(id, {
		from: { version: 3 },
		revision: state.revision,
		key: key(),
	});
	state = await kit.draft(id);
	assert.equal(state.fields.body, "Three");
	assert.equal(state.base, state.head);
	await assert.rejects(
		kit.sync(id, {
			revision: state.revision,
			fields: fields("x".repeat(100001)),
			key: key(),
		}),
		{ code: "invalid" },
	);
});

test("restore preserves the current state and leaves publication alone", async (t) => {
	const { as, cookies } = await setup(t);
	const kit = as(cookies.admin);
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields("Alpha"),
		key: key(),
	});
	await kit.checkpoint(id, { head: 0, revision: 1, name: "Alpha", key: key() });
	await kit.publish(id, { head: 1, revision: 1, key: key() });
	await kit.sync(id, { revision: 1, fields: fields("Beta"), key: key() });
	const restored = await kit.restore(id, {
		from: { version: 1 },
		revision: 2,
		key: key(),
	});
	assert.equal(restored.revision, 3);
	const state = await kit.draft(id);
	assert.equal(state.fields.body, "Alpha");
	assert.equal(state.published, 1);
	const saves = (await kit.timeline(id)).filter((e) => e.kind === "save");
	const bodies = await Promise.all(
		saves.map((s) => kit.snapshotOf(id, { save: s.save })),
	);
	assert.ok(
		bodies.some((b) => b.body === "Beta"),
		"pre-restore state kept",
	);
	assert.ok(saves.some((s) => s.label.startsWith("Restored")));
});

test("comments and notifications stay member-only", async (t) => {
	const { as, articles, cookies, db, ids, count } = await setup(t);
	const kit = as(cookies.admin),
		mina = as(cookies.coeditor),
		ren = as(cookies.reader);
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields("Body"),
		key: key(),
	});
	await assert.rejects(ren.comment(id, { body: "Too early", key: key() }), {
		code: "unavailable",
	});
	await kit.checkpoint(id, { head: 0, revision: 1, name: "One", key: key() });
	await kit.publish(id, { head: 1, revision: 1, key: key() });
	await assert.rejects(ren.comment(id, { body: " \t\n ", key: key() }), {
		code: "invalid",
	});
	await assert.rejects(
		ren.comment(id, { body: "x".repeat(3001), key: key() }),
		{ code: "invalid" },
	);
	const retry = key();
	const body = "The marker is clear at 10:30. 船に乗ります。";
	const one = await ren.comment(id, { body, key: retry });
	assert.deepEqual(await ren.comment(id, { body, key: retry }), one);
	await assert.rejects(ren.comment(id, { body: "other", key: retry }), {
		code: "replay",
	});
	assert.equal(await count("SELECT count(*) n FROM tp_comments"), 1);
	const thread = await mina.comments(id);
	assert.equal(thread.length, 1);
	assert.equal(thread[0].isOwner, 0);
	// One notification for the owner, none for the commenter.
	assert.equal((await kit.notices()).unread, 1);
	assert.equal((await ren.notices()).unread, 0);
	// Co-editor checkpoint notifies the owner.
	await articles(cookies.admin).share(id, ids.coeditor, true, 1);
	let state = await mina.draft(id);
	await mina.sync(id, {
		revision: state.revision,
		fields: fields("Edited by Mina"),
		key: key(),
	});
	state = await mina.draft(id);
	await mina.checkpoint(id, {
		head: state.head,
		revision: state.revision,
		name: "Mina's pass",
		key: key(),
	});
	const inbox = await kit.notices();
	assert.deepEqual(
		inbox.items.map((n) => n.kind),
		["checkpoint", "comment"],
	);
	await kit.markRead([inbox.items[0].id]);
	assert.equal((await kit.notices(true)).items.length, 1);
	await kit.markRead("all");
	assert.equal(await kit.unread(), 0);
	// Withdrawal hides the thread without deleting it.
	state = await kit.draft(id);
	await kit.withdraw(id, { published: state.published });
	assert.deepEqual(await ren.comments(id), []);
	assert.equal(await count("SELECT count(*) n FROM tp_comments"), 1);
	// Revoked members lose access to everything.
	await db
		.prepare("UPDATE tp_members SET role='revoked',changed_by=? WHERE id=?")
		.bind(ids.owner, ids.reader)
		.run();
	await assert.rejects(ren.notices(), { code: "unavailable" });
	await assert.rejects(ren.comments(id), { code: "unavailable" });
	await assert.rejects(
		mina.sync(id, { revision: 99, fields: fields("x"), key: key() }),
		{
			code: "stale",
		},
	);
});

test("upgrades a populated 0007 installation and rolls back", async (t) => {
	const { as, articles, cookies, db, ids, count } = await setup(t, "0007");
	await db
		.prepare(
			"INSERT INTO tp_notification_policy VALUES(1,'synthetic',1,1,'all',80)",
		)
		.run();
	const legacy = articles(cookies.admin);
	const { id } = await legacy.save(fields("Legacy"), {
		expected: 0,
		key: key(),
		publish: true,
	});
	await legacy.save(fields("Legacy draft"), {
		id,
		expected: 1,
		key: key(),
		publish: false,
	});
	await db
		.prepare(
			"INSERT INTO tp_public_log(generation,actor,action) VALUES(1,?,'enable')",
		)
		.bind(ids.owner)
		.run();
	await db
		.prepare(
			"INSERT INTO tp_public_log(generation,actor,action,revision) SELECT 2,?,'approve',seq FROM tp_versions WHERE post=? AND version=1",
		)
		.bind(ids.owner, id)
		.run();
	await db.batch(
		["0013.down.sql", "0011.down.sql"].flatMap((file) => steps(db, file)),
	);
	await migrate(db);
	const kit = as(cookies.admin);
	const state = await kit.draft(id);
	assert.equal(state.fields.body, "Legacy draft");
	assert.equal(state.published, 1);
	assert.equal((await kit.timeline(id)).length, 2);
	assert.equal((await kit.posts()).items[0].changed, 1);
	await kit.withdraw(id, { published: 1 });
	await kit.publish(id, { head: 2, revision: 0, key: key() });
	assert.equal(await count("SELECT count(*) n FROM tp_outbox"), 1);
	// Roll 0011, 0010, 0009 and 0008 back: tables disappear and the original trigger returns.
	await db.batch([
		...readFileSync(migrationDir + "0011.down.sql", "utf8")
			.split("\n-- next\n")
			.map((q) => db.prepare(q)),
		db.prepare("DELETE FROM tp_migrations WHERE id='0011'"),
		...readFileSync(migrationDir + "0010.down.sql", "utf8")
			.split("\n-- next\n")
			.map((q) => db.prepare(q)),
		db.prepare("DELETE FROM tp_migrations WHERE id='0010'"),
		...readFileSync(migrationDir + "0009.down.sql", "utf8")
			.split("\n-- next\n")
			.map((q) => db.prepare(q)),
		db.prepare("DELETE FROM tp_migrations WHERE id='0009'"),
		...readFileSync(migrationDir + "0008.down.sql", "utf8")
			.split("\n-- next\n")
			.map((q) => db.prepare(q)),
		db.prepare("DELETE FROM tp_migrations WHERE id='0008'"),
	]);
	assert.equal(
		await count(
			"SELECT count(*) n FROM sqlite_schema WHERE name IN ('tp_drafts','tp_comments','tp_inbox')",
		),
		0,
	);
	const trigger = await db
		.prepare("SELECT sql FROM sqlite_schema WHERE name='tp_commit_revision'")
		.first("sql");
	assert.ok(
		readFileSync(migrationDir + "0003.sql", "utf8").includes(trigger.trim()),
	);
});
