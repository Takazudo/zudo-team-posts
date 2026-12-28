// Copying the saved versions to Git: what arrives, and what happens when something goes wrong.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
	createBindingObjectReader,
	createSmartHttpTransport,
	ensureRepository,
	issueToken,
	prepareCommits,
	pushPrepared,
	repositoryPresence,
	sha256Hex,
} from "@takazudo/zudo-artifacts-store";
import { copies, copyAgain } from "../packages/zudo-team-posts/dist/copies.js";
import { afterGitWrites } from "../packages/zudo-team-posts/dist/delivery.js";
import { deletePost } from "../packages/zudo-team-posts/dist/leaving.js";
import {
	agentArticles,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { migrate, post } from "../scripts/local.mjs";
import { fields, key, setup } from "./git-fixture.mjs";

const HOUR = 3600_000;
const picture = readFileSync("scripts/studio/zudo-team-posts-slack.png");
const upload = (env, request) =>
	memberMedia(env, request).upload(
		new File([picture], "logo.png", { type: "image/png" }),
		"Logo",
		"Work",
	);
const isPush = (input, init) =>
	init?.method === "POST" && String(input).endsWith("/git-receive-pack");
/** Fails unless every version is in the repository, once, in order and checked. */
async function complete(s, id, subjects) {
	const row = await s.state(id);
	const [{ head }] = await s.all("SELECT head FROM tp_posts WHERE id=?", id);
	assert.equal(row.copied, head);
	assert.equal(row.checked, head);
	for (const field of ["sending", "target", "lease", "problem", "retry"])
		assert.equal(row[field], null, field);
	const log = s.commits(await s.repository(id));
	assert.equal(log.at(-1).oid, row.head);
	if (subjects) assert.deepEqual(log.map((c) => c.subject), subjects);
	const stored = await s.stored(id);
	assert.deepEqual(stored.map((c) => c.version), Array.from({ length: head }, (_, i) => i + 1));
	assert.ok(stored.every((c) => c.verified === 1));
	assert.deepEqual([...new Set(stored.map((c) => c.commit_oid))], log.map((c) => c.oid));
	return log;
}

/** Adds a post with these versions straight to the database. */
async function insertPost({ db, owner }, id, bodies) {
	await db.batch([
		db.prepare("INSERT INTO tp_posts(id,owner,client) VALUES(?,?,'')").bind(id, owner),
		...bodies.map((body, i) =>
			db
				.prepare(
					"INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live) VALUES(?,?,?,'T','S','P',?,'[]',0)",
				)
				.bind(id, i + 1, owner, body),
		),
	]);
	return id;
}
/** Adds a commit to a repository, as somebody with a write token could. */
async function commitOnTop({ env, remote, git }, name) {
	const { remote: url } = await ensureRepository(env.ARTIFACTS, name);
	const reader = createBindingObjectReader(env.ARTIFACTS);
	const by = { name: "Somebody", email: "somebody@example.test", timestamp: 1766102400 };
	const bytes = new TextEncoder().encode("Not from the app\n");
	const { prepared } = await prepareCommits({
		repository: { namespace: "default", name, generation: 1, remote: url, branch: "main" },
		base: remote.head(name),
		remote: reader,
		commits: [
			{
				operationId: "foreign",
				author: by,
				committer: by,
				message: "Foreign",
				trailers: [],
				content: {
					kind: "changes",
					changes: [{ path: "note.md", file: { mode: "100644", byteLength: bytes.length, sha256: await sha256Hex(bytes) } }],
					expect: [],
					files: { read: async () => bytes },
				},
			},
		],
	});
	const pushed = await pushPrepared(prepared, {
		transport: createSmartHttpTransport({ fetch: git }),
		credential: await issueToken(env.ARTIFACTS, name, "write", 300),
		remote: reader,
	});
	assert.equal(pushed.kind, "committed");
	return prepared.head;
}

test("every saved version becomes a commit, and an autosave doesn't", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "One", "First outline");
	for (let i = 0; i < 5; i++)
		await s.kit.sync(id, {
			revision: (await s.kit.draft(id)).revision,
			fields: fields("Autosave " + i),
			key: key(),
		});
	assert.deepEqual(await s.copy(), { posts: 1, problems: 0 });
	const [first] = await complete(s, id, ["First outline"]);
	assert.match(first.text, /^author Team Posts member <m-[0-9a-f]{32}@members\.invalid> \d+ \+0000$/m);
	assert.match(first.text, /\nTeam-Posts-Version: 1\nTeam-Posts-Kind: save\nTeam-Posts-Final-Newline: added\n/);
	for (const secret of [s.owner, id, "admin@example.test", "Kit Vale"])
		assert.ok(!first.text.includes(secret), secret);
	const requests = s.remote.requests.length;
	assert.deepEqual(await s.copy(), { posts: 0, problems: 0 }, "nothing left to do");
	assert.equal(s.remote.requests.length, requests);
	assert.equal((await s.state(id)).switched, 1, "from now on versions are saved in Git first");
});

test("the note that earlier versions of the app left with a publication is no comment", async (t) => {
	const s = await setup(t);
	const id = await insertPost(s, "published-before", ["One"]);
	await s.db
		.prepare(
			"INSERT INTO tp_checkpoints(revision,name,kind) SELECT seq,'Published to team','publish' FROM tp_versions WHERE post=?",
		)
		.bind(id)
		.run();
	await s.copy();
	const [first] = await complete(s, id, ['Add "T"']);
	assert.match(first.text, /\nTeam-Posts-Message: auto\n/);
});

test("a version without a comment names the article", async (t) => {
	const s = await setup(t);
	await s.env.DB.prepare("INSERT INTO tp_ai_identity VALUES(1,1,1)").run();
	const agent = agentArticles(
		s.env,
		async () => ({
			member: s.owner,
			client: "client-x",
			scopes: ["read", "draft", "publish"],
			expiresAt: Date.now() + 10000,
		}),
		{ fetch: s.git },
	);
	const write = (body, expected, id) =>
		agent.save(id ? { title: "港の記録", body } : { title: "港の記録", body, agentName: "Notebook" }, { id, expected, publish: false, key: key() });
	const { id } = await write("一", 0);
	await write("二\n", 1, id);
	const log = await complete(s, id, ['Add "港の記録"', 'Update "港の記録"']);
	for (const { text } of log) {
		assert.match(text, /\nTeam-Posts-Kind: agent\nTeam-Posts-Message: auto\n/);
		assert.doesNotMatch(text, /Notebook|client-x/);
	}
});

test("versions with the same text share a commit", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "Same", "One");
	// Before migration 0017 a new co-editor made a version.
	for (const [expected, allowed] of [[1, 1], [2, 0]])
		await s.run("INSERT INTO tp_sharing VALUES(?,?,?,?,?)", id, expected, s.owner, s.coeditor, allowed);
	await s.save(id, "Changed", "Two");
	await s.copy();
	await complete(s, id, ["One", "Two"]);
	const stored = await s.stored(id);
	assert.equal(new Set(stored.slice(0, 3).map((c) => c.commit_oid)).size, 1);
	// Such a version on its own has nothing to push.
	await s.run("UPDATE tp_repositories SET switched=0 WHERE post=?", id);
	await s.run("INSERT INTO tp_sharing VALUES(?,4,?,?,1)", id, s.owner, s.coeditor);
	const name = await s.repository(id);
	const pushes = s.remote.pushCount(name);
	await s.copy();
	await complete(s, id, ["One", "Two"]);
	assert.equal(s.remote.pushCount(name), pushes);
});

test("changing the co-editors makes no version and no commit", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "Together", "Start");
	await s.share(id, s.coeditor, true, 0);
	await s.save(id, "By Mina", "Mina's change", s.coeditor);
	await Promise.all([s.copy(), s.share(id, s.coeditor, false, 1)]);
	const log = await complete(s, id, ["Start", "Mina's change"]);
	const author = (c) => c.text.match(/^author .* <(.+)>/m)[1];
	assert.notEqual(author(log[0]), author(log[1]));
});

test("a long history arrives in several pushes, also when one is interrupted", async (t) => {
	const s = await setup(t);
	const id = await insertPost(s, "long", Array.from({ length: 70 }, (_, i) => "Text " + i));
	let pushes = 0;
	const lose = async (input, init) => {
		const response = await s.git(input, init);
		if (isPush(input, init) && ++pushes === 2) throw new TypeError("connection lost");
		return response;
	};
	assert.deepEqual(await s.copy(0, { fetch: lose }), { posts: 1, problems: 1 });
	const middle = await s.state(id);
	assert.equal(middle.copied, 32);
	assert.equal(middle.sending, 64);
	assert.equal(middle.problem, "transient");
	assert.deepEqual(await s.copy(), { posts: 0, problems: 0 }, "not before its time");
	// Saving goes on, and doesn't change what was already on its way.
	await s.save(id, "Text 71", "Save 71");
	assert.deepEqual(await s.copy(HOUR), { posts: 1, problems: 0 });
	const log = await complete(s, id);
	assert.equal(log.length, 71);
	assert.equal(log[70].subject, "Save 71");
	assert.equal(s.remote.pushCount(await s.repository(id)), 3, "the lost push isn't repeated");
});

test("a push that never arrived is sent again with the same commit", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "Again", "Again");
	s.remote.inject({ kind: "server-error" });
	assert.equal((await s.copy()).problems, 1);
	const { target } = await s.state(id);
	assert.equal(s.remote.head(await s.repository(id)), null);
	await s.copy(HOUR);
	const [commit] = await complete(s, id, ["Again"]);
	assert.equal(commit.oid, target);
});

for (const kind of ["drop-response", "truncate-response"])
	test(`a push whose answer is lost arrives once (${kind})`, async (t) => {
		const s = await setup(t);
		const id = await s.save(undefined, "Lost", "Lost");
		s.remote.inject({ kind });
		assert.equal((await s.copy()).problems, 1);
		await s.copy(HOUR);
		await complete(s, id, ["Lost"]);
		assert.equal(s.remote.pushCount(await s.repository(id)), 1);
	});

test("only one run at a time works on a post, and a stopped one is replaced", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "Lease", "Lease");
	const [a, b] = await Promise.all([s.copy(), s.copy()]);
	assert.equal(a.problems + b.problems, 0);
	await complete(s, id, ["Lease"]);
	assert.equal(s.remote.pushCount(await s.repository(id)), 1);
	await s.save(id, "Next", "Next");
	await s.run("UPDATE tp_repositories SET lease='gone',leased=? WHERE post=?", Date.now() + 60_000, id);
	assert.equal((await s.copy()).posts, 0);
	assert.equal((await s.copy(HOUR)).posts, 1);
	await complete(s, id, ["Lease", "Next"]);
});

test("a run that was replaced changes nothing any more", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "Slow", "Slow");
	const taken = async (input, init) => {
		const response = await s.git(input, init);
		if (isPush(input, init))
			await s.run("UPDATE tp_repositories SET lease='newer',leased=? WHERE post=?", Date.now() + 60_000, id);
		return response;
	};
	assert.deepEqual(await s.copy(0, { fetch: taken }), { posts: 1, problems: 0 });
	const row = await s.state(id);
	assert.equal(row.lease, "newer");
	assert.equal(row.copied, 0);
	await s.copy(HOUR);
	await complete(s, id, ["Slow"]);
});

test("a repository that somebody else changed is left alone, and a new one starts", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "Mine", "Mine");
	await s.copy();
	const before = await s.state(id);
	const old = await s.repository(id);
	await s.save(id, "Next", "Next");
	const foreign = await commitOnTop(s, old);
	await s.copy(HOUR);
	assert.equal(s.remote.head(old), foreign, "nothing is overwritten");
	assert.equal((await s.state(id)).generation, before.generation + 1);
	await complete(s, id, ["Mine", "Next"]);
});

test("a database that went back in time gets a new repository", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "One", "One");
	await s.copy();
	const then = await s.state(id);
	await s.save(id, "Two", "Two");
	await s.copy();
	const old = await s.repository(id);
	const head = s.remote.head(old);
	// As after going back to an earlier point, followed by a different Save.
	await s.run("DELETE FROM tp_commits WHERE post=? AND version=2", id);
	await s.run("UPDATE tp_repositories SET copied=1,checked=1,head=? WHERE post=?", then.head, id);
	await s.run("UPDATE tp_versions SET recorded=recorded+60 WHERE post=? AND version=2", id);
	for (let i = 0; i < 3; i++) await s.copy(HOUR * 7);
	assert.equal(s.remote.head(old), head);
	assert.equal((await s.state(id)).generation, then.generation + 1);
	await complete(s, id, ["One", "Two"]);
});

for (const [kind, problem, repositories] of [
	["capacity-repository", "repository-capacity", 2],
	["capacity-account", "account-capacity", 1],
])
	test(`without room (${kind}) saving goes on and the copy waits`, async (t) => {
		const s = await setup(t);
		const id = await s.save(undefined, "Full", "Full");
		s.remote.inject({ kind });
		assert.equal((await s.copy()).problems, 1);
		assert.equal((await s.state(id)).problem, problem);
		assert.deepEqual((await copies(s.env)).problems, [{ post: id, problem }]);
		await s.save(id, "Still saving", "Still saving");
		// The administrator doesn't have to wait for the next try.
		await copyAgain(s.env);
		await s.copy();
		await complete(s, id, ["Full", "Still saving"]);
		assert.deepEqual((await copies(s.env)).problems, []);

		// A new repository may help when the old one is full, but not when the account is.
		await s.save(id, "Much later", "Much later");
		for (let i = 0; i < 3; i++) {
			s.remote.inject({ kind });
			await s.copy(HOUR * 7);
		}
		await copyAgain(s.env);
		assert.equal((await s.state(id)).generation, repositories);
		await s.copy();
		await complete(s, id, ["Full", "Still saving", "Much later"]);
	});

test("a copy that differs from the saved text is reported, and made again on request", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "No line break", "One");
	await s.save(id, "Two\n", "Two");
	await s.copy();
	const old = await s.repository(id);
	const head = s.remote.head(old);
	// The file is what was sent, but it doesn't give the text of the version.
	await s.run("UPDATE tp_commits SET trailers='[]' WHERE post=? AND version=1", id);
	await s.run("UPDATE tp_repositories SET checked=0 WHERE post=?", id);
	await s.copy();
	assert.deepEqual((await s.stored(id)).map((c) => c.verified), [0, 1]);
	assert.deepEqual((await copies(s.env)).problems, [{ post: id, problem: "mismatch" }]);
	await s.save(id, "Three", "Three");
	await s.copy();
	assert.equal((await s.state(id)).problem, "mismatch", "a later version doesn't hide it");
	await copyAgain(s.env);
	await s.copy();
	assert.equal(s.remote.head(old).length, head.length);
	assert.notEqual(await s.repository(id), old);
	await complete(s, id, ["One", "Two", "Three"]);

	// A file that isn't the one that was sent.
	await s.run("UPDATE tp_commits SET digest=? WHERE post=? AND version=2", "0".repeat(64), id);
	await s.run("UPDATE tp_repositories SET checked=0 WHERE post=?", id);
	await s.copy();
	assert.deepEqual((await s.stored(id)).map((c) => c.verified), [1, 0, 1]);
});

test("Try again keeps a good copy that could not be read once", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "One", "One");
	await s.copy();
	const before = await s.state(id);
	await s.run(
		"UPDATE tp_repositories SET checked=0,problem='transient',attempts=1,retry=? WHERE post=?",
		Date.now() + HOUR,
		id,
	);
	await copyAgain(s.env);
	await s.copy();
	assert.equal((await s.state(id)).generation, before.generation);
	await complete(s, id, ["One"]);
});

test("Try again starts a new repository when sending never ends", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "One", "One");
	const unreachable = async (input, init) => {
		if (isPush(input, init)) throw new TypeError("offline");
		return s.git(input, init);
	};
	for (let i = 0; i < 3; i++) await s.copy(HOUR * 7, { fetch: unreachable });
	const stuck = await s.state(id);
	assert.ok(stuck.target);
	assert.equal(stuck.attempts, 3);
	await copyAgain(s.env);
	await s.copy();
	assert.equal((await s.state(id)).generation, stuck.generation + 1);
	await complete(s, id, ["One"]);
});

test("a stopped run can't record anything after Try again", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "One", "One");
	await s.copy();
	await s.run("UPDATE tp_repositories SET problem='mismatch' WHERE post=?", id);
	await s.save(id, "Two", "Two");
	const { generation } = await s.state(id);
	let clicked = false;
	const slow = async (input, init) => {
		if (!clicked) {
			clicked = true;
			await s.run("UPDATE tp_repositories SET leased=1 WHERE post=?", id);
			await copyAgain(s.env);
		}
		return s.git(input, init);
	};
	assert.deepEqual(await s.copy(0, { fetch: slow }), { posts: 1, problems: 0 });
	assert.ok(clicked);
	const row = await s.state(id);
	assert.equal(row.generation, generation + 1);
	assert.equal(row.copied, 0);
	assert.deepEqual(await s.stored(id), []);
	await s.copy();
	await complete(s, id, ["One", "Two"]);
});

test("a problem after the last version ends by itself", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "One");
	for (const switched of [0, 1]) {
		// The database doesn't answer once, after everything is copied and checked.
		await s.run(
			"CREATE TRIGGER away BEFORE UPDATE OF lease ON tp_repositories WHEN NEW.lease IS NULL AND NEW.problem IS NULL AND NEW.checked=NEW.copied BEGIN SELECT RAISE(ABORT,'away'); END",
		);
		assert.deepEqual(await s.copy(HOUR), { posts: 1, problems: 1 });
		await s.run("DROP TRIGGER away");
		await s.run("UPDATE tp_repositories SET switched=?", switched);
		assert.equal((await copies(s.env)).problems[0].problem, "transient");
		assert.deepEqual(await s.copy(), { posts: 0, problems: 0 }, "not at once");
		assert.deepEqual(await s.copy(HOUR), { posts: 1, problems: 0 });
		await complete(s, id);
		assert.equal((await s.state(id)).switched, 1);
		await s.save(id, "Two " + switched);
	}
});

test("one post with a problem doesn't hold up the others", async (t) => {
	const s = await setup(t);
	const bad = await s.save(undefined, "Bad", "Bad");
	const good = await s.save(undefined, "Good", "Good");
	s.remote.inject({ kind: "server-error" });
	assert.deepEqual(await s.copy(), { posts: 2, problems: 1 });
	await complete(s, good, ["Good"]);
	await s.copy(HOUR);
	await complete(s, bad, ["Bad"]);
});

test("without the binding nothing is copied, and nothing is lost", async (t) => {
	const s = await setup(t);
	const binding = s.env.ARTIFACTS;
	delete s.env.ARTIFACTS;
	let id;
	for (let i = 1; i <= 3; i++) id = await s.save(id, "Text " + i, "Offline " + i);
	assert.deepEqual(await s.copy(), { posts: 0, problems: 0 });
	assert.deepEqual(await copies(s.env), { versions: 3, copied: 0, verified: 0, problems: [] });
	s.env.ARTIFACTS = binding;
	await s.copy();
	await complete(s, id, ["Offline 1", "Offline 2", "Offline 3"]);
	assert.deepEqual(await copies(s.env), { versions: 3, copied: 3, verified: 3, problems: [] });
});

test("the commit lists each image, and names one whose file is gone", async (t) => {
	const s = await setup(t);
	const kept = await upload(s.env, s.request(s.admin));
	const lost = await upload(s.env, s.request(s.admin));
	const hash = createHash("sha256")
		.update(Buffer.from(await (await s.env.MEDIA.get("articles/" + kept)).arrayBuffer()))
		.digest("hex");
	const id = await s.save(undefined, `![A](asset:${kept}) ![B](asset:${lost})`, "Images");
	// As if both were uploaded before checksums were stored.
	await s.run("DELETE FROM tp_asset_hashes");
	await s.env.MEDIA.delete("articles/" + lost);
	await s.copy();
	const [commit] = await complete(s, id, ["Images"]);
	assert.match(commit.text, new RegExp(`\\nTeam-Posts-Lost-Image: ${lost}\\n`));
	assert.doesNotMatch(commit.text, new RegExp(kept));
	assert.deepEqual(await s.all("SELECT asset,sha256 FROM tp_asset_hashes"), [{ asset: kept, sha256: hash }]);
	await assert.rejects(s.run("UPDATE tp_asset_hashes SET sha256=?", "0".repeat(64)), /immutable/);
});

test("a version can't be changed or deleted on its own", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "Fixed", "Fixed");
	await assert.rejects(s.run("UPDATE tp_versions SET body='x' WHERE post=?", id), /immutable/);
	await assert.rejects(s.run("DELETE FROM tp_versions WHERE post=?", id), /immutable/);
});

test("copying starts after the response: after a write, in History and in Team settings", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "After", "After");
	const waits = [];
	const ctx = { waitUntil: (work) => waits.push(work) };
	const ask = (path, status = 200, method = "GET", env = s.env) => {
		const response = new Response(null, { status });
		assert.equal(
			afterGitWrites(new Request(new URL(path, s.url), { method }), response, env, ctx, { fetch: s.git }),
			response,
		);
		return waits.length;
	};
	const { ARTIFACTS: _, ...unbound } = s.env;
	assert.equal(ask("/?view=feed"), 0);
	assert.equal(ask("/?view=history&id=" + id, 404), 0);
	assert.equal(ask("/", 409, "POST"), 0);
	assert.equal(ask("/", 200, "POST", unbound), 0);
	assert.equal(ask("/?view=history&id=" + id), 1);
	assert.equal(ask("/?view=team"), 2);
	assert.equal(ask("/", 200, "POST"), 3);
	await Promise.all(waits);
	await complete(s, id, ["After"]);
});

test("a Save of a post from before Git was needed copies all its versions after the response", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "One", "One");
	await s.commit(id, "Two", "Two");
	assert.equal((await s.state(id)).copied, 0);
	const waits = [];
	afterGitWrites(
		new Request(s.url, { method: "POST" }),
		new Response(null),
		s.env,
		{ waitUntil: (work) => waits.push(work) },
		{ fetch: s.git },
	);
	await Promise.all(waits);
	await complete(s, id, ["One", "Two"]);
});

test("the repositories of a deleted account's posts are deleted, also when a push is under way", async (t) => {
	const s = await setup(t);
	const done = await s.save(undefined, "Copied", "Copied", s.coeditor);
	await s.copy();
	const under = await s.save(undefined, "Under way", "Under way", s.coeditor);
	const names = [await s.repository(done)];
	const leave = async (input, init) => {
		if (isPush(input, init)) {
			names.push(await s.repository(under));
			const left = await post(s.mf, { action: "leave", id: s.coeditor, email: "mina@example.test", posts: "delete" }, s.mina);
			assert.equal(left.status, 303);
		}
		return s.git(input, init);
	};
	assert.deepEqual(await s.copy(0, { fetch: leave }), { posts: 1, problems: 0 });
	assert.deepEqual(await s.all("SELECT 1 FROM tp_repositories UNION ALL SELECT 1 FROM tp_commits"), []);
	const present = () => Promise.all(names.map((name) => repositoryPresence(s.env.ARTIFACTS, name)));
	const listed = async () => (await s.all("SELECT name FROM tp_trash")).length;
	assert.deepEqual(await present(), ["present", "present"]);
	await s.copy();
	assert.deepEqual(await present(), ["absent", "absent"]);
	assert.equal(await listed(), 2, "a push under way may still create one again");
	await s.run("UPDATE tp_trash SET queued=queued-3601,tried=tried-3601");
	await s.copy();
	assert.equal(await listed(), 0);
});

test("autosaves after a deletion don't ask for the same repository every time", async (t) => {
	const s = await setup(t);
	const gone = await s.commit(undefined, "Gone");
	await deletePost(s.request(s.admin), s.env, { id: s.owner }, gone);
	const asked = [];
	let failing = false;
	const { ARTIFACTS } = s.env;
	const env = {
		...s.env,
		ARTIFACTS: {
			...ARTIFACTS,
			delete(name) {
				asked.push(name);
				if (failing) throw Error("busy");
				return ARTIFACTS.delete(name);
			},
		},
	};
	const autosaves = async () => {
		asked.length = 0;
		for (let i = 0; i < 5; i++) {
			const waits = [];
			afterGitWrites(
				new Request(s.url, { method: "POST" }),
				new Response(null),
				env,
				{ waitUntil: (work) => waits.push(work) },
				{ fetch: s.git },
			);
			await Promise.all(waits);
		}
		return asked.length;
	};
	const later = (seconds) =>
		s.run("UPDATE tp_trash SET queued=queued-?1,tried=tried-sign(tried)*?1", seconds);
	const listed = async () => (await s.all("SELECT name FROM tp_trash")).length;
	const fails = async () => {
		failing = true;
		assert.equal(await autosaves(), 1);
		await later(300);
		assert.equal(await autosaves(), 0, "a failure doesn't make every autosave ask");
		failing = false;
		await later(300);
	};
	assert.equal(await listed(), 1, "it never had an older copy");
	await fails();
	assert.equal(await autosaves(), 1);
	await later(2900);
	assert.equal(await autosaves(), 0);
	await later(200);
	assert.equal(await listed(), 1, "a push that was under way may have made it again");
	await fails();
	assert.equal(await autosaves(), 1);
	assert.equal(await listed(), 0);
	assert.equal(await autosaves(), 0);
});

test("a closed team is not copied, and copying goes on once it is open again", async (t) => {
	const s = await setup(t);
	const id = await s.save(undefined, "Closing", "Closing");
	const close = async (input, init) => {
		if (isPush(input, init))
			await s.run("INSERT INTO tp_closure(singleton,actor,erases,public,apps) VALUES(1,?,unixepoch()+9999,0,0)", s.owner);
		return s.git(input, init);
	};
	await s.copy(0, { fetch: close });
	assert.equal((await s.state(id)).checked, 0);
	assert.equal((await s.copy(HOUR)).posts, 0);
	await s.run("DELETE FROM tp_closure");
	await s.copy(HOUR);
	await complete(s, id, ["Closing"]);
});

test("migration 0017 on a site with optional copies, and back", async (t) => {
	const s = await setup(t, { until: "0016" });
	await insertPost(s, "on", ["One", "Two\n", "Two\n", "三"]);
	await insertPost(s, "paused", ["A"]);
	await insertPost(s, "never", ["B", "C"]);
	const copied = "tp-" + "1".repeat(32);
	await s.run("INSERT INTO tp_git_repos(post,repository_key,generation,opted_by) VALUES('on',?,0,?)", copied, s.owner);
	await s.run("INSERT INTO tp_git_repos(post,repository_key,generation,state,opted_by) VALUES('paused',?,3,'paused',?)", "tp-" + "2".repeat(32), s.owner);
	const old = "SELECT * FROM tp_git_repos ORDER BY post";
	const versions =
		"SELECT seq,post,version,actor,title,summary,topic,body,assets,live,recorded FROM tp_versions ORDER BY seq";
	const before = [await s.all(old), await s.all(versions)];

	await migrate(s.db);
	assert.deepEqual([await s.all(old), await s.all(versions)], before);
	assert.equal(await s.repository("on"), copied + "-g1", "the old repository could have gaps");
	assert.equal(await s.repository("paused"), "tp-" + "2".repeat(32) + "-g4");
	assert.deepEqual(await s.copy(), { posts: 3, problems: 0 });
	await complete(s, "on", ['Add "T"', 'Update "T"', 'Update "T"']);
	await complete(s, "paused");
	await complete(s, "never");
	assert.equal(await repositoryPresence(s.env.ARTIFACTS, copied), "absent");

	for (const step of ["0021", "0020", "0019", "0018", "0017"]) {
		const down = readFileSync(`packages/zudo-team-posts/migrations/${step}.down.sql`, "utf8");
		await s.db.batch([
			...down.split("\n-- next\n").map((sql) => s.db.prepare(sql)),
			s.db.prepare("DELETE FROM tp_migrations WHERE id=?").bind(step),
		]);
	}
	assert.deepEqual([await s.all(old), await s.all(versions)], before);
	await assert.rejects(
		s.run(
			"INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live) VALUES('on',5,?,'T','S','P','New','[]',0)",
			s.owner,
		),
		/missing delivery intent/,
		"the older version of the app works as before",
	);
	await migrate(s.db);
	// The repositories are still there with the same commits, so nothing is sent twice.
	const pushes = s.remote.pushCount(copied + "-g1");
	await s.copy();
	await complete(s, "on");
	assert.equal(s.remote.pushCount(copied + "-g1"), pushes);
	assert.equal((await s.state("on")).generation, 1);
	await migrate(s.db, true);
	assert.equal((await s.all("SELECT 1 FROM sqlite_schema WHERE name LIKE 'tp_%' AND name!='tp_migrations'")).length, 0);
});
