import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
	agentArticles,
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { leave } from "../packages/zudo-team-posts/dist/leaving.js";
import { agentClients, studioPals } from "../scripts/fixtures/studio-pals.mjs";
import { post, worker } from "../scripts/local.mjs";

const name = "Quillon Marsh",
	email = "mina@example.test",
	// Too long to turn up in a random id, which would fail the test by chance.
	googleAccount = "104512930587164920375";
const picture = readFileSync(
	new URL("../scripts/studio/zudo-team-posts-slack.png", import.meta.url),
);
const key = () => crypto.randomUUID();

/**
 * Every table, and what a deletion leaves of the member's rows in it:
 * "gone" is nothing with their id, "id" is only the id, which belongs to no
 * name any more, and "none" is a table that never says anything about a member.
 * A new table fails the test until it is listed here and leave() handles it.
 */
const tables = {
	account: "gone",
	preview_sessions: "none",
	session: "gone",
	tp_asset_hashes: "none",
	tp_assets: "id",
	tp_audit: "id",
	tp_bookmarks: "none",
	tp_checkpoints: "none",
	tp_closure: "none",
	tp_codes: "gone",
	tp_collections: "gone",
	tp_comments: "id",
	tp_commits: "none",
	tp_companions: "id",
	tp_connections: "gone",
	tp_draft_requests: "gone",
	tp_drafts: "gone",
	tp_editor_changes: "id",
	tp_editors: "gone",
	tp_erasing: "none",
	tp_git_repos: "id",
	tp_git_settings: "none",
	tp_git_tokens: "gone",
	tp_inbox: "id",
	tp_installation: "id",
	tp_invitations: "gone",
	tp_members: "id",
	tp_migrations: "none",
	tp_notification_policy: "none",
	tp_outbox: "none",
	tp_pending: "id",
	tp_posts: "id",
	tp_public_log: "id",
	tp_public_site: "none",
	tp_ai_identity: "none",
	tp_publications: "id",
	tp_references: "none",
	tp_repositories: "none",
	tp_requests: "gone",
	tp_saves: "id",
	tp_sharing: "id",
	tp_sign_in: "none",
	tp_sign_in_attempts: "none",
	tp_stars: "gone",
	tp_text_return: "none",
	tp_trash: "none",
	tp_versions: "id",
	user: "id",
	verification: "gone",
};

/** The fixture, with a second administrator who has something in every table. */
async function setup(t) {
	const mf = await worker(false, undefined, agentClients);
	t.after(() => mf.dispose());
	const pals = await studioPals(mf);
	const { ids, cookies, posts } = pals;
	const db = await mf.getD1Database("DB");
	const env = await mf.getBindings();
	const url = await mf.ready;
	const me = ids.member;
	const request = (who, path = "/") =>
		new Request(new URL(path, url), {
			method: "POST",
			headers: { cookie: cookies[who], origin: url.origin },
		});
	const ok = async (response) => assert.equal((await response).status, 303);
	const run = (sql, ...values) =>
		db
			.prepare(sql)
			.bind(...values)
			.run();
	const account = (values) => post(mf, values, cookies.member);

	await ok(post(mf, { action: "admin", id: me }, cookies.admin));
	await ok(account({ action: "profile", name, intro: "I am " + name, avatar: "plum" }));
	await ok(account({ action: "theme", theme: "graphite", mode: "dark" }));
	await ok(account({ action: "invite", email: "guest@example.test" }));
	const invitation = mf.messages.at(-1).code;
	assert.match(mf.messages.at(-1).text, new RegExp(name));
	await run("UPDATE tp_codes SET expires=expires-120 WHERE email=?", email);
	await post(mf, { action: "request", email });
	const code = mf.messages.at(-1).code;
	await run(
		"INSERT INTO account(id,userId,accountId,providerId,password,createdAt,updatedAt) VALUES('a1',?1,?1,'credential','salt:key',1,1),('a2',?1,?2,'google',NULL,1,1)",
		me,
		googleAccount,
	);
	await run(
		"INSERT INTO verification VALUES('v1',?,?,1,1,1),('v2','state',?,1,1,1)",
		"reset:" + email,
		"x",
		JSON.stringify({ link: { userId: me } }),
	);
	await run("UPDATE user SET image='https://pictures.example.test/quillon' WHERE id=?", me);

	const media = memberMedia(env, request("member"));
	const upload = (label, companion) =>
		media.upload(
			new File([picture], "p.png", { type: "image/png" }),
			label,
			companion ? "" : name,
			companion,
		);
	const pictures = {
		used: await upload(name + " at sea"),
		unused: await upload("Unused"),
		lent: await upload("Lent"),
		draft: await upload("Only in a draft"),
		autosaved: await upload("Not saved yet"),
	};
	const lifecycle = memberLifecycle(env, request("member"));
	const write = async (id, title, body) => {
		const { revision } = id ? await lifecycle.draft(id) : { revision: 0 };
		return (
			await lifecycle.sync(id, {
				revision,
				fields: { title, summary: "", topic: "Sea", body },
				key: key(),
			})
		).id;
	};
	const save = async (id) => {
		const { head, revision } = await lifecycle.draft(id);
		await lifecycle.checkpoint(id, { head, revision, name: "Saved", notes: "", key: key() });
	};
	const publish = async (id) => {
		const { head } = await lifecycle.draft(id);
		await lifecycle.publish(id, { head, key: key() });
	};
	// Published, then changed without publishing: one version and one draft more.
	posts.solo = await write(undefined, "Alone at sea", `![Sea](asset:${pictures.used})`);
	await save(posts.solo);
	await publish(posts.solo);
	await write(posts.solo, "Alone at sea", "Not published yet");
	await save(posts.solo);
	await write(posts.solo, "Alone at sea", "Not even saved");
	await write(posts.samples, "Paper samples", `![Draft](asset:${pictures.draft})`);
	await save(posts.samples);
	// A draft with a co-editor.
	posts.shared = await write(undefined, "Together", "First lines");
	await save(posts.shared);
	const mine = memberArticles(env, request("member"));
	const { sharing } = await mine.editors(posts.shared);
	await mine.share(posts.shared, ids.editor, true, sharing);
	// As it was noted before migration 0017.
	await run("UPDATE tp_repositories SET switched=0 WHERE post=?", posts.shared);
	await run("INSERT INTO tp_sharing VALUES(?,1,?,?,1)", posts.shared, me, ids.editor);
	// Somebody else's post that uses one of my pictures.
	const kits = memberArticles(env, request("admin"));
	const harbour = await kits.editors(posts.harbour);
	await kits.share(posts.harbour, me, true, harbour.sharing);
	await write(posts.harbour, "A fold through the harbour", `![Lent](asset:${pictures.lent})`);
	await save(posts.harbour);
	await write(posts.harbour, "A fold through the harbour", `![New](asset:${pictures.autosaved})`);
	// A Save of that post that hasn't ended. Somebody else works on it.
	await run(
		`INSERT INTO tp_pending(post,operation,kind,member,client,request_key,digest,version,live,recorded,title,summary,topic,body,
 assets,name,notes,leased) SELECT id,'o1','save',?,'','k1','',head+1,0,1,'T','','','B','[]','','',9e15 FROM tp_posts WHERE id=?`,
		me,
		posts.harbour,
	);
	// As it was noted before release 0.19.
	await run(
		"INSERT INTO tp_saves(post,revision,actor,title,summary,topic,body,started,recorded) VALUES(?,1,?,'T','','','B',1,1)",
		posts.harbour,
		me,
	);
	// Somebody else has it in a draft, but can't save it.
	await memberLifecycle(env, request("admin")).sync(undefined, {
		revision: 0,
		fields: { title: "Notes", summary: "", topic: "", body: `![](asset:${pictures.unused})` },
		key: key(),
	});
	const companion = (await media.list()).companions[0].id;
	pictures.agent = await upload("Pico", companion);
	await run("INSERT INTO tp_companions VALUES('idle',?,'Idle helper',NULL,1)", me);
	await mine.save(
		{ title: "Again", body: "Again" },
		{ expected: 0, publish: false, key: key() },
	);

	for (const [i, id] of [posts.solo, posts.shared].entries()) {
		const repository = "tp-" + String(i).repeat(32);
		await run(
			"INSERT INTO tp_git_repos(post,repository_key,generation,opted_by) VALUES(?,?,?,?)",
			id,
			repository,
			1,
			me,
		);
		// The app copies posts on its own; `retry` keeps it away from these two.
		await run(
			`INSERT INTO tp_repositories(post,repository_key,generation,copied,head,checked,retry) VALUES(?,?,2,1,'${"a".repeat(40)}',1,9e15)
 ON CONFLICT(post) DO UPDATE SET repository_key=excluded.repository_key,generation=2,copied=1,head=excluded.head,checked=1,retry=9e15,switched=0`,
			id,
			repository,
		);
		await run("DELETE FROM tp_commits WHERE post=?", id);
		await run(
			`INSERT INTO tp_commits VALUES(?,1,'${"a".repeat(40)}','${"0".repeat(64)}','Add','[]',1)`,
			id,
		);
		await run("INSERT INTO tp_git_tokens VALUES(?,?,1)", me, repository);
	}
	await run(
		`INSERT INTO tp_connections(id,member,client,redirect,resource,scopes,challenge,token_digest,expires)
 VALUES('c1',?,'notes','','','[]','','t1',9999999999)`,
		me,
	);
	await run(
		"INSERT INTO tp_public_log(generation,actor,action,revision) SELECT 50,?,'enable',max(seq) FROM tp_versions WHERE post=?",
		me,
		posts.tide,
	);
	await run("UPDATE tp_installation SET founder=?", me);
	await run("INSERT INTO tp_inbox(member,kind,post,actor,subject) VALUES(?,'comment',?,?,'x')", me, posts.tide, ids.admin);
	await memberLifecycle(env, request("admin")).comment(posts.tide, {
		body: "Kit on tide",
		key: key(),
	});

	const names = (
		await db
			.prepare(
				"SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
			)
			.all()
	).results.map((row) => row.name);
	/** For each table the rows with one of the values in any column. */
	const rowsWith = async (...values) => {
		const found = {};
		for (const table of names) {
			const { results } = await db.prepare(`SELECT * FROM "${table}"`).all();
			const rows = results.filter((row) => {
				const text = JSON.stringify(row).toLowerCase();
				return values.some((value) => text.includes(value.toLowerCase()));
			});
			if (rows.length) found[table] = rows;
		}
		return found;
	};
	/** The stored pictures. No small copy outlives its picture. */
	const stored = async () => {
		const keys = (await env.MEDIA.list()).objects
			.map((object) => object.key.replace("articles/", ""))
			.sort();
		const files = keys.filter((key) => !key.endsWith(".small"));
		const alone = keys.filter(
			(key) => !files.includes(key.replace(".small", "")),
		);
		assert.ok(files.length < keys.length);
		assert.deepEqual(alone, []);
		return files;
	};
	const get = (path, who) =>
		fetch(new URL(path, url), {
			redirect: "manual",
			headers: {
				accept: "text/html",
				...(who ? { cookie: cookies[who] } : {}),
			},
		});
	const read = async (path, who) => {
		const response = await get(path, who);
		assert.equal(response.status, 200, path);
		return response.text();
	};
	const goodbye = (values = {}) =>
		account({ action: "leave", id: me, email, posts: "keep", ...values });
	return {
		...pals, mf, db, env, url, me, names, pictures, invitation, code,
		request, rowsWith, stored, get, read, goodbye, run,
	};
}

for (const choice of ["keep", "delete"])
	test(`deleting an account leaves no name or address, posts: ${choice}`, async (t) => {
		const s = await setup(t);
		const { db, posts, pictures, ids, me } = s;
		assert.deepEqual(s.names, Object.keys(tables).sort());
		const before = await s.rowsWith(me, name, email);
		assert.deepEqual(
			Object.entries(tables)
				.filter(([table, rule]) => rule !== "none" && !before[table])
				.map(([table]) => table),
			[],
			"the member has something in every table that can hold it",
		);

		const page = await s.read("/account", "member");
		assert.match(page, /Your 3 published posts and 1 shared draft</);
		assert.match(page, /1 is shared with co-editors, who lose it too/);
		assert.match(page, /sign-in, 2 drafts, stars, collections and connected apps\./);

		const response = await s.goodbye({ posts: choice });
		assert.equal(response.status, 303);
		assert.equal(response.headers.get("location"), "/account");
		const farewell = response.headers.getSetCookie().join("\n");
		assert.match(farewell, /session_token=;/);
		assert.match(farewell, new RegExp("tp-left=" + choice));

		assert.deepEqual(
			await s.rowsWith(name, "quillon", email, googleAccount, "salt:key"),
			{},
		);
		const after = await s.rowsWith(me);
		assert.deepEqual(
			Object.keys(after).filter((table) => tables[table] !== "id"),
			[],
		);
		assert.deepEqual(
			(await db.prepare("PRAGMA foreign_key_check").all()).results,
			[],
		);
		assert.equal(await db.prepare("SELECT count(*) n FROM tp_erasing").first("n"), 0);

		const left = (
			await db.prepare("SELECT id FROM tp_posts WHERE owner=? ORDER BY id").bind(me).all()
		).results.map(({ id }) => id);
		const kept = choice === "keep";
		assert.deepEqual(
			left,
			kept ? [posts.solo, posts.tide, posts.agent, posts.shared].sort() : [],
		);
		assert.equal(
			await db.prepare("SELECT count(*) n FROM tp_posts WHERE owner!=?").bind(me).first("n"),
			4,
			"posts of other people stay",
		);
		const files = await s.stored();
		assert.deepEqual(
			files,
			[s.image, pictures.lent, ...(kept ? [pictures.used, pictures.agent] : [])].sort(),
		);
		assert.deepEqual(
			(await db.prepare("SELECT id FROM tp_assets ORDER BY id").all()).results.map(({ id }) => id),
			files,
		);
		const repositories = (
			await db
				.prepare(
					"SELECT name FROM tp_trash WHERE substr(name,1,35) IN ('" +
						["0", "1"].map((x) => "tp-" + x.repeat(32)).join("','") +
						"') ORDER BY name",
				)
				.all()
		).results.map((row) => row.name);
		const zeros = "tp-" + "0".repeat(32),
			ones = "tp-" + "1".repeat(32);
		assert.deepEqual(repositories, [
			zeros + "/0",
			zeros + "/1",
			zeros + "/2",
			...(kept ? [] : [ones + "/0", ones + "/1", ones + "/2"]),
		]);
		assert.equal(
			await db
				.prepare(
					"SELECT count(*) n FROM tp_repositories JOIN tp_trash ON name=repository_key||'/'||generation",
				)
				.first("n"),
			0,
			"no repository in use is deleted",
		);
		const copies =
			"SELECT repository_key,generation,copied,tp_repositories.head FROM tp_repositories JOIN tp_posts ON id=post WHERE owner=? AND post IN (?,?) ORDER BY repository_key";
		assert.deepEqual(
			(await db.prepare(copies).bind(me, posts.solo, posts.shared).all()).results,
			kept
				? [
						{ repository_key: zeros, generation: 3, copied: 0, head: null },
						{ repository_key: ones, generation: 2, copied: 1, head: "a".repeat(40) },
					]
				: [],
			"what stays of a shortened post goes to a new repository",
		);
		assert.equal(
			await db.prepare("SELECT count(*) n FROM tp_commits WHERE message='Add'").first("n"),
			kept ? 1 : 0,
		);

		// Nobody can use what the member had or sent.
		assert.equal((await s.get("/", "member")).status, 200);
		assert.doesNotMatch(await s.read("/", "member"), /New post/);
		for (const code of [s.code, s.invitation])
			assert.equal((await post(s.mf, { action: "verify", code })).status, 400);

		const link = new RegExp(`view=profile&(amp;)?id=${me}|image=${me}`);
		const pages = [
			["/", "admin"],
			["/", undefined],
			["/?view=post&id=" + posts.harbour, "admin"],
			["/public/articles/" + posts.harbour, undefined],
			["/?view=history&id=" + posts.harbour, "admin"],
			["/?view=notifications", "admin"],
			["/account", "admin"],
			["/account?section=revoked", "admin"],
			["/account?section=invitations", "admin"],
			...(kept
				? [
						["/?view=post&id=" + posts.solo, "admin"],
						["/public/articles/" + posts.solo, undefined],
						["/?view=post&id=" + posts.agent, "admin"],
						["/?view=history&id=" + posts.shared, "editor"],
						["/?q=Former&panel", "admin"],
					]
				: []),
		];
		for (const [path, who] of pages) {
			const text = await s.read(path, who);
			assert.doesNotMatch(text, /quillon|mina@/i, path);
			assert.doesNotMatch(text, link, path);
		}
		assert.match(
			await s.read("/?view=post&id=" + posts.harbour, "admin"),
			/<bdi>Former member<\/bdi>/,
			"the comment stays",
		);
		assert.doesNotMatch(
			await s.read("/account?section=revoked", "admin"),
			/Former member/,
		);
		const grant = async () => ({
			member: ids.admin,
			client: "notes",
			scopes: ["read"],
			expiresAt: Date.now() + 60_000,
		});
		const { items } = await agentArticles(s.env, grant).feed();
		assert.equal(
			items.filter((item) => item.name === "Former member").length,
			kept ? 3 : 0,
		);
		if (kept) {
			const agent = await s.read("/?view=post&id=" + posts.agent, "admin");
			assert.match(agent, /<bdi>Pico<\/bdi>/);
			assert.doesNotMatch(agent, /Former member|>via</);
			assert.doesNotMatch(await s.read("/", "admin"), /Not published yet/);
			const versions = await db
				.prepare("SELECT count(*) n,max(version) last FROM tp_versions WHERE post=?")
				.bind(posts.solo)
				.first();
			assert.deepEqual(versions, { n: 1, last: 1 });
			// The co-editor goes on with the shared draft.
			const sora = memberLifecycle(s.env, s.request("editor"));
			const state = await sora.draft(posts.shared);
			await sora.sync(posts.shared, {
				revision: state.revision,
				fields: { title: "Together", summary: "", topic: "", body: "More lines" },
				key: key(),
			});
		}

		// The same address starts as somebody new.
		await assert.rejects(
			s.run("UPDATE tp_members SET role='member' WHERE id=?", me),
			/deleted member/,
		);
		assert.equal(
			(await post(s.mf, { action: "restore", id: me }, s.cookies.admin)).status,
			409,
		);
		assert.equal(
			(await post(s.mf, { action: "invite", email }, s.cookies.admin)).status,
			303,
		);
		assert.equal(
			(await post(s.mf, { action: "verify", code: s.mf.messages.at(-1).code })).status,
			303,
		);
		const again = await db.prepare("SELECT id FROM user WHERE email=?").bind(email).first("id");
		assert.notEqual(again, me);
		assert.equal(
			await db.prepare("SELECT count(*) n FROM tp_posts WHERE owner=?").bind(again).first("n"),
			0,
		);
	});

test("an account is only deleted by its owner, on purpose", async (t) => {
	const s = await setup(t);
	const members = () =>
		s.db.prepare("SELECT id,role,deleted FROM tp_members ORDER BY id").all().then(({ results }) => results);
	const before = await members();
	const refused = async (response, status, message) => {
		assert.equal(response.status, status);
		if (message) assert.match(await response.text(), message);
		assert.deepEqual(await members(), before);
	};
	await refused(await s.goodbye({ email: "kit@example.test" }), 400, /was not deleted/);
	await refused(await s.goodbye({ email: "" }), 400);
	await refused(await s.goodbye({ posts: "" }), 400);
	await refused(await s.goodbye({ id: s.ids.editor }), 400);
	await refused(
		await post(s.mf, { action: "leave", id: s.me, email, posts: "keep" }),
		401,
	);
	const foreign = await fetch(new URL("/account", s.url), {
		method: "POST",
		headers: { Origin: "https://elsewhere.example.test", Cookie: s.cookies.member },
		body: new URLSearchParams({ action: "leave", id: s.me, email, posts: "keep" }),
		redirect: "manual",
	});
	await refused(foreign, 403);
	// Versions stay as immutable as before.
	await assert.rejects(s.run("DELETE FROM tp_versions"), /immutable/);
	for (const taken of [
		"former MEMBER",
		"Former\u00a0 mem\u200bber",
		"Former member\ufe0f",
	])
		assert.equal(
			(await post(s.mf, { action: "profile", name: taken }, s.cookies.editor)).status,
			400,
		);

	// Revoked after the request was checked.
	await post(s.mf, { action: "revoked", id: s.me }, s.cookies.admin);
	const revoked = await members();
	assert.equal(await leave(s.env, s.me, email, "delete"), "changed");
	assert.deepEqual(await members(), revoked);
	assert.equal((await s.goodbye()).status, 401);
	assert.deepEqual(await members(), revoked);

	// The only administrator stays.
	const only = await post(
		s.mf,
		{ action: "leave", id: s.ids.admin, email: "admin@example.test", posts: "keep" },
		s.cookies.admin,
	);
	assert.equal(only.status, 403);
	const text = await only.text();
	assert.match(text, /because you are the only administrator/);
	assert.doesNotMatch(text, /id="leave-dialog"/);
	assert.deepEqual(await members(), revoked);
});

test("a second click and an interrupted deletion both end well", async (t) => {
	const s = await setup(t);
	const MEDIA = {
		delete: async () => {
			throw Error("unavailable");
		},
	};
	const log = t.mock.method(console, "error", () => {});
	assert.equal(await leave({ ...s.env, MEDIA }, s.me, email, "delete"), null);
	assert.ok(log.mock.callCount());
	assert.ok((await s.stored()).includes(s.pictures.unused));
	// Pictures are out of reach at once, and gone when somebody opens the account page.
	await s.read("/account", "editor");
	assert.deepEqual(await s.stored(), [s.image, s.pictures.lent].sort());

	const again = async (posts) => {
		const answer = await s.goodbye({ posts });
		assert.equal(answer.status, 303);
		return answer.headers
			.getSetCookie()
			.find((value) => value.startsWith("tp-left="))
			.split(";")[0];
	};
	// The form says "keep" also for somebody without posts.
	assert.equal(await again("keep"), "tp-left=none");
	const cookie = await again("delete");
	const page = async () => {
		const response = await fetch(new URL("/account", s.url), { headers: { cookie } });
		return response.text();
	};
	assert.match(await page(), /<title>Your account is deleted · [\s\S]*Your posts are deleted too[\s\S]*href="\/public"/);
	await s.run("UPDATE tp_public_site SET enabled=0");
	assert.doesNotMatch(await page(), /href="\/public"/);
});
