// Removing old autosaves and old texts from the database, and bringing texts back from Git.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { splitExport } from "../ops/split-export.mjs";
import { copyAgain } from "../packages/zudo-team-posts/dist/copies.js";
import {
	afterGitWrites,
	deliverGitHistory,
} from "../packages/zudo-team-posts/dist/delivery.js";
import { leave } from "../packages/zudo-team-posts/dist/leaving.js";
import { memberArticles } from "../packages/zudo-team-posts/dist/server.js";
import { migrate, post, worker } from "../scripts/local.mjs";
import { fields, setup } from "./git-fixture.mjs";

const count =
	"SELECT count(*) versions,coalesce(sum(bytes),0) bytes FROM tp_old_texts";
const clear =
	"UPDATE tp_versions SET body='',in_git=1 WHERE seq IN (SELECT seq FROM tp_old_texts)";
const back = "INSERT OR IGNORE INTO tp_text_return VALUES(1)";
const kept = async (s, id) =>
	(
		await s.all(
			"SELECT version,body,in_git FROM tp_versions WHERE post=? ORDER BY version",
			id,
		)
	).map(({ body, in_git }) => (in_git ? null : body));
/** Artifacts stops answering until the returned function is called. */
function unplug(s) {
	const { get } = s.env.ARTIFACTS;
	s.env.ARTIFACTS.get = async () => Promise.reject(Error("offline"));
	return () => (s.env.ARTIFACTS.get = get);
}
/** A post with five versions, of which the second is published. */
async function five(s) {
	const id = await s.commit(undefined, "One\n");
	await s.commit(id, "二\n\nno line break at the end");
	await s.kit.publish(id, { head: 2, key: crypto.randomUUID() });
	for (const text of ["Three", "Four", "Five"]) await s.commit(id, text);
	return id;
}

test("only the text of old versions goes, and they can still be read, compared and exported", async (t) => {
	const s = await setup(t);
	const id = await five(s);
	const before = await s.all("SELECT * FROM tp_versions ORDER BY seq");
	assert.deepEqual(await s.all(count), [{ versions: 3, bytes: 4 + 5 + 4 }]);
	await s.run(clear.replace(/\)$/, " LIMIT 1)"));
	assert.equal(
		(await s.all(count))[0].versions,
		2,
		"a large installation goes in steps",
	);
	await s.run(clear);
	assert.deepEqual(await kept(s, id), [
		null,
		"二\n\nno line break at the end",
		null,
		null,
		"Five",
	]);
	assert.deepEqual(await s.all(count), [{ versions: 0, bytes: 0 }]);

	for (const { version, title, summary, topic, body } of before)
		assert.deepEqual(await s.kit.snapshotOf(id, { version }), {
			title,
			summary,
			topic,
			body,
		});
	const articles = memberArticles(s.env, s.request(s.admin));
	const old = await articles.read(id, 3);
	assert.equal(old.body, "Three");
	assert.equal("in_git" in old, false);
	assert.deepEqual(
		await s.kit
			.timeline(id)
			.then((all) => all.filter((e) => e.kind === "version").length),
		5,
	);

	// Saving goes on as before.
	await s.commit(id, "Six");
	assert.deepEqual((await kept(s, id)).slice(-2), ["Five", "Six"]);
	assert.deepEqual(await s.all(count), [{ versions: 1, bytes: 4 }]);
});

test("a text stays while it isn't checked in Git, or Slack is still to quote it", async (t) => {
	const s = await setup(t);
	const id = await five(s);
	const versions = async () =>
		(
			await s.all(
				"SELECT version FROM tp_old_texts WHERE post=? ORDER BY version",
				id,
			)
		).map((v) => v.version);
	assert.deepEqual(await versions(), [1, 3, 4]);
	await s.run(
		"UPDATE tp_commits SET verified=NULL WHERE post=? AND version=1",
		id,
	);
	assert.deepEqual(await versions(), [3, 4]);
	await s.run(
		"INSERT INTO tp_outbox(post,revision,destination,policy_version,excerpt) SELECT post,seq,'fixture-news',1,1 FROM tp_versions WHERE post=? AND version=3",
		id,
	);
	assert.deepEqual(await versions(), [4]);
	await s.run("UPDATE tp_outbox SET status='sent'");
	assert.deepEqual(await versions(), [3, 4]);
	await s.run("UPDATE tp_repositories SET problem='mismatch'");
	assert.deepEqual(await versions(), []);
	// Nothing else about a version can change, whoever writes the statement.
	await s.run("UPDATE tp_repositories SET problem=NULL");
	for (const change of [
		"body='',in_git=1 WHERE version=5",
		"body='',in_git=1 WHERE version=2",
		"body='',in_git=1 WHERE version=1",
		"body='Other' WHERE version=3",
		"body='',in_git=1,title='Other' WHERE version=3",
		"in_git=1 WHERE version=3",
	])
		await assert.rejects(
			s.run("UPDATE tp_versions SET " + change),
			/immutable|CHECK/,
			change,
		);
});

test("History works while Git doesn't answer, and says which text is missing", async (t) => {
	const s = await setup(t);
	const id = await five(s);
	await s.run(clear);
	await s.run("UPDATE tp_versions SET edits=NULL");
	const plug = unplug(s);
	await assert.rejects(s.kit.snapshotOf(id, { version: 3 }), {
		code: "unread",
	});
	assert.equal(
		(await s.kit.snapshotOf(id, { version: 2 })).body,
		"二\n\nno line break at the end",
	);
	assert.equal(
		(await s.kit.timeline(id)).filter((e) => e.kind === "version").length,
		5,
	);
	plug();
	const versions = (await s.kit.timeline(id)).filter(
		(e) => e.kind === "version",
	);
	assert.ok(versions.every((v) => v.edits));

	// The app of this fixture has no repositories at all.
	const page = async (query) => {
		const response = await s.mf.dispatchFetch(
			new URL("/?id=" + id + query, s.url),
			{
				headers: { cookie: s.admin },
			},
		);
		return { status: response.status, html: await response.text() };
	};
	const missing = /in Git, which doesn’t answer right now/;
	for (const query of [
		"&view=history&at=v3",
		"&view=history&at=v5&with=v3&mode=changes",
	]) {
		const { status, html } = await page(query);
		assert.equal(status, 200);
		assert.match(html, missing);
	}
	assert.doesNotMatch((await page("&view=history&at=v5")).html, missing);
	const old = await page("&view=post&revision=3");
	assert.equal(old.status, 503);
	assert.match(old.html, /can’t be read from Git right now/);
});

test("an operator can have all texts back, even with interruptions", async (t) => {
	const s = await setup(t);
	const id = await five(s);
	const other = await five(s);
	const before = await s.all("SELECT * FROM tp_versions ORDER BY seq");
	await s.run(clear);
	await s.copy();
	assert.equal((await kept(s, id))[0], null, "not without being asked");
	const down = readFileSync(
		"packages/zudo-team-posts/migrations/0019.down.sql",
		"utf8",
	);
	const reverse = () =>
		s.db.batch([
			...down.split("\n-- next\n").map((sql) => s.db.prepare(sql)),
			s.db.prepare("DELETE FROM tp_migrations WHERE id='0019'"),
		]);
	await assert.rejects(
		reverse(),
		/CHECK/,
		"the earlier app would show empty versions",
	);

	await s.run(back);
	const plug = unplug(s);
	await s.copy();
	assert.equal((await kept(s, other))[0], null);
	assert.deepEqual(
		await s.all(count),
		[{ versions: 0, bytes: 0 }],
		"nothing may go meanwhile",
	);
	plug();
	await s.copy(15 * 60_000);
	assert.deepEqual(
		await s.all("SELECT * FROM tp_versions ORDER BY seq"),
		before,
	);
	await reverse();
	await migrate(s.db);
	await migrate(s.db);
	assert.deepEqual(
		await s.all("SELECT * FROM tp_versions ORDER BY seq"),
		before,
	);
});

test("after a write, texts are only looked for while there is something to bring back", async (t) => {
	const s = await setup(t);
	const id = await five(s);
	await s.run(clear);
	await s.run(back);
	const asked = { database: 0, git: 0 };
	const { DB: db } = s.env;
	s.env.DB = {
		prepare(sql) {
			asked.database++;
			return db.prepare(sql);
		},
		batch: (steps) => db.batch(steps),
	};
	/** What the run after a write asks. */
	const write = async (later = 0) => {
		s.wait(later);
		Object.assign(asked, { database: 0, git: 0 });
		const waits = [];
		const { get } = s.env.ARTIFACTS;
		s.env.ARTIFACTS.get = (...input) => {
			asked.git++;
			return get(...input);
		};
		afterGitWrites(
			new Request(s.url, { method: "POST" }),
			new Response(null),
			s.env,
			{ waitUntil: (work) => waits.push(work) },
			{ fetch: s.git, now: s.now },
		);
		await Promise.all(waits);
		s.env.ARTIFACTS.get = get;
		return { ...asked };
	};
	const plug = unplug(s);
	assert.ok((await write()).git > 0);
	assert.deepEqual(await write(), { database: 1, git: 0 }, "they wait after a run without a result");
	assert.ok((await write(15 * 60_000)).git > 0);
	plug();
	await write(15 * 60_000);
	assert.equal((await kept(s, id)).includes(null), false);
	assert.deepEqual(await s.all("SELECT * FROM tp_text_return"), []);
	assert.deepEqual(await write(), { database: 1, git: 0 });
});

test("a post gets a new repository only with all of its texts", async (t) => {
	const s = await setup(t);
	const id = await five(s);
	await s.run(clear);
	await s.run("UPDATE tp_repositories SET problem='mismatch'");
	const plug = unplug(s);
	await copyAgain(s.env);
	assert.equal((await s.state(id)).generation, 1);
	assert.equal((await s.stored(id)).length, 5);
	plug();
	await copyAgain(s.env);
	assert.equal((await s.state(id)).generation, 2);
	assert.equal((await kept(s, id)).includes(null), false);
	assert.deepEqual(await s.copy(), { posts: 1, problems: 0 });
	assert.equal(s.commits(await s.repository(id)).length, 5);
});

test("posts whose texts can't be read don't keep the others from starting again", async (t) => {
	const s = await setup(t);
	const ids = [];
	for (let i = 0; i < 6; i++) {
		ids.push(await s.commit(undefined, "One"));
		await s.commit(ids[i], "Two");
	}
	ids.sort();
	const good = ids.at(-1);
	await s.run(clear);
	await s.run("UPDATE tp_commits SET digest=? WHERE version=1 AND post!=?", "0".repeat(64), good);
	for (const problem of ["mismatch", "diverged"]) {
		await s.copy();
		await s.run("UPDATE tp_repositories SET head=?,problem=?", "0".repeat(40), problem);
		const { generation } = await s.state(good);
		for (let i = 0; i < 12 && (await s.state(good)).generation === generation; i++)
			await copyAgain(s.env);
		assert.equal((await s.state(good)).generation, generation + 1, problem);
	}
});

test("autosaves from before stay only as long as somebody could still need them", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One");
	const [{ recorded }] = await s.all("SELECT recorded FROM tp_versions");
	const add = (post, body, at) =>
		s.run(
			"INSERT INTO tp_saves(post,actor,revision,title,summary,topic,body,started,recorded,sealed) VALUES(?,?,99,'T','','',?,?,?,1)",
			post,
			s.owner,
			body,
			at,
			at,
		);
	await add(id, "before", recorded - 60);
	await add(id, "after", recorded + 60);
	const { id: fresh } = await s.type(undefined, "Never saved");
	await add(fresh, "fresh", recorded);
	const old = async () =>
		(
			await s.all(
				"SELECT body FROM tp_saves WHERE id IN (SELECT id FROM tp_old_autosaves) ORDER BY id",
			)
		).map((r) => r.body);
	assert.deepEqual(await old(), ["before", "after"], "nothing is unsaved");
	await s.type(id, fields("One, and more"));
	assert.deepEqual(await old(), ["before"]);
	await s.run(
		"DELETE FROM tp_saves WHERE id IN (SELECT id FROM tp_old_autosaves)",
	);
	assert.deepEqual(
		(await s.all("SELECT body FROM tp_saves ORDER BY id")).map((r) => r.body),
		["after", "fresh"],
	);
});

test("an export of the database can be restored into a new one, and Git adds what it lacks", async (t) => {
	const s = await setup(t);
	const id = await five(s);
	const long = "海の本棚’s 'list'; 🐟\0\uFDD0\n".repeat(5_000);
	const large = await s.commit(undefined, long);
	await s.run(clear);
	// What `wrangler d1 export --local` runs.
	const [exported] = await s.db
		.prepare("PRAGMA miniflare_d1_export(?,?,?);")
		.bind(0, 0)
		.raw();
	assert.ok(
		exported.some((sql) => Buffer.byteLength(sql) > 100_000),
		"D1 refuses such a statement",
	);
	const statements = [...splitExport(exported.join("\n"))];
	assert.ok(statements.every((sql) => Buffer.byteLength(sql) < 100_000));
	const later = await s.commit(undefined, "Saved after the backup");
	await s.commit(id, "Six");

	const empty = await worker();
	t.after(() => empty.dispose());
	const db = await empty.getD1Database("DB");
	await db.batch(statements.map((sql) => db.prepare(sql)));
	const tables = async (from) => {
		const { results } = await from
			.prepare(
				"SELECT type,name,sql FROM sqlite_schema WHERE sql NOT NULL AND name NOT LIKE '\\_cf%' ESCAPE '\\' ORDER BY type,name",
			)
			.all();
		return results;
	};
	assert.deepEqual(await tables(db), await tables(s.db));

	const rows = async (from) =>
		(
			await from
				.prepare("SELECT * FROM tp_versions WHERE post!=? ORDER BY seq")
				.bind(later)
				.all()
		).results.slice(0, 6);
	assert.deepEqual(await rows(db), await rows(s.db));
	const restored = { ...s.env, DB: db };
	await assert.rejects(
		s.commit(id, "Typed after the restore", "", s.as(s.admin, {}, restored)),
	);
	await copyAgain(restored);
	await deliverGitHistory(restored, {
		now: () => Date.now() + 1e9,
		fetch: s.git,
	});
	const kit = s.as(s.admin, {}, restored);
	for (const [version, body] of [
		"One\n",
		"二\n\nno line break at the end",
		"Three",
		"Four",
		"Five",
		"Six",
	].entries())
		assert.equal(
			(await kit.snapshotOf(id, { version: version + 1 })).body,
			body,
		);
	assert.equal((await kit.snapshotOf(large, { version: 1 })).body, long);
	assert.equal((await kit.draft(id)).fields.body, "Typed after the restore");
	await assert.rejects(
		kit.draft(later),
		/./,
		"a post that the backup doesn't know stays unknown",
	);
});

test("an account deletion keeps the texts of the posts that stay", async (t) => {
	const s = await setup(t);
	const mina = s.as(s.mina);
	const id = await s.commit(undefined, "One", "", mina);
	for (const text of ["Two", "Three"]) await s.commit(id, text, "", mina);
	await mina.publish(id, { head: 3, key: crypto.randomUUID() });
	await s.commit(id, "Four", "", mina);
	await s.commit(id, "Five", "", mina);
	const go = () => leave(s.env, s.coeditor, "mina@example.test", "keep");
	await five(s);
	await s.run(clear);
	assert.deepEqual(await kept(s, id), [null, null, "Three", null, "Five"]);
	const old = await s.repository(id);

	const plug = unplug(s);
	assert.equal(await go(), "unread");
	assert.deepEqual(await kept(s, id), [null, null, "Three", null, "Five"]);
	assert.deepEqual(await s.all("SELECT name FROM tp_trash"), []);
	const refused = await post(
		s.mf,
		{ action: "leave", id: s.coeditor, email: "mina@example.test", posts: "keep" },
		s.mina,
	);
	assert.equal(refused.status, 503);
	const page = await refused.text();
	assert.match(page, /href="#delete-account"/);
	assert.match(page, /id="delete-account"/);
	assert.match(page, /id="leave-dialog"/);
	const only = await post(
		s.mf,
		{ action: "leave", id: s.owner, email: "admin@example.test", posts: "keep" },
		s.admin,
	);
	assert.equal(only.status, 503);
	const advice = await only.text();
	assert.match(advice, /You are the only administrator\. Hand the team to someone else first/);
	assert.doesNotMatch(advice, /id="leave-dialog"/);
	plug();
	// Without the step before it, the database itself refuses.
	await assert.rejects(
		s.run("DELETE FROM tp_commits WHERE post=?", id),
		/text only in Git/,
	);

	assert.equal(await go(), null);
	assert.deepEqual(await kept(s, id), ["One", "Two", "Three"]);
	assert.deepEqual(await s.copy(), { posts: 1, problems: 0 });
	const now = await s.repository(id);
	assert.notEqual(now, old);
	assert.equal(s.commits(now).length, 3);
	await s.run(clear);
	assert.deepEqual(await kept(s, id), [null, null, "Three"]);
	const articles = memberArticles(s.env, s.request(s.admin));
	assert.equal((await articles.read(id)).body, "Three");
});

test("a text only leaves the database for Git, and only comes back as it was", async (t) => {
	const s = await setup(t);
	const id = await five(s);
	await s.run(clear);
	await assert.rejects(
		s.run("UPDATE tp_versions SET in_git=0 WHERE in_git=1"),
		/immutable/,
	);
	// A post that starts again without its texts gets no empty commits.
	await s.run("DROP TRIGGER tp_commit_text");
	await s.run("DELETE FROM tp_commits WHERE post=?", id);
	await s.run(
		"UPDATE tp_repositories SET generation=generation+1,head=NULL,copied=0,checked=0,switched=0 WHERE post=?",
		id,
	);
	assert.deepEqual(await s.copy(), { posts: 1, problems: 1 });
	assert.deepEqual(await s.stored(id), []);
});
