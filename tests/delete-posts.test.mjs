// Authors delete their own posts, in My posts and in the editor.
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import {
	agentArticles,
	ArticleError,
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { confirmFixtureSave } from "../scripts/fixtures/confirm-save.mjs";
import { agentClients, studioPals } from "../scripts/fixtures/studio-pals.mjs";
import { worker } from "../scripts/local.mjs";

const key = () => crypto.randomUUID();
let mf, s;
after(() => mf?.dispose());
before(async () => {
	mf = await worker(false, undefined, agentClients);
	const { ids, cookies, posts, image } = await studioPals(mf);
	const db = await mf.getD1Database("DB");
	const env = await mf.getBindings();
	const url = await mf.ready;
	const headers = (who, origin = url.origin) => ({
		origin,
		...(who ? { cookie: cookies[who] } : {}),
	});
	const lifecycle = (who) =>
		memberLifecycle(env, new Request(url, { method: "POST", headers: headers(who) }));
	const articles = (who) =>
		memberArticles(env, new Request(url, { method: "POST", headers: headers(who) }));
	const library = (who) =>
		memberMedia(env, new Request(url, { method: "POST", headers: headers(who) }));
	const page = async (path, who) => {
		const response = await fetch(new URL(path, url), {
			redirect: "manual",
			headers: { accept: "text/html", ...headers(who) },
		});
		return { status: response.status, text: await response.text() };
	};
	/** The form in My posts. */
	const send = (who, id, { origin, path = "/?view=drafts" } = {}) =>
		fetch(new URL(path, url), {
			method: "POST",
			redirect: "manual",
			headers: headers(who, origin),
			body: new URLSearchParams({ action: "delete-post", id }),
		});
	/** The request of the editor. */
	const ask = (who, id, { origin } = {}) =>
		fetch(new URL("/?view=write&action=delete&id=" + id, url), {
			method: "POST",
			redirect: "manual",
			headers: { ...headers(who, origin), "content-type": "application/json" },
			body: JSON.stringify({ action: "delete" }),
		});
	const all = async (sql, ...values) =>
		(await db.prepare(sql).bind(...values).all()).results;
	const exists = async (id) =>
		(await all("SELECT 1 FROM tp_posts WHERE id=?", id)).length > 0;
	s = { ids, posts, image, db, env, all, exists, lifecycle, articles, library, page, send, ask };
});
/** How many rows of each table belong to a post. */
async function rows(id) {
	const tables = await s.all(
		"SELECT m.name FROM sqlite_schema m JOIN pragma_table_info(m.name) c WHERE m.type='table' AND c.name='post' ORDER BY m.name",
	);
	const found = {};
	for (const { name } of tables)
		found[name] = (await s.all(`SELECT count(*) n FROM ${name} WHERE post=?`, id))[0].n;
	return found;
}

test("nobody but the author can delete a post", async () => {
	const { posts } = s;
	for (const [who, id, options] of [
		["editor", posts.harbour], // a co-editor
		["member", posts.harbour],
		["admin", posts.tide],
		["admin", posts.samples],
		["revoked", posts.harbour],
		[undefined, posts.harbour],
		["admin", posts.harbour, { origin: "https://elsewhere.example.test" }],
		["admin", posts.harbour, { origin: "null" }],
	])
		for (const way of [s.send, s.ask]) {
			const { status, headers } = await way(who, id, options);
			assert.ok(
				status >= 400 || headers.get("location")?.startsWith("/account"),
				`${way.name} ${who} ${status}`,
			);
			assert.ok(await s.exists(id));
		}
	assert.deepEqual(await s.all("SELECT 1 FROM tp_trash"), []);

	// Each list offers it for the member's own posts only.
	const offered = async (who) =>
		[...(await s.page("/?view=drafts", who)).text.matchAll(/<dialog id="delete-([^"]+)"/g)]
			.map((m) => m[1])
			.sort();
	assert.deepEqual(await offered("admin"), [posts.harbour, posts.notation, posts.timetable].sort());
	assert.deepEqual(await offered("member"), [posts.tide, posts.samples, posts.agent].sort());
	assert.deepEqual(await offered("editor"), []);
	const editor = async (who) => (await s.page("/?view=write&id=" + posts.harbour, who)).text;
	assert.match(await editor("admin"), /data-command="delete"/);
	assert.doesNotMatch(await editor("editor"), /data-command="delete"/);
});

test("the author deletes a post with everything that belongs to it", async () => {
	const { posts, ids } = s;
	const id = posts.harbour;
	// A co-editor has unsaved text, and the text of old versions is only in Git.
	const co = s.lifecycle("editor");
	const { revision } = await co.draft(id);
	await co.sync(id, {
		revision,
		fields: { title: "Unsaved", summary: "", topic: "", body: "Still typing" },
		key: key(),
	});
	await s.db
		.prepare("UPDATE tp_versions SET body='',in_git=1 WHERE seq IN (SELECT seq FROM tp_old_texts)")
		.run();
	assert.ok((await s.all("SELECT 1 FROM tp_versions WHERE post=? AND in_git=1", id)).length);
	const before = await rows(id);
	for (const table of ["tp_versions", "tp_comments", "tp_stars", "tp_editors", "tp_inbox", "tp_drafts", "tp_repositories", "tp_commits"])
		assert.ok(before[table] > 0, table);
	const others = "SELECT * FROM tp_versions WHERE post!=? ORDER BY seq";
	const kept = await s.all(others, id);

	const place = "/?view=drafts&filter=published";
	for (let click = 0; click < 2; click++) {
		const response = await s.send("admin", id, { path: place });
		assert.equal(response.status, 303);
		assert.equal(response.headers.get("location"), place);
	}
	assert.equal(await s.exists(id), false);
	for (const [table, n] of Object.entries(await rows(id)))
		assert.equal(n, 0, table);
	assert.deepEqual(await s.all("PRAGMA foreign_key_check"), []);
	assert.deepEqual(await s.all("SELECT * FROM tp_erasing"), []);
	assert.deepEqual(await s.all(others, id), kept);
	assert.ok((await s.all("SELECT 1 FROM tp_trash WHERE kind='repository'")).length);
	assert.deepEqual(
		await s.all("SELECT actor,subject FROM tp_audit WHERE event='post'"),
		[{ actor: ids.admin, subject: ids.admin }],
	);
	// The image stays in the list of its owner.
	assert.ok((await s.library("admin").list()).assets.some((a) => a.id === s.image));
	assert.equal((await s.page("/?view=media&id=" + s.image, "admin")).status, 200);
	for (const [path, who] of [
		["/?view=post&id=" + id, "admin"],
		["/?view=write&id=" + id, "editor"],
		["/?view=history&id=" + id, "admin"],
		["/public/articles/" + id],
	])
		assert.equal((await s.page(path, who)).status, 404, path);
	await assert.rejects(
		co.sync(id, { revision: revision + 1, fields: { title: "", summary: "", topic: "", body: "More" }, key: key() }),
		(error) => error instanceof ArticleError && error.code === "unavailable",
	);
});

test("the editor deletes saved and unsaved posts, and an app hears that its article is gone", async () => {
	const { posts, ids } = s;
	const fresh = await s.lifecycle("member").sync(undefined, {
		revision: 0,
		fields: { title: "Never saved", summary: "", topic: "", body: "" },
		key: key(),
	});
	const list = (await s.page("/?view=drafts", "member")).text;
	assert.match(list, /It was never saved, so nothing is left of it\./);
	for (const id of [posts.samples, posts.agent, fresh.id]) {
		const response = await s.ask("member", id);
		assert.equal(response.status, 200);
		assert.deepEqual(await response.json(), { id });
		assert.equal(await s.exists(id), false);
	}
	const app = agentArticles(s.env, async () => ({
		member: ids.member,
		client: agentClients[0].id,
		scopes: agentClients[0].scopes,
		expiresAt: Date.now() + 60_000,
	}));
	await assert.rejects(
		app.save(
			{ title: "Again", summary: "", topic: "", body: "Text" },
			{ id: posts.agent, expected: 1, publish: false, key: key() },
		),
		(error) => error instanceof ArticleError && error.code === "unavailable",
	);
});

test("deleting the only post of an older page shows the newest ones", async () => {
	// Together with the published one that is left these are 21.
	for (let i = 0; i < 20; i++)
		await s.lifecycle("member").sync(undefined, {
			revision: 0,
			fields: { title: "Note " + i, summary: "", topic: "", body: "" },
			key: key(),
		});
	const [, older] = (await s.page("/?view=drafts", "member")).text.match(/<a href="([^"]+)">Older posts/);
	const path = older.replaceAll("&amp;", "&");
	const { text } = await s.page(path, "member");
	const [, last] = text.match(/<dialog id="delete-([^"]+)"/);
	assert.equal(text.split("<dialog id=\"delete-").length, 2);
	assert.equal((await s.send("member", last, { path })).headers.get("location"), path);
	const after = (await s.page(path, "member")).text;
	assert.equal(after.split("<dialog id=\"delete-").length, 21);
	assert.doesNotMatch(after, /No drafts yet/);
});

test("visitors read on after the last post on their page was deleted", async () => {
	const saved = [];
	const articles = s.articles("member");
	for (let i = 0; i < 12; i++)
		saved.push(
			await confirmFixtureSave(
				{ expected: 0, publish: true, key: key() },
				(request) => articles.save(
					{ title: "Harvest " + i, summary: "", topic: "", body: "Text" },
					request,
				),
			),
		);
	const { text } = await s.page("/public?q=Harvest");
	const [, older] = text.match(/data-more="" href="([^"]+)"/);
	const last = saved[2].id;
	assert.ok(text.includes("/public/articles/" + last));
	assert.equal((await s.send("member", last)).status, 303);
	const next = (await s.page(older.replaceAll("&amp;", "&"))).text;
	for (const { id } of saved.slice(0, 2)) assert.ok(next.includes("/public/articles/" + id));
	// A link from before the update names the post.
	const old = (await s.page("/public?q=Harvest&cursor=" + saved[1].id)).text;
	assert.ok(old.includes("/public/articles/" + saved[0].id));
	assert.ok(!old.includes("/public/articles/" + saved[1].id));
});
