import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { worker, migrate, seed, post } from "../scripts/local.mjs";
import { checkMigrations, migrationFile } from "../scripts/migrations.mjs";
import { migrations } from "../packages/zudo-team-posts/dist/migrations.js";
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
const steps = (db, file) =>
	readFileSync(migrationDir + file, "utf8")
		.split("\n-- next\n")
		.map((q) => db.prepare(q));

async function setup(t, until) {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db, false, until);
	// Signing in reads the member's theme, the sign-in methods and whether the
	// team is closed, and inviting stores the email, so an older schema borrows these for the seeding; the
	// upgrade test drops them again.
	if (until < "0011")
		await db.batch(
			["0011.sql", "0013.sql", "0014.sql", "0016.sql"].flatMap((file) => steps(db, file)),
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

test("the migration list pins every SQL file and refuses a changed one", () => {
	checkMigrations();
	assert.throws(
		() =>
			checkMigrations(migrations, (name) =>
				name === "0008.sql" ? migrationFile(name) + " " : migrationFile(name),
			),
		/Migration 0008 .* must not change/,
	);
	assert.throws(
		() => checkMigrations(migrations, migrationFile, ["9999.sql"]),
		/Add to src\/migrations.ts: 9999.sql/,
	);
	assert.throws(() => checkMigrations(migrations.toReversed()), /ascending/);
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
	// A page that never heard an answer can ask for it again for a week.
	const unheard = { revision: 2, fields: fields("Draft three"), key: key() };
	const third = await kit.sync(id, unheard);
	const later = async (days, body, revision) => {
		await db
			.prepare("UPDATE tp_draft_requests SET recorded=recorded-?*86400 WHERE request_key=?")
			.bind(days, unheard.key)
			.run();
		return kit.sync(id, { revision, fields: fields(body), key: key() });
	};
	await later(6, "Draft four", 3);
	assert.deepEqual(await kit.sync(id, unheard), third);
	await later(2, "Draft two", 4);
	await assert.rejects(kit.sync(id, unheard), { code: "stale" });
	await assert.rejects(
		kit.sync(id, { revision: 1, fields: fields("Late tab"), key: key() }),
		{ code: "stale" },
	);
	// Autosaves replace each other. There is no history of them.
	assert.equal(await count("SELECT count(*) n FROM tp_saves"), 0);
	assert.equal(await count("SELECT count(*) n FROM tp_drafts WHERE post=?", id), 1);
	// Only the owner and co-editors may read or write.
	await assert.rejects(ren.draft(id), { code: "unavailable" });
	await assert.rejects(
		mina.sync(id, { revision: 5, fields: fields("x"), key: key() }),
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

test("Save, publication, withdrawal and republication", async (t) => {
	const { as, articles, cookies, count, db, env, url } = await setup(t);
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
	for (const [name, notes] of [
		["x".repeat(101), ""],
		["ok", "n".repeat(1201)],
	])
		await assert.rejects(
			kit.checkpoint(id, { head: 0, revision: 1, name, notes, key: key() }),
			{ code: "invalid" },
		);
	// Nothing goes to the team before it is saved.
	await assert.rejects(kit.publish(id, { head: 0, key: key() }), { code: "unsaved" });
	const saved = await kit.checkpoint(id, {
		head: 0,
		revision: 1,
		name: "First outline",
		notes: "Private note",
		key: key(),
	});
	assert.equal(saved.version, 1);
	await assert.rejects(
		kit.checkpoint(id, { head: 1, revision: 1, key: key() }),
		{ code: "stale" },
		"nothing new to save",
	);
	const published = await kit.publish(id, { head: 1, key: key() });
	assert.equal(published.version, 1);
	assert.equal(await count("SELECT count(*) n FROM tp_versions WHERE post=?", id), 1);
	assert.equal(await count("SELECT count(*) n FROM tp_outbox"), 1);
	const first = await db
		.prepare("SELECT first_seq FROM tp_posts WHERE id=?")
		.bind(id)
		.first("first_seq");
	assert.ok(first);
	await assert.rejects(kit.publish(id, { head: 1, key: key() }), { code: "stale" });
	// Update refuses unsaved changes and never makes a version.
	const edit = async (body) => {
		const { revision } = await kit.draft(id);
		await kit.sync(id, { revision, fields: fields(body), key: key() });
		return kit.draft(id);
	};
	let state = await edit("## Pocket\n\nSecond proof");
	assert.equal(state.publishedFields.body, "## Pocket\n\nFirst proof");
	await assert.rejects(kit.publish(id, { head: state.head, key: key() }), { code: "unsaved" });
	assert.equal(await count("SELECT count(*) n FROM tp_versions WHERE post=?", id), 1);
	// Save needs no comment.
	await kit.checkpoint(id, { head: 1, revision: state.revision, key: key() });
	assert.equal((await kit.publish(id, { head: 2, key: key() })).version, 2);
	assert.equal(await count("SELECT count(*) n FROM tp_checkpoints"), 1);
	const team = articles(cookies.reader);
	assert.equal((await team.feed()).items.length, 1);
	await assert.rejects(kit.withdraw(id, { published: 1 }), { code: "stale" });
	await kit.withdraw(id, { published: 2 });
	assert.equal((await team.feed()).items.length, 0);
	await assert.rejects(team.read(id), { code: "unavailable" });
	// Republication keeps the identity and sends no second first-publication event.
	state = await edit("## Pocket\n\nThird proof");
	assert.equal(state.published, null);
	await kit.checkpoint(id, { head: 2, revision: state.revision, key: key() });
	// "Update" in a page that still shows it as published doesn't bring it back.
	await assert.rejects(kit.publish(id, { head: 3, key: key(), published: 2 }), { code: "stale" });
	assert.equal((await team.feed()).items.length, 0);
	await kit.publish(id, { head: 3, key: key(), published: null });
	// Neither does an update in the middle of which somebody moves it to draft.
	state = await edit("## Pocket\n\nFourth proof");
	await kit.checkpoint(id, { head: 3, revision: state.revision, key: key() });
	let updating = false;
	const between = {
		exec: (query) => db.exec(query),
		prepare(query) {
			updating ||= query.startsWith("UPDATE tp_posts SET published=head");
			return db.prepare(query);
		},
		async batch(statements) {
			if (updating) await kit.withdraw(id, { published: 3 });
			return db.batch(statements);
		},
	};
	const slow = memberLifecycle(
		{ ...env, DB: between },
		new Request(url, { method: "POST", headers: { cookie: cookies.admin, origin: url.origin } }),
	);
	await assert.rejects(slow.publish(id, { head: 4, key: key(), published: 3 }), { code: "stale" });
	assert.ok(updating);
	assert.equal((await kit.draft(id)).published, null);
	await kit.publish(id, { head: 4, key: key() });
	assert.equal(await count("SELECT count(*) n FROM tp_outbox"), 1);
	assert.equal(
		await db
			.prepare("SELECT first_seq FROM tp_posts WHERE id=?")
			.bind(id)
			.first("first_seq"),
		first,
	);
	assert.equal((await team.feed()).items.length, 1);
	const entries = await kit.timeline(id);
	assert.deepEqual([...new Set(entries.map((e) => e.kind))].sort(), ["publish", "version", "withdraw"]);
	assert.deepEqual(
		entries.filter((e) => e.kind === "version").map((e) => [e.version, e.comment]).sort(),
		[[1, "First outline"], [2, ""], [3, ""], [4, ""]],
	);
	const posts = await kit.posts();
	assert.deepEqual(posts.counts, { all: 1, published: 1, drafts: 0 });
	assert.equal(posts.items[0].changed, 0);
});

test("versions of others fast-forward clean drafts and hold dirty ones", async (t) => {
	const { as, articles, cookies } = await setup(t);
	const kit = as(cookies.admin);
	const legacy = articles(cookies.admin);
	const write = (body, id, expected) =>
		legacy.save(fields(body), { id, expected, key: key(), publish: false });
	const { id } = await write("One", undefined, 0);
	// No draft row yet: the draft reads the head version.
	let state = await kit.draft(id);
	assert.equal(state.revision, 0);
	assert.equal(state.base, 1);
	await kit.sync(id, { revision: 0, fields: fields("One "), base: 1, key: key() });
	await kit.sync(id, { revision: 1, fields: fields("One"), key: key() });
	await write("Two", id, 1);
	state = await kit.draft(id);
	assert.equal(state.fields.body, "Two");
	assert.equal(state.base, 2);
	await kit.sync(id, { revision: state.revision, fields: fields("Mine"), key: key() });
	await write("Three", id, 2);
	state = await kit.draft(id);
	assert.equal(state.fields.body, "Mine");
	assert.equal(state.base, 2);
	assert.equal(state.head, 3);
	// A draft that fell behind can't be saved or published over the newer version.
	await assert.rejects(kit.publish(id, { head: 3, key: key() }), { code: "unsaved" });
	await assert.rejects(
		kit.checkpoint(id, { head: 3, revision: state.revision, name: "x", key: key() }),
		{ code: "stale" },
	);
	// Combining it with the newest version unblocks saving.
	const merge = (base) =>
		kit.sync(id, { revision: state.revision, fields: fields("Mine and Three"), base, key: key() });
	await assert.rejects(merge(2), { code: "stale" });
	await merge(3);
	state = await kit.draft(id);
	assert.equal(state.base, 3);
	// A Save whose answer was lost replays instead of reporting a conflict.
	const lost = { head: 3, revision: state.revision, name: "Merged", key: key() };
	const saved = await kit.checkpoint(id, lost);
	assert.deepEqual(await kit.checkpoint(id, lost), saved);
	const retry = { head: 4, key: key() };
	const published = await kit.publish(id, retry);
	assert.deepEqual(await kit.publish(id, retry), published);
	await assert.rejects(kit.publish(id, { ...retry, head: 3 }), { code: "replay" });
	// Saving again without changes only changes the comment.
	state = await kit.draft(id);
	assert.deepEqual(
		await kit.checkpoint(id, { head: 4, revision: state.revision, name: "Final", key: key() }),
		{ id, version: 4, published: 4 },
	);
	const comment = async () =>
		(await kit.timeline(id)).find((e) => e.kind === "version" && e.version === 4).comment;
	assert.equal(await comment(), "Final");
	await kit.annotate(id, { version: 4, name: "" });
	assert.equal(await comment(), "");
	// A form sends two characters for each line break of older notes.
	const notes = "Line\n".repeat(239) + "Last";
	await kit.annotate(id, { version: 4, name: "Notes", notes: notes.replaceAll("\n", "\r\n") });
	assert.equal((await kit.timeline(id)).find((e) => e.comment === "Notes").notes, notes);
	await assert.rejects(kit.annotate(id, { version: 4, name: "Notes", notes: "x".repeat(1201) }), {
		code: "invalid",
	});
	await assert.rejects(
		kit.sync(id, { revision: state.revision, fields: fields("x".repeat(100001)), key: key() }),
		{ code: "invalid" },
	);
});

test("each co-editor has their own draft", async (t) => {
	const { as, articles, cookies, ids } = await setup(t);
	const kit = as(cookies.admin),
		mina = as(cookies.coeditor);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("One"), key: key() });
	await articles(cookies.admin).share(id, ids.coeditor, true, 0);
	await assert.rejects(mina.draft(id), { code: "unavailable" }, "nothing is saved yet");
	await kit.checkpoint(id, { head: 0, revision: 1, key: key() });
	await kit.sync(id, { revision: 1, fields: fields("Kit's text"), key: key() });
	let state = await mina.draft(id);
	assert.equal(state.fields.body, "One", "an unsaved draft is private");
	// The first write says which version it follows, because one may arrive in between.
	await assert.rejects(mina.sync(id, { revision: 0, fields: fields("x"), base: 0, key: key() }), {
		code: "stale",
	});
	await mina.sync(id, { revision: 0, fields: fields("Mina's text"), base: 1, key: key() });
	assert.equal((await kit.draft(id)).fields.body, "Kit's text");
	await mina.checkpoint(id, { head: 1, revision: 1, key: key() });
	state = await kit.draft(id);
	assert.deepEqual([state.fields.body, state.base, state.head], ["Kit's text", 1, 2]);
	// Without access the draft can't be reached, and it is there again with it.
	await kit.sync(id, { revision: 2, fields: fields("Mina's text"), base: 2, key: key() });
	await mina.sync(id, { revision: 1, fields: fields("Mina goes on"), key: key() });
	await articles(cookies.admin).share(id, ids.coeditor, false, 1);
	await assert.rejects(mina.draft(id), { code: "unavailable" });
	await articles(cookies.admin).share(id, ids.coeditor, true, 2);
	assert.equal((await mina.draft(id)).fields.body, "Mina goes on");
});

test("a refusal says when it is about an image, a person or a version", async (t) => {
	const { as, articles, cookies, db, ids } = await setup(t);
	const kit = as(cookies.admin),
		mina = as(cookies.coeditor);
	const refused = (message) => ({ code: "unavailable", message });
	await db
		.prepare(
			"INSERT INTO tp_assets(id,owner,label,folder,mime,bytes,purpose) VALUES('theirs',?,'','','image/png',1,'article')",
		)
		.bind(ids.coeditor)
		.run();
	for (const image of ["theirs", "nowhere"]) {
		const text = fields(`![Harbour](asset:${image})`);
		const { id } = await kit.sync(undefined, { revision: 0, fields: text, key: key() });
		for (const attempt of [
			() => kit.checkpoint(id, { head: 0, revision: 1, key: key() }),
			() => articles(cookies.admin).save(text, { expected: 0, publish: false, key: key() }),
		])
			await assert.rejects(attempt, refused(/^An image in this text belongs to somebody else or was/));
	}
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("One"), key: key() });
	await kit.checkpoint(id, { head: 0, revision: 1, key: key() });
	await assert.rejects(kit.snapshotOf(id, { version: 2 }), refused(/^This version/));
	await db.prepare("UPDATE tp_members SET role='revoked' WHERE id=?").bind(ids.reader).run();
	const share = (cookie) => articles(cookie).share(id, ids.reader, true, 0);
	await assert.rejects(share(cookies.admin), refused(/^This person/));
	// Who can't edit the post learns nothing about it.
	await assert.rejects(share(cookies.coeditor), refused("unavailable"));
	await assert.rejects(mina.snapshotOf(id, { version: 2 }), refused("unavailable"));
});

test("only a post that was never saved can be discarded", async (t) => {
	const { as, cookies, count } = await setup(t);
	const kit = as(cookies.admin);
	const start = () =>
		kit.sync(undefined, { revision: 0, fields: fields("Never mind"), key: key() });
	const { id } = await start();
	await assert.rejects(as(cookies.reader).discard(id), { code: "unavailable" });
	await kit.discard(id);
	await assert.rejects(kit.draft(id), { code: "unavailable" });
	for (const table of ["tp_posts", "tp_drafts"])
		assert.equal(await count("SELECT count(*) n FROM " + table), 0, table);
	const kept = await start();
	await kit.checkpoint(kept.id, { head: 0, revision: 1, key: key() });
	await assert.rejects(kit.discard(kept.id), { code: "stale" });
	assert.equal((await kit.draft(kept.id)).head, 1);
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
	await kit.publish(id, { head: 1, key: key() });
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
	// Only the author gets the key back.
	assert.equal(thread[0].key, null);
	assert.equal((await ren.comments(id))[0].key, retry);
	// One notification for the owner, none for the commenter.
	assert.equal((await kit.notices()).unread, 1);
	assert.equal((await ren.notices()).unread, 0);
	// Co-editor checkpoint notifies the owner.
	await articles(cookies.admin).share(id, ids.coeditor, true, 0);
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
	const { as, cookies, db, ids, count } = await setup(t, "0007");
	await db
		.prepare(
			"INSERT INTO tp_notification_policy VALUES(1,'synthetic',1,1,'all',80)",
		)
		.run();
	const id = key();
	await db.batch([
		db.prepare("INSERT INTO tp_posts(id,owner,client) VALUES(?,?,'')").bind(id, ids.owner),
		...["Legacy", "Legacy draft"].map((body, i) =>
			db
				.prepare(
					"INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live) VALUES(?,?,?,'Harbour notes','','Design',?,'[]',?)",
				)
				.bind(id, i + 1, ids.owner, body, i ? 0 : 1),
		),
	]);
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
		["0016.down.sql", "0014.down.sql", "0013.down.sql", "0011.down.sql"].flatMap((file) =>
			steps(db, file),
		),
	);
	await migrate(db);
	const kit = as(cookies.admin);
	const state = await kit.draft(id);
	assert.equal(state.fields.body, "Legacy draft");
	assert.equal(state.published, 1);
	assert.equal((await kit.timeline(id)).length, 2);
	assert.equal((await kit.posts()).items[0].changed, 1);
	await kit.withdraw(id, { published: 1 });
	await kit.publish(id, { head: 2, key: key() });
	assert.equal(await count("SELECT count(*) n FROM tp_outbox"), 1);
	await db.batch(steps(db, "0020.down.sql"));
	await db.batch(steps(db, "0019.down.sql"));
	await db.batch(steps(db, "0018.down.sql"));
	await db.batch(steps(db, "0017.down.sql"));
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
