import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { leave } from "../packages/zudo-team-posts/dist/leaving.js";
import {
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { agentClients, studioPals } from "../scripts/fixtures/studio-pals.mjs";
import { post, worker } from "../scripts/local.mjs";

const picture = readFileSync(
	new URL("../scripts/studio/zudo-team-posts-slack.png", import.meta.url),
);
const key = () => crypto.randomUUID();

/** The fixture after "member" deleted the account and kept the posts. */
async function setup(t) {
	const mf = await worker(false, undefined, agentClients);
	t.after(() => mf.dispose());
	const { ids, cookies, posts } = await studioPals(mf);
	const db = await mf.getD1Database("DB");
	const env = await mf.getBindings();
	const url = await mf.ready;
	const as = (who) =>
		new Request(new URL("/", url), {
			method: "POST",
			headers: { cookie: cookies[who], origin: url.origin },
		});
	const change = async (who, id, fields) => {
		const lifecycle = memberLifecycle(env, as(who));
		const { revision } = id ? await lifecycle.draft(id) : { revision: 0 };
		return (await lifecycle.sync(id, { revision, fields, key: key() })).id;
	};
	const publish = async (who, id) => {
		const lifecycle = memberLifecycle(env, as(who));
		const { head, revision } = await lifecycle.draft(id);
		const { version } = await lifecycle.checkpoint(id, { head, revision, key: key() });
		await lifecycle.publish(id, { head: version, key: key() });
	};
	const fields = { title: "Sea", summary: "", topic: "Sea", body: "" };
	const image = await memberMedia(env, as("member")).upload(
		new File([picture], "p.png", { type: "image/png" }),
		"Sea",
	);
	posts.sea = await change("member", undefined, { ...fields, body: `![Sea](asset:${image})` });
	await publish("member", posts.sea);
	posts.shared = await change("member", undefined, { ...fields, title: "Shared draft" });
	const mine = memberArticles(env, as("member"));
	await mine.share(posts.shared, ids.editor, true, (await mine.editors(posts.shared)).sharing);
	assert.equal(await leave(env, ids.member, "mina@example.test", "keep"), null);

	const get = (path, who) =>
		fetch(new URL(path, url), {
			redirect: "manual",
			headers: { accept: "text/html", ...(who ? { cookie: cookies[who] } : {}) },
		});
	const send = (who, action, id, { origin = url.origin, path = "/?view=post&id=" + id } = {}) =>
		fetch(new URL(path, url), {
			method: "POST",
			redirect: "manual",
			headers: { origin, ...(who ? { cookie: cookies[who] } : {}) },
			body: new URLSearchParams({ action, id }),
		});
	const count = (table, id, column = "post") =>
		db.prepare(`SELECT count(*) n FROM ${table} WHERE ${column}=?`).bind(id).first("n");
	const stored = async (id) => !!(await env.MEDIA.head("articles/" + id));
	return { mf, ids, cookies, posts, db, env, as, change, publish, fields, image, get, send, count, stored };
}

test("an administrator edits and unpublishes a post of a former member", async (t) => {
	const s = await setup(t);
	const { posts, ids } = s;
	const path = "/?view=post&id=" + posts.sea;
	const page = await (await s.get(path, "admin")).text();
	assert.match(page, /value="take-over"/);
	assert.match(page, /value="delete-post"/);
	const button = `commandfor="delete-${posts.sea}" command="show-modal"`;
	assert.ok(page.includes(button));
	for (const who of ["editor", undefined])
		assert.doesNotMatch(await (await s.get(path, who)).text(), /take-over|delete-post/);
	assert.doesNotMatch(
		await (await s.get("/?view=post&id=" + posts.notation, "admin")).text(),
		/take-over|delete-post/,
	);

	assert.equal((await s.get("/?view=write&id=" + posts.sea, "admin")).status, 404);
	for (let click = 0; click < 2; click++) {
		const response = await s.send("admin", "take-over", posts.sea);
		assert.equal(response.status, 303);
		assert.equal(response.headers.get("location"), "/?view=write&id=" + posts.sea);
	}
	assert.equal(
		await s.db.prepare("SELECT count(*) n FROM tp_audit WHERE event='takeover' AND actor=? AND subject=?").bind(ids.admin, ids.member).first("n"),
		1,
	);
	assert.equal((await s.get("/?view=write&id=" + posts.sea, "admin")).status, 200);
	await s.change("admin", posts.sea, { ...s.fields, title: "Corrected", body: `![Sea](asset:${s.image})` });
	await s.publish("admin", posts.sea);
	const changed = await (await s.get(path, "editor")).text();
	assert.match(changed, /Corrected/);
	assert.match(changed, /Former member/);

	await memberLifecycle(s.env, s.as("admin")).withdraw(posts.sea, { published: 2 });
	assert.equal((await s.get(path, "editor")).status, 404);
	const list = await (await s.get("/?view=drafts", "admin")).text();
	assert.deepEqual(
		[...list.matchAll(/<dialog id="delete-([^"]+)"/g)].map((m) => m[1]).sort(),
		[posts.sea, posts.harbour, posts.notation, posts.timetable].sort(),
		"this post and the administrator's own can be deleted",
	);
	const removed = await s.send("admin", "delete-post", posts.sea, { path: "/?view=drafts" });
	assert.equal(removed.headers.get("location"), "/?view=drafts");
	assert.equal(await s.count("tp_posts", posts.sea, "id"), 0);
});

test("only an administrator changes these posts, and nobody else's", async (t) => {
	const s = await setup(t);
	const { posts } = s;
	const other = await s.change("editor", undefined, { ...s.fields, title: "By somebody who is here" });
	await s.publish("editor", other);
	const before = await s.count("tp_editors", s.ids.admin, "member");
	for (const action of ["take-over", "delete-post"]) {
		for (const [who, id, options] of [
			["editor", posts.sea],
			["member", posts.sea],
			[undefined, posts.sea],
			["admin", posts.sea, { origin: "https://elsewhere.example.test" }],
			["admin", posts.shared],
			["editor", posts.notation],
		]) {
			const { status, headers } = await s.send(who, action, id, options);
			assert.ok(
				status >= 400 || headers.get("location") === "/account",
				`${action} ${who} ${status}`,
			);
		}
	}
	assert.equal((await s.send("admin", "delete-post", other)).status, 404);
	for (const id of [posts.sea, posts.shared, posts.harbour, posts.notation, other])
		assert.equal(await s.count("tp_posts", id, "id"), 1);
	assert.equal(await s.count("tp_editors", s.ids.admin, "member"), before);
	assert.equal(await s.count("tp_editors", posts.sea), 0);
});

test("deleting a post of a former member leaves nothing of it", async (t) => {
	const s = await setup(t);
	const { posts, db } = s;
	await memberLifecycle(s.env, s.as("editor")).comment(posts.sea, { body: "Hello", key: key() });
	await s.send("editor", "star", posts.sea);
	assert.equal(await s.count("tp_stars", posts.sea), 1);
	// A picture of the administrator in the same post stays in their library.
	const own = await memberMedia(s.env, s.as("admin")).upload(
		new File([picture], "p.png", { type: "image/png" }),
		"Mine",
	);
	await s.send("admin", "take-over", posts.sea);
	await s.change("admin", posts.sea, { ...s.fields, body: `![Sea](asset:${s.image}) ![Mine](asset:${own})` });
	await s.publish("admin", posts.sea);
	const others = await db.prepare("SELECT count(*) n FROM tp_versions WHERE post!=?").bind(posts.sea).first("n");

	for (let click = 0; click < 2; click++) {
		const response = await s.send("admin", "delete-post", posts.sea);
		assert.equal(response.status, 303);
		assert.equal(response.headers.get("location"), "/?view=feed");
	}
	const tables = (
		await db
			.prepare("SELECT m.name table_name,c.name column_name FROM sqlite_schema m JOIN pragma_table_info(m.name) c WHERE m.type='table' AND c.name='post'")
			.all()
	).results;
	assert.ok(tables.length > 10);
	for (const { table_name } of tables)
		assert.equal(await s.count(table_name, posts.sea), 0, table_name);
	assert.equal(await s.count("tp_posts", posts.sea, "id"), 0);
	assert.equal(await s.count("tp_erasing", 1, "whole"), 0);
	assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
	assert.equal(await db.prepare("SELECT count(*) n FROM tp_versions").first("n"), others);
	assert.equal(await s.stored(s.image), false);
	assert.equal(await s.stored(own), true);
	assert.equal((await s.get("/public/articles/" + posts.sea)).status, 404);
});

test("a draft that only the leaving member can open goes with the account", async (t) => {
	const s = await setup(t);
	// Unpublished changes to a published post must not outlive their writer either.
	await s.db.prepare("INSERT INTO tp_editors VALUES(?,?)").bind(s.posts.sea, s.ids.editor).run();
	await s.change("editor", s.posts.sea, { ...s.fields, body: "Private notes" });
	const page = await (await s.get("/account", "editor")).text();
	assert.match(page, /1 draft, /);
	const left = await post(
		s.mf,
		{ action: "leave", id: s.ids.editor, email: "sora@example.test", posts: "keep" },
		s.cookies.editor,
	);
	assert.equal(left.status, 303);
	assert.equal(await s.count("tp_posts", s.posts.shared, "id"), 0);
	assert.equal(await s.count("tp_posts", s.posts.sea, "id"), 1);
	for (const table of ["tp_drafts", "tp_saves", "tp_editors"])
		assert.equal(await s.count(table, s.posts.sea), 0, table);
	assert.match(await (await s.get("/?view=post&id=" + s.posts.sea, "admin")).text(), /take-over/);
});
