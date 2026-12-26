// Save: one commit in Git, then the version. What happens when it stops in between.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { copies, copyAgain } from "../packages/zudo-team-posts/dist/copies.js";
import { afterGitWrites } from "../packages/zudo-team-posts/dist/delivery.js";
import { recoverVersions, settle } from "../packages/zudo-team-posts/dist/saving.js";
import {
	agentArticles,
	memberArticles,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { migrate } from "../scripts/local.mjs";
import { fields, key, setup } from "./git-fixture.mjs";

const MINUTE = 60_000;
const isPush = (input, init) =>
	init?.method === "POST" && String(input).endsWith("/git-receive-pack");
const code = (code) => ({ code });
/** The database `db`, in which `work` comes right before the first write after `reached`. */
const interrupted = (db, work, reached = "") => {
	let near = !reached;
	return new Proxy(db, {
		get(_, name) {
			if (name === "prepare")
				return (query) => {
					near ||= query.includes(reached);
					return db.prepare(query);
				};
			if (name === "batch")
				return async (steps) => {
					const first = near && work;
					if (first) work = null;
					await first?.();
					return db.batch(steps);
				};
			const value = db[name];
			return typeof value === "function" ? value.bind(db) : value;
		},
	});
};
/** Restores what the database knew when a post had `head` versions. `early` is its row in tp_repositories then, if it had one. */
async function restore(s, id, head, early) {
	const guards = await s.all(
		"SELECT name,sql FROM sqlite_schema WHERE type='trigger' AND tbl_name IN ('tp_versions','tp_checkpoints','tp_references','tp_commits') AND sql LIKE '%DELETE ON%'",
	);
	for (const { name } of guards) await s.run("DROP TRIGGER " + name);
	const later = "(SELECT seq FROM tp_versions WHERE post=?1 AND version>?2)";
	for (const sql of [
		`DELETE FROM tp_checkpoints WHERE revision IN ${later}`,
		`DELETE FROM tp_references WHERE revision IN ${later}`,
		"DELETE FROM tp_requests WHERE post=?1 AND version>?2",
		"UPDATE tp_posts SET head=?2 WHERE id=?1",
		"DELETE FROM tp_versions WHERE post=?1 AND version>?2",
	])
		await s.run(sql, id, head);
	await s.run("DELETE FROM tp_drafts WHERE post=?", id);
	await s.run("DELETE FROM tp_commits WHERE post=? AND version>?", id, early?.copied ?? 0);
	if (early)
		await s.run("UPDATE tp_repositories SET copied=?2,checked=?2,head=?3 WHERE post=?1", id, early.copied, early.head);
	else await s.run("DELETE FROM tp_repositories WHERE post=?", id);
	for (const { sql } of guards) await s.run(sql);
}
/** Fails unless Git and the database hold the same versions, and nothing is under way. */
async function same(s, id, subjects) {
	const versions = await s.all("SELECT * FROM tp_versions WHERE post=? ORDER BY version", id);
	const stored = await s.stored(id);
	const row = await s.state(id);
	assert.deepEqual(await s.all("SELECT 1 FROM tp_pending WHERE post=?", id), []);
	assert.deepEqual([row.copied, row.checked, row.problem], [versions.length, versions.length, null]);
	assert.deepEqual(stored.map((c) => c.version), versions.map((v) => v.version));
	const log = s.commits(await s.repository(id));
	assert.deepEqual([...new Set(stored.map((c) => c.commit_oid))], log.map((c) => c.oid));
	if (subjects) assert.deepEqual(log.map((c) => c.subject), subjects);
	return versions;
}

test("a Save is one commit, and autosaves are none", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One", "First outline");
	const name = await s.repository(id);
	for (let i = 0; i < 4; i++) await s.type(id, "Autosave " + i);
	assert.equal(s.remote.pushCount(name), 1);
	await s.commit(id, "Two");
	assert.equal(s.remote.pushCount(name), 2);
	await same(s, id, ["First outline", 'Update "Harbour notes"']);
	const [entry] = await s.kit.timeline(id);
	assert.deepEqual([entry.version, entry.comment, entry.edits.plus, entry.edits.minus], [2, "", 1, 1]);
	// Nothing is left for the background to copy.
	assert.deepEqual(await s.copy(), { posts: 0, problems: 0 });
});

test("the comment and the title are one line of the commit, whatever is in them", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, fields("A", 'A "quoted"\ntitle 港'));
	await s.commit(id, fields("B", 'A "quoted"\ntitle 港'), "折り目を東へ");
	const versions = await same(s, id);
	assert.equal(versions[0].title, 'A "quoted"\ntitle 港');
	const log = s.commits(await s.repository(id));
	assert.equal(log[0].subject, 'Add "A "quoted" title 港"');
	assert.equal(log[1].subject, "折り目を東へ");
	// A comment that comes later changes History, not Git.
	await s.kit.annotate(id, { version: 1, name: "Later" });
	assert.equal((await s.kit.timeline(id)).at(-1).comment, "Later");
	await same(s, id);
});

for (const kind of ["drop-response", "truncate-response"])
	test(`a push that arrived without an answer isn't sent twice (${kind})`, async (t) => {
		const s = await setup(t);
		const id = await s.commit(undefined, "One", "One");
		await s.type(id, "Two");
		const save = await s.press(id, "Two");
		s.remote.inject({ kind });
		const first = await save.send().catch((error) => error);
		// Either the head was read afterwards, or the same request finds out.
		if (first instanceof Error) assert.equal(first.code, "checking");
		assert.deepEqual(await save.send(), { id, version: 2, published: null });
		assert.equal(s.remote.pushCount(await s.repository(id)), 2);
		await same(s, id, ["One", "Two"]);
	});

test("a push that never arrived is sent again as the same commit", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One", "One");
	await s.type(id, "Two");
	const save = await s.press(id, "Two");
	const offline = s.as(s.admin, {
		fetch: async (input, init) => {
			if (isPush(input, init)) throw new TypeError("offline");
			return s.git(input, init);
		},
	});
	await assert.rejects(save.send(offline), code("checking"));
	const [{ commit_oid }] = await s.all("SELECT commit_oid FROM tp_pending");
	assert.equal((await s.kit.draft(id)).pending, true);
	assert.equal((await s.kit.timeline(id)).length, 1, "it isn't a version yet");
	// Another request comes a while later, and the commit is still the same.
	s.wait(MINUTE);
	assert.deepEqual(await save.send(), { id, version: 2, published: null });
	await same(s, id, ["One", "Two"]);
	assert.equal(s.remote.head(await s.repository(id)), commit_oid);
});

test("a refusal after an unknown push keeps the Save, and a clear refusal ends it", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One", "One");
	await s.type(id, "Two");
	const save = await s.press(id, "Two");
	const refuse = (kind) => s.remote.inject({ kind });
	refuse("capacity-account");
	await assert.rejects(save.send(), (error) => {
		assert.equal(error.code, "unsaved");
		assert.match(error.message, /Not saved\. The Cloudflare account has no room/);
		return true;
	});
	const state = await s.kit.draft(id);
	assert.deepEqual([state.pending, state.head, state.fields.body], [false, 1, "Two"], "the text is still there");

	const offline = s.as(s.admin, {
		fetch: async (input, init) => {
			if (isPush(input, init)) throw new TypeError("offline");
			return s.git(input, init);
		},
	});
	await assert.rejects(save.send(offline), code("checking"));
	refuse("capacity-account");
	await assert.rejects(save.send(), code("checking"));
	assert.equal((await s.kit.draft(id)).pending, true);
	// After fifteen minutes the first push can't arrive any more.
	s.wait(16 * MINUTE);
	// It is given up, and the request makes a new one, which is refused too.
	refuse("capacity-account");
	refuse("capacity-account");
	await assert.rejects(save.send(), code("unsaved"));
	assert.equal((await s.kit.draft(id)).pending, false);
	await save.send();
	await same(s, id, ["One", "Two"]);
});

test("a Save that can't get a token ends, and frees the post for others", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One", "One");
	await s.type(id, "Two");
	const save = await s.press(id, "Two");
	const { ARTIFACTS } = s.env;
	const broken = {
		...s.env,
		ARTIFACTS: new Proxy(ARTIFACTS, {
			get: (target, name) =>
				name !== "get"
					? target[name].bind(target)
					: async (repository) => {
							const handle = await target.get(repository);
							return new Proxy(handle, {
								get: (inner, key) => {
									if (key === "createToken") return async () => Promise.reject(Error("no tokens"));
									const value = inner[key];
									return typeof value === "function" ? value.bind(inner) : value;
								},
							});
						},
		}),
	};
	const without = s.as(s.admin, {}, broken);
	await assert.rejects(save.send(without), code("unsaved"));
	assert.equal((await s.kit.draft(id)).pending, false);

	// After a push without an answer it isn't known at first, and tries without a token don't put that off.
	const offline = s.as(s.admin, {
		fetch: async (input, init) => {
			if (isPush(input, init)) throw new TypeError("offline");
			return s.git(input, init);
		},
	});
	await assert.rejects(save.send(offline), code("checking"));
	s.wait(10 * MINUTE);
	await assert.rejects(save.send(without), code("checking"));
	s.wait(6 * MINUTE);
	await assert.rejects(save.send(without), code("unsaved"));
	assert.equal((await s.kit.draft(id)).pending, false);

	// One that did arrive is finished without a token.
	const lost = s.as(s.admin, {
		fetch: async (input, init) => {
			const response = await s.git(input, init);
			if (isPush(input, init)) {
				s.env.ARTIFACTS.get = async () => Promise.reject(Error("offline"));
				throw new TypeError("offline");
			}
			return response;
		},
	});
	const { get } = s.env.ARTIFACTS;
	await assert.rejects(save.send(lost), code("checking"));
	s.env.ARTIFACTS.get = get;
	assert.deepEqual(await save.send(without), { id, version: 2, published: null });
	await same(s, id, ["One", "Two"]);
});

test("a push that arrived long ago isn't given up while Git can't be reached", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One", "One");
	const { ARTIFACTS } = s.env;
	const { get } = ARTIFACTS;
	const down = async () => Promise.reject(Error("offline"));
	const lost = s.as(s.admin, {
		fetch: async (input, init) => {
			const response = await s.git(input, init);
			if (!isPush(input, init)) return response;
			ARTIFACTS.get = down;
			throw new TypeError("offline");
		},
	});
	for (const readable of [true, false]) {
		const version = readable ? 2 : 3;
		await s.type(id, "Text " + version);
		const save = await s.press(id, "Save " + version);
		await assert.rejects(save.send(lost), code("checking"));
		ARTIFACTS.get = get;
		s.wait(16 * MINUTE);
		// Without a connection, the next push certainly sends nothing.
		const unreachable = s.as(s.admin, {
			fetch: () => {
				if (!readable) ARTIFACTS.get = down;
				return down();
			},
		});
		if (!readable) {
			await assert.rejects(save.send(unreachable), code("checking"));
			ARTIFACTS.get = get;
			assert.equal((await s.kit.draft(id)).pending, true);
		}
		assert.deepEqual(await save.send(readable ? unreachable : s.as()), { id, version, published: null });
	}
	await same(s, id, ["One", "Save 2", "Save 3"]);
});

test("a request that is repeated while the first one ends makes one post", async (t) => {
	const s = await setup(t);
	const change = fields("Sent twice");
	const options = { expected: 0, publish: false, key: key() };
	const send = (DB) =>
		memberArticles({ ...s.env, DB }, s.request(s.admin), undefined, {
			now: Date.now,
			fetch: s.git,
		}).save(change, options);
	const { DB } = s.env;
	let first;
	// The second one has looked for an answer already when the first one stores it.
	const meanwhile = (query) => ({
		bind: (...values) => ({
			async all() {
				first ??= await send(DB);
				return DB.prepare(query).bind(...values).all();
			},
		}),
	});
	const slow = {
		batch: DB.batch.bind(DB),
		exec: DB.exec.bind(DB),
		prepare: (query) =>
			/^SELECT post FROM tp_pending/.test(query) ? meanwhile(query) : DB.prepare(query),
	};
	const second = await send(slow);
	assert.ok(first);
	assert.deepEqual(second, first);
	assert.deepEqual(await s.all("SELECT id,head FROM tp_posts"), [{ id: first.id, head: 1 }]);
	await same(s, first.id);
});

test("an app that changes two posts at once with the same key leaves both usable", async (t) => {
	const s = await setup(t);
	const app = (DB = s.env.DB) =>
		agentArticles(
			{ ...s.env, DB },
			async () => ({
				member: s.owner,
				client: "app",
				scopes: ["draft"],
				expiresAt: Date.now() + MINUTE,
			}),
			{ now: Date.now, fetch: s.git },
		);
	const options = (id, expected, shared = key()) => ({ id, expected, publish: false, key: shared });
	const add = (title) =>
		app().save({ ...fields(title, title), agentName: "Notebook" }, options(undefined, 0));
	const [one, two] = [await add("One"), await add("Two")];
	const shared = key();
	// The second one has looked for the key already when the first one ends.
	const slow = interrupted(s.env.DB, () =>
		app().save(fields("One, changed"), options(one.id, 1, shared)),
	);
	const second = app(slow).save(fields("Two, changed"), options(two.id, 1, shared));
	assert.deepEqual(await second, { id: two.id, version: 2 });
	assert.deepEqual(await app().save(fields("Two, again"), options(two.id, 2)), {
		id: two.id,
		version: 3,
	});
	assert.equal((await same(s, one.id)).at(-1).body, "One, changed");
	assert.equal((await same(s, two.id)).at(-1).body, "Two, again");
});

test("a post that is moved to draft while an app's update waits for Git stays a draft", async (t) => {
	const s = await setup(t);
	const offline = async (input, init) => {
		if (isPush(input, init)) throw new TypeError("offline");
		return s.git(input, init);
	};
	const app = (fetch, now = Date.now) =>
		agentArticles(
			s.env,
			async () => ({
				member: s.owner,
				client: "app",
				scopes: ["draft", "publish"],
				expiresAt: Date.now() + MINUTE,
			}),
			{ now, fetch },
		);
	const { id } = await app(s.git).save(
		{ ...fields("One"), agentName: "Notebook" },
		{ expected: 0, publish: true, key: key() },
	);
	const update = (body, expected, ...how) =>
		app(...how).save(fields(body), { id, expected, publish: true, key: key() });
	await assert.rejects(update("Two", 1, offline, () => Date.now() - MINUTE), code("checking"));
	await s.kit.withdraw(id, { published: 1 });
	await settle(s.env, id, { now: Date.now, fetch: s.git });
	const draft = await s.kit.draft(id);
	assert.deepEqual([draft.head, draft.published], [2, null]);
	assert.deepEqual(
		await s.all("SELECT action,version FROM tp_publications WHERE post=? ORDER BY seq", id),
		[
			{ action: "publish", version: 1 },
			{ action: "withdraw", version: 1 },
		],
	);
	assert.equal((await same(s, id)).at(-1).live, 0);
	// An update that comes after that publishes the post.
	await update("Three", 2, s.git);
	assert.equal((await s.kit.draft(id)).published, 3);
});

test("a zero character in a comment doesn't stop the Save", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One", "\0First");
	await s.type(id, "Two");
	await (await s.press(id, "\0")).send();
	await s.kit.annotate(id, { version: 2, name: "Sec\0ond", notes: "\0" });
	assert.deepEqual(
		(await s.kit.timeline(id)).map((entry) => entry.comment),
		["Second", "First"],
	);
});

test("a slow Save that another run finished meanwhile isn't reported as not saved", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One", "One");
	await s.type(id, "Two");
	const save = await s.press(id, "Two");
	const { get } = s.env.ARTIFACTS;
	const ARTIFACTS = {
		...s.env.ARTIFACTS,
		get: async (name) => {
			const handle = await get.call(s.env.ARTIFACTS, name);
			return Object.assign(Object.create(handle), {
				info: () => handle.info(),
				createToken: async () => {
					// The lease ran out while this one waited for its token.
					s.wait(MINUTE);
					await settle(s.env, id, { now: () => Date.now() + MINUTE, fetch: s.git });
					throw Error("no token");
				},
			});
		},
	};
	await assert.rejects(save.send(s.as(s.admin, {}, { ...s.env, ARTIFACTS })), code("checking"));
	assert.deepEqual(await save.send(), { id, version: 2, published: null });
	await same(s, id, ["One", "Two"]);
});

test("a first autosave never lands on a version that its text doesn't know", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One");
	await s.share(id, s.coeditor, true, 0);
	const mina = s.as(s.mina);
	const DB = interrupted(s.env.DB, () => s.commit(id, "Kit wrote this"));
	const slow = s.as(s.mina, {}, { ...s.env, DB });
	await assert.rejects(s.type(id, "One, and Mina", slow), code("stale"));
	assert.equal((await mina.draft(id)).revision, 0);
	assert.equal((await mina.draft(id)).fields.body, "Kit wrote this");
});

test("two publish requests at once are recorded once", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One");
	await Promise.all([1, 2, 3].map(() => s.kit.publish(id, { head: 1, key: key() }).catch(() => {})));
	const rows = () => s.all("SELECT action,version FROM tp_publications WHERE post=? ORDER BY seq", id);
	assert.deepEqual(await rows(), [{ action: "publish", version: 1 }]);
	await s.kit.withdraw(id, { published: 1 });
	await s.kit.publish(id, { head: 1, key: key() });
	assert.deepEqual((await rows()).map((row) => row.action), ["publish", "withdraw", "publish"]);
});

test("a Save that stopped after its push is finished by the next visit", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One", "One");
	await s.type(id, "Two");
	const save = await s.press(id, "Two");
	await s.run(
		"CREATE TRIGGER fixture_failure BEFORE INSERT ON tp_versions BEGIN SELECT RAISE(ABORT,'fixture failure'); END",
	);
	await assert.rejects(save.send(), code("checking"));
	await s.run("DROP TRIGGER fixture_failure");
	const name = await s.repository(id);
	assert.equal(s.remote.pushCount(name), 2);
	const waits = [];
	afterGitWrites(
		new Request(new URL("/?view=write&id=" + id, s.url)),
		new Response(null),
		s.env,
		{ waitUntil: (work) => waits.push(work) },
		{ fetch: s.git },
	);
	await Promise.all(waits);
	await same(s, id, ["One", "Two"]);
	assert.equal(s.remote.pushCount(name), 2, "the commit was there already");
	// The answer to the first request comes late, and says the same.
	assert.deepEqual(await save.send(), { id, version: 2, published: null });
	assert.equal((await s.kit.timeline(id)).length, 2);
});

test("what is typed during a Save stays unsaved", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One");
	await s.type(id, "Two");
	let typed = false;
	const meanwhile = s.as(s.admin, {
		fetch: async (input, init) => {
			if (isPush(input, init) && !typed) {
				typed = true;
				await s.type(id, "Two and more");
			}
			return s.git(input, init);
		},
	});
	await (await s.press(id)).send(meanwhile);
	assert.ok(typed);
	const state = await s.kit.draft(id);
	assert.deepEqual(
		[state.fields.body, state.headFields.body, state.base, state.head],
		["Two and more", "Two", 2, 2],
	);
	await s.commit(id, "Two and more");
	// A backup that began before the end of the Save, and arrives after it.
	await s.type(id, "Three");
	const save = await s.press(id);
	const DB = interrupted(s.env.DB, () => save.send(), "UPDATE tp_drafts SET revision");
	await s.type(id, "Three and more", s.as(s.admin, {}, { ...s.env, DB }));
	const late = await s.kit.draft(id);
	assert.deepEqual([late.fields.body, late.base, late.head], ["Three and more", 4, 4]);
	await same(s, id);
});

test("two co-editors who save together don't lose a word", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One");
	await s.share(id, s.coeditor, true, 0);
	const mina = s.as(s.mina);
	await s.type(id, "Kit's");
	await s.type(id, "Mina's", mina);
	const saves = [await s.press(id, "Kit"), await s.press(id, "Mina", mina)];
	const results = await Promise.allSettled(saves.map(({ send }) => send()));
	assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
	assert.equal(results.find((r) => r.status === "rejected").reason.code, "stale");
	const [versions, kit, other] = [await same(s, id), await s.kit.draft(id), await mina.draft(id)];
	assert.equal(versions.length, 2);
	assert.deepEqual([kit.fields.body, other.fields.body], ["Kit's", "Mina's"]);
	assert.deepEqual([kit.base, other.base].sort(), [1, 2], "one of them combines first");
});

test("the same press twice makes one version", async (t) => {
	const s = await setup(t);
	const { id } = await s.type(undefined, "One");
	const { send } = await s.press(id);
	assert.deepEqual(await Promise.all([send(), send(), send()]), Array(3).fill({ id, version: 1, published: null }));
	await same(s, id);
});

test("access that ends during a Save doesn't undo it", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One");
	await s.share(id, s.coeditor, true, 0);
	await s.type(id, "Mina's", s.as(s.mina));
	const mina = s.as(s.mina, {
		fetch: async (input, init) => {
			if (isPush(input, init)) await s.share(id, s.coeditor, false, 1);
			return s.git(input, init);
		},
	});
	const { send } = await s.press(id, "", mina);
	await send();
	assert.equal((await same(s, id))[1].actor, s.coeditor);
	await assert.rejects(mina.draft(id), code("unavailable"));
});

test("an image in a Save can't be deleted while it is under way", async (t) => {
	const s = await setup(t);
	const media = memberMedia(s.env, s.request(s.admin));
	const picture = await media.upload(
		new File([readFileSync("scripts/studio/zudo-team-posts-slack.png")], "logo.png", { type: "image/png" }),
		"Logo",
		"Work",
	);
	const { id } = await s.type(undefined, `![Logo](asset:${picture})`);
	const { send } = await s.press(id);
	const seen = [];
	await send(
		s.as(s.admin, {
			fetch: async (input, init) => {
				if (isPush(input, init)) await media.remove(picture).catch((error) => seen.push(error.code));
				return s.git(input, init);
			},
		}),
	);
	assert.deepEqual(seen, ["in-use"]);
	const [version] = await same(s, id);
	assert.deepEqual(JSON.parse(version.assets), [picture]);
});

test("without Artifacts nothing is saved, and everything else works", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One");
	await s.kit.publish(id, { head: 1, key: key() });
	const { ARTIFACTS: _, ...env } = s.env;
	Object.assign(s.env, { ARTIFACTS: undefined });
	await s.type(id, "Two");
	await assert.rejects(async () => (await s.press(id)).send(), code("setup"));
	assert.equal((await s.kit.draft(id)).fields.body, "Two");
	const team = memberArticles(env, s.request(s.mina));
	assert.equal((await team.feed({ q: "One" })).items.length, 1);
	assert.equal((await team.read(id)).body, "One");
	await s.kit.withdraw(id, { published: 1 });
});

test("a version can't skip Git", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One");
	await assert.rejects(
		s.run(
			"INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live) VALUES(?,2,?,'T','S','P','B','[]',0)",
			id,
			s.owner,
		),
		/not committed/,
	);
});

test("while the older versions are copied, a Save goes on and is copied after them", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "Old", "Old");
	await s.commit(id, "New", "New");
	assert.deepEqual(await s.stored(id), []);
	await s.copy();
	const name = await s.repository(id);
	await same(s, id, ["Old", "New"]);
	assert.equal((await s.state(id)).switched, 1);
	await s.commit(id, "Newer", "Newer");
	assert.equal(s.remote.pushCount(name), 2);
	await same(s, id, ["Old", "New", "Newer"]);
});

test("a database that went back in time gets its versions from Git", async (t) => {
	const s = await setup(t);
	const texts = ["One", "Two\n", "三\nno line break", "Four"];
	const id = await s.commit(undefined, texts[0], "One");
	const early = await s.state(id);
	await s.type(id, texts[1]);
	const { head, revision } = await s.kit.draft(id);
	const notes = "From the pier\n" + "🐚".repeat(700);
	await s.as().checkpoint(id, { head, revision, name: "Two", notes, key: key() });
	for (const body of texts.slice(2)) await s.commit(id, body);
	const saved = () =>
		s.all(`SELECT version,title,summary,topic,body,recorded,actor,name,notes
 FROM tp_versions v LEFT JOIN tp_checkpoints c ON c.revision=v.seq ORDER BY version`);
	const before = await saved();
	assert.equal(before[1].notes, notes);
	const oids = (await s.stored(id)).map((c) => c.commit_oid);
	// As after restoring the database to a point after the first Save.
	const guard = (await s.all("SELECT sql FROM sqlite_schema WHERE type='trigger' AND tbl_name='tp_versions' AND sql LIKE '%BEFORE DELETE%'"))[0]?.sql;
	const names = await s.all("SELECT name FROM sqlite_schema WHERE type='trigger' AND tbl_name IN ('tp_versions','tp_checkpoints','tp_references') AND sql LIKE '%DELETE ON%'");
	for (const { name } of names) await s.run("DROP TRIGGER " + name);
	assert.ok(guard);
	for (const sql of [
		"DELETE FROM tp_checkpoints WHERE revision>(SELECT min(seq) FROM tp_versions)",
		"DELETE FROM tp_references",
		"DELETE FROM tp_requests",
		"DELETE FROM tp_commits WHERE version>1",
		"DELETE FROM tp_drafts",
		"UPDATE tp_posts SET head=1",
		"DELETE FROM tp_versions WHERE version>1",
	])
		await s.run(sql);
	await s.run("UPDATE tp_repositories SET copied=1,checked=1,head=? WHERE post=?", early.head, id);

	await s.type(id, "A different second version");
	await assert.rejects(async () => (await s.press(id)).send(), code("stopped"));
	assert.equal((await s.state(id)).problem, "diverged");
	// Git stops answering after the first of them. The others are still missing.
	const { ARTIFACTS } = s.env;
	let texted = 0;
	await copyAgain({
		...s.env,
		ARTIFACTS: {
			...ARTIFACTS,
			async get(name) {
				const { readBlob, ...repository } = await ARTIFACTS.get(name);
				return {
					...repository,
					async readBlob(hash) {
						if (texted++) throw Error("Git is away");
						return readBlob(hash);
					},
				};
			},
		},
	});
	assert.equal((await s.kit.draft(id)).head, 2);
	assert.equal((await s.state(id)).problem, "diverged");
	await copyAgain(s.env);
	assert.equal((await s.state(id)).problem, null);
	assert.deepEqual(await saved(), before);
	assert.deepEqual((await s.stored(id)).map((c) => c.commit_oid), oids);
	await same(s, id);
	const state = await s.kit.draft(id);
	assert.deepEqual([state.fields.body, state.base, state.head], ["A different second version", 1, 4]);
	assert.equal(await recoverVersions(s.env, id, { fetch: s.git }), 0, "again changes nothing");

	// Without the last common version there is nothing to go on from: everything is copied anew.
	await s.run("UPDATE tp_repositories SET head=?,problem='diverged' WHERE post=?", "0".repeat(40), id);
	await copyAgain(s.env);
	assert.equal((await s.state(id)).switched, 0);
	await s.copy();
	assert.equal((await s.state(id)).switched, 1);
	await same(s, id);
});

test("the guide's step after a restore finds the posts that lack versions", async (t) => {
	const s = await setup(t);
	const [, mark] = /`(UPDATE tp_repositories SET problem='diverged'[^`]*)`/.exec(
		readFileSync("docs/setup.md", "utf8"),
	);
	const texts = async (id) =>
		(await s.all("SELECT body FROM tp_versions WHERE post=? ORDER BY version", id)).map((v) => v.body);
	const ids = [];
	for (let i = 0; i < 6; i++) ids.push(await s.commit(undefined, "One"));
	const [ahead, repeated] = ids;
	for (const id of [ahead, repeated]) {
		const early = await s.state(id);
		await s.commit(id, "Two");
		await restore(s, id, 1, early);
	}
	// Not copied yet when the backup was made, and not saved yet.
	const older = await s.save(await s.save(undefined, "One"), "Two");
	await s.copy();
	await s.commit(older, "Three");
	await restore(s, older, 2);
	const { id: unsaved } = await s.type(undefined, "One");
	await s.commit(unsaved, "One");
	await s.commit(unsaved, "Two");
	await restore(s, unsaved, 0);
	await s.copy();
	assert.deepEqual((await copies(s.env)).problems, [], "nothing shows it");
	await s.run(mark);
	assert.equal((await copies(s.env)).problems.length, 7);

	// A Save without a new text sends nothing, so it says nothing about Git.
	await memberArticles(s.env, s.request(s.admin), undefined, { fetch: s.git }).save(fields("One"), {
		id: repeated,
		expected: 1,
		publish: false,
		key: key(),
	});
	// Git doesn't find what a commit holds. That is no reason to give the version up.
	const { ARTIFACTS } = s.env;
	for (const read of ["readTree", "readBlob"])
		await copyAgain({
			...s.env,
			ARTIFACTS: {
				...ARTIFACTS,
				get: async (name) => ({ ...(await ARTIFACTS.get(name)), [read]: async () => null }),
			},
		});
	assert.deepEqual(
		(await copies(s.env)).problems.map(({ post }) => post),
		[ahead, repeated, older].sort(),
		"the others are done",
	);
	await copyAgain(s.env);
	assert.deepEqual((await copies(s.env)).problems, []);
	assert.deepEqual(await texts(ahead), ["One", "Two"]);
	assert.deepEqual(await texts(repeated), ["One", "One", "Two"]);
	assert.deepEqual(await texts(older), ["One", "Two", "Three"]);

	await s.type(unsaved, "Typed after the restore");
	await assert.rejects(async () => (await s.press(unsaved)).send(), code("stopped"));
	assert.deepEqual((await copies(s.env)).problems, [{ post: unsaved, problem: "diverged" }]);
	await copyAgain(s.env);
	assert.deepEqual(await texts(unsaved), ["One", "Two"]);
	for (const id of [...ids, older, unsaved]) {
		await same(s, id);
		assert.equal((await s.state(id)).generation, 1);
	}
});

test("Try again twice at once copies a post once", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One");
	await s.commit(id, "Two");
	await s.run("UPDATE tp_repositories SET head=?,problem='diverged' WHERE post=?", "0".repeat(40), id);
	const binding = s.env.ARTIFACTS;
	let go, ask;
	const asked = new Promise((resolve) => (ask = resolve));
	const gate = new Promise((resolve) => (go = resolve));
	const slow = copyAgain({
		...s.env,
		ARTIFACTS: {
			...binding,
			get: async (...input) => {
				ask();
				await gate;
				return binding.get(...input);
			},
		},
	});
	await asked;
	await copyAgain(s.env);
	await s.copy();
	go();
	await slow;
	assert.equal((await s.state(id)).generation, 2);
	assert.equal((await s.stored(id)).length, 2);
	await same(s, id);
});

test("a post whose repository somebody deleted gets a new one", async (t) => {
	const s = await setup(t);
	const id = await s.commit(undefined, "One");
	await s.run("UPDATE tp_repositories SET head=?,problem='diverged' WHERE post=?", "0".repeat(40), id);
	await s.env.ARTIFACTS.delete(await s.repository(id));
	await copyAgain(s.env);
	await s.copy();
	await s.commit(id, "Two");
	assert.equal(s.commits(await s.repository(id, 2)).length, 2);
	await same(s, id);
});

test("migration 0018 gives a shared draft to its last editor, and back", async (t) => {
	const s = await setup(t, { until: "0017" });
	const insert = async (id, member, body, head = 1) => {
		await s.run("INSERT INTO tp_posts(id,owner,client) VALUES(?,?,'')", id, s.owner);
		if (head)
			await s.run(
				"INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live) VALUES(?,1,?,'T','S','P','Saved','[]',0)",
				id,
				s.owner,
			);
		if (member !== s.owner && head) await s.run("INSERT INTO tp_sharing VALUES(?,1,?,?,1)", id, s.owner, member);
		await s.run(
			"INSERT INTO tp_drafts(post,base,revision,actor,last_key,title,summary,topic,body,assets) VALUES(?,?,3,?,'k','T','S','P',?,'[]')",
			id,
			head,
			member,
			body,
		);
	};
	await insert("own", s.owner, "Kit's");
	await insert("shared", s.coeditor, "Mina's");
	await insert("new", s.owner, "Never saved", 0);
	const drafts = "SELECT post,member,revision,body FROM tp_drafts ORDER BY post";
	await migrate(s.db);
	const expected = [
		{ post: "new", member: s.owner, revision: 3, body: "Never saved" },
		{ post: "own", member: s.owner, revision: 3, body: "Kit's" },
		{ post: "shared", member: s.coeditor, revision: 3, body: "Mina's" },
	];
	assert.deepEqual(await s.all(drafts), expected);
	await migrate(s.db);
	assert.deepEqual(await s.all(drafts), expected, "a second run changes nothing");
	const steps = (step) =>
		readFileSync(`packages/zudo-team-posts/migrations/${step}.down.sql`, "utf8")
			.split("\n-- next\n")
			.map((sql) => s.db.prepare(sql));
	const down = () => [...steps("0020"), ...steps("0019"), ...steps("0018")];
	await s.db.batch([
		...down(),
		s.db.prepare("DELETE FROM tp_migrations WHERE id>='0018'"),
	]);
	assert.deepEqual(
		await s.all(drafts.replace("member", "actor member")),
		expected,
	);
	await migrate(s.db);
	assert.deepEqual(await s.all(drafts), expected);
	// Of two drafts, the one of somebody without access isn't the shared one.
	await s.run(
		"INSERT INTO tp_drafts SELECT post,?,base,revision,'k2',title,summary,topic,'Kit too',assets,updated-9 FROM tp_drafts WHERE post='shared'",
		s.owner,
	);
	await s.run("DELETE FROM tp_editors WHERE post='shared' AND member=?", s.coeditor);
	await s.db.batch(down());
	assert.deepEqual(await s.all("SELECT actor,body FROM tp_drafts WHERE post='shared'"), [
		{ actor: s.owner, body: "Kit too" },
	]);
	assert.deepEqual(await s.all("SELECT DISTINCT actor,body FROM tp_saves WHERE post='shared'"), [
		{ actor: s.coeditor, body: "Mina's" },
	]);
});
