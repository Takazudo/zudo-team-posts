import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { memberLifecycle } from "../packages/zudo-team-posts/dist/server.js";
import { agentClients, studioPals } from "../scripts/fixtures/studio-pals.mjs";
import { migrate, seed, worker } from "../scripts/local.mjs";

let mf, ids, posts, collection, cookies, url, db;
after(() => mf?.dispose());
before(async () => {
	mf = await worker(false, undefined, agentClients);
	({ ids, posts, collection, cookies } = await studioPals(mf));
	url = new URL(await mf.ready);
	db = await mf.getD1Database("DB");
});

const read = async (path, cookie = "") => {
	const response = await fetch(new URL(path, url), {
		headers: { cookie, accept: "text/html" },
	});
	assert.equal(response.status, 200, path);
	return (await response.text()).replaceAll("&amp;", "&");
};
const send = (path, cookie, fields) =>
	fetch(new URL(path, url), {
		method: "POST",
		headers: { cookie, origin: url.origin, accept: "text/html" },
		body: new URLSearchParams(fields),
		redirect: "manual",
	});
const publish = async (fields) => {
	const api = memberLifecycle(
		await mf.getBindings(),
		new Request(url, {
			method: "POST",
			headers: { cookie: cookies.member, origin: url.origin },
		}),
	);
	const { id } = await api.sync("", {
		revision: 0,
		fields: { body: "Text", ...fields },
		key: crypto.randomUUID(),
	});
	const { head, revision } = await api.draft(id);
	const { version } = await api.checkpoint(id, {
		head,
		revision,
		key: crypto.randomUUID(),
	});
	await api.publish(id, { head: version, key: crypto.randomUUID() });
	return id;
};
const main = (html) => html.match(/<main[\s\S]*<\/main>/)[0];
/** The heading of a list of posts and the ways back beside it. */
const heading = (html) => ({
	text: main(html).match(
		/class="line toolbar"><(h[12])>(.*?)<\/\1>/,
	)?.[2],
	page: main(html).match(/<h1>(.*?)<\/h1>/)?.[1],
	back: [
		...main(html).matchAll(/<a class="clear-search" href="([^"]+)">(.*?)<\/a>/g),
	].map(([, href, label]) => [label, href]),
});

test("a chosen topic is named and can be cleared", async () => {
	const member = cookies.member;
	const topic = "Topic “Design”",
		both = "Results for “fold” in “Design”";
	for (const [path, cookie, text, page, back] of [
		["/?view=feed", member, "Team feed", "zudo-team-posts", []],
		["/?topic=Design", member, topic, topic, [["Clear topic", "/?view=feed"]]],
		[
			"/?view=feed&topic=Design&sort=oldest",
			member,
			topic,
			topic,
			[["Clear topic", "/?view=feed&sort=oldest"]],
		],
		[
			"/?view=feed&q=fold&topic=Design",
			member,
			both,
			both,
			[
				["Clear search", "/?view=feed&topic=Design"],
				["Clear topic", "/?view=feed&q=fold"],
			],
		],
		["/public", "", "Team feed", "zudo-team-posts", []],
		["/public?topic=Design", "", topic, topic, [["Clear topic", "/public"]]],
		[
			"/public?topic=Design&q=fold",
			"",
			both,
			both,
			[
				["Clear search", "/public?topic=Design"],
				["Clear topic", "/public?q=fold"],
			],
		],
		[
			`/?view=profile&id=${ids.admin}&topic=Design`,
			member,
			topic,
			undefined,
			[["Clear topic", "/?view=profile&id=" + ids.admin]],
		],
		[
			`/?view=collection&id=${collection}&topic=Design`,
			member,
			topic,
			"Print shop",
			[["Clear topic", "/?view=collection&id=" + collection]],
		],
	]) {
		const html = await read(path, cookie);
		const found = heading(html);
		assert.equal(found.text, text, path);
		if (page) assert.equal(found.page, page, path);
		assert.deepEqual(found.back, back, path);
		if (text.includes("Design"))
			assert.doesNotMatch(main(html), /海と川を刷り分ける/, path);
	}
	const starred = await read("/?view=starred&topic=Design", member);
	assert.match(
		main(starred),
		/<p>Topic “Design” <a class="clear-search" href="\/\?view=starred">Clear topic<\/a><\/p>/,
	);
	assert.match(
		await read("/?view=feed&topic=" + encodeURIComponent('<b>"'), member),
		/<h1>Topic “&lt;b&gt;.{1,6}”<\/h1>/,
	);
});

test("a post without a topic or a summary leaves nothing empty", async () => {
	const id = await publish({ title: "Bare notes", topic: "", summary: "" });
	const blank = await publish({ title: "Bare lines", topic: " ", summary: " " });
	for (const [path, cookie] of [
		["/?view=feed", cookies.member],
		["/?view=feed&panel=1&q=bare", cookies.member],
		["/public", ""],
		["/public?panel=1&q=bare", ""],
		["/?view=post&id=" + id, cookies.member],
		["/?view=post&id=" + blank, cookies.member],
		["/public/articles/" + id, ""],
		["/public/articles/" + blank, ""],
	]) {
		const html = await read(path, cookie);
		assert.match(html, /(<mark>)?Bare(<\/mark>)? (notes|lines)/, path);
		assert.doesNotMatch(
			html,
			/<(p|span|a|bdi)(?: (?:class="(?:topic|intro)"|href="[^"]*"))*>\s*(<bdi>\s*<\/bdi>)?\s*<\/\1>/,
			path,
		);
		assert.doesNotMatch(html, /href="[^"]*[?&]topic=(%20|\+)?"/, path);
	}
});

/** What "Save to collection" says about each collection. */
const offers = (html) =>
	[...html.matchAll(/<form method="post" class="keeper".*?<\/form>/gs)].map(
		([form]) => [
			form.match(/<bdi>(.*?)<\/bdi>/)[1],
			/>Saved</.test(form),
			form.match(/name="action" value="(\w+)" aria-label="([^"]+)"/).slice(1),
		],
	);
const said = (html) =>
	html.match(/<output id="reader:saved"[^>]*>(.*?)<\/output>/)?.[1];

test("a post says which collections hold it and offers what makes sense", async () => {
	const page = "/?view=post&id=" + posts.harbour;
	const kept = ["Print shop", true, ["remove", "Remove from Print shop"]],
		free = ["Print shop", false, ["save", "Save to Print shop"]];
	assert.deepEqual(offers(await read(page, cookies.member)), [free]);
	const change = async (action, from = page) => {
		const response = await send(from, cookies.member, {
			action,
			id: posts.harbour,
			collection,
		});
		assert.equal(response.status, 303);
		const back = new URL(response.headers.get("location"), url);
		assert.equal(back.hash, "#reader:saved");
		assert.equal(back.searchParams.get("id"), posts.harbour);
		return back;
	};
	let html = await read(await change("save"), cookies.member);
	assert.deepEqual(offers(html), [kept]);
	assert.equal(said(html), "Saved to “Print shop”.");
	assert.match(html, /<details open(="")?><summary id="save">/);
	assert.match(html, /aria-label="Saved in a collection · /);
	// Nobody else learns whose collections hold a post.
	for (const who of ["admin", "editor"]) {
		html = await read(page + "&save=" + collection, cookies[who]);
		assert.deepEqual(offers(html), []);
		assert.equal(said(html), undefined);
		assert.match(html, /aria-label="Save to collection · /);
	}
	const revision = await change("remove", page + "&save=1");
	html = await read(revision, cookies.member);
	assert.deepEqual(offers(html), [free]);
	assert.equal(said(html), "Removed from “Print shop”.");
	assert.equal(said(await read(page + "&save=1", cookies.member)), undefined);
});

test("a collection made inside a post holds it", async () => {
	const page = "/?view=post&id=" + posts.harbour;
	const count = async () =>
		(await db.prepare("SELECT count(*) n FROM tp_collections").first()).n;
	const made = await send(page, cookies.editor, {
		action: "create",
		name: " 週末に読む ",
		visibility: "private",
	});
	assert.equal(made.status, 303);
	const back = new URL(made.headers.get("location"), url);
	assert.equal(back.searchParams.get("id"), posts.harbour);
	const html = await read(back, cookies.editor);
	assert.deepEqual(offers(html), [
		["週末に読む", true, ["remove", "Remove from 週末に読む"]],
	]);
	assert.equal(said(html), "Saved to “週末に読む”.");
	const id = back.searchParams.get("save");
	assert.deepEqual(
		await db
			.prepare("SELECT name,shared,owner FROM tp_collections WHERE id=?")
			.bind(id)
			.first(),
		{ name: "週末に読む", shared: 0, owner: ids.editor },
	);

	// The menu marks the open collection, and only that one.
	const open = await read("/?view=collection&id=" + id, cookies.editor);
	assert.deepEqual(
		[...open.matchAll(/<a [^>]*aria-current="page"[^>]*>(.*?)<\/a>/gs)].map(
			([, text]) => text.replace(/<[^>]*>/g, ""),
		),
		["週末に読む 1"],
	);

	// Elsewhere the new collection opens, still empty.
	const plain = await send("/?view=feed", cookies.editor, {
		action: "create",
		name: "Later",
		visibility: "public",
	});
	assert.match(
		plain.headers.get("location"),
		/^\/\?view=collection&id=[0-9a-f-]{36}$/,
	);
	assert.match(
		await read(plain.headers.get("location"), cookies.editor),
		/No posts yet\. Press the bookmark/,
	);

	// A refused name comes back in its field, for the same place.
	const before = await count();
	for (const [path, name, way] of [
		[page, "x".repeat(81), "Back to the post"],
		["/?view=feed", "&".repeat(81), "Team feed"],
		["/?view=feed", "   ", "Team feed"],
	]) {
		const refused = await send(path, cookies.editor, {
			action: "create",
			name,
			visibility: "private",
		});
		assert.equal(refused.status, 400);
		const text = main(await refused.text());
		assert.match(text, /Enter a collection name \(80 characters maximum\)/);
		assert.equal(
			text
				.match(/name="name" value="([^"]*)"/)[1]
				.replaceAll("&amp;", "&"),
			name,
		);
		assert.match(text, /<option value="private" selected/);
		assert.match(text, /<form method="post" class="collection-form">/);
		assert.ok(text.includes(way));
	}
	// A post that nobody can read gets no collection.
	const gone = await send("/?view=post&id=" + posts.samples, cookies.editor, {
		action: "create",
		name: "Hidden",
		visibility: "public",
	});
	assert.equal(gone.status, 404);
	assert.equal(await count(), before);
	// Its author reads the versions, without the buttons that would be refused.
	const version = main(
		await read(
			"/?view=post&id=" + posts.samples + "&revision=1",
			cookies.member,
		),
	);
	assert.match(version, /<span class="status-tag" data-status="draft">Draft</);
	assert.doesNotMatch(
		version,
		/Save to collection|value="(create|save|remove|star|unstar)"/,
	);
	assert.match(main(await read(page, cookies.editor)), /value="unstar"|value="star"/);
});

test("a team without posts is told how to get one, a search without results is not", async (t) => {
	const fresh = await worker();
	t.after(() => fresh.dispose());
	const store = await fresh.getD1Database("DB");
	await migrate(store);
	const origin = await fresh.ready;
	const kit = await seed(fresh, "Kit Vale");
	const id = await store.prepare("SELECT id FROM user").first("id");
	const list = async (path) => {
		const response = await fetch(new URL(path, origin), {
			headers: { cookie: kit, accept: "text/html" },
		});
		assert.equal(response.status, 200, path);
		return main(await response.text())
			.replace(/<[^>]*>/g, " ")
			.replace(/\s+/g, " ")
			.match(/No posts .*?(?= Load automatically)/)?.[0]
			.trim();
	};
	assert.equal(await list("/"), "No posts yet. Write the first post");
	for (const narrow of ["q=fold", "topic=Design", "kind=agent"])
		assert.equal(await list("/?view=feed&" + narrow), "No posts found.", narrow);
	assert.equal(await list("/?view=profile&id=" + id), "No posts yet.");
	const made = await fetch(new URL("/?view=feed", origin), {
		method: "POST",
		headers: { cookie: kit, origin: origin.origin },
		body: new URLSearchParams({
			action: "create",
			name: "Later",
			visibility: "public",
		}),
		redirect: "manual",
	});
	assert.equal(made.status, 303);
	assert.equal(
		await list(made.headers.get("location")),
		"No posts yet. Press the bookmark on a post to keep it here. Open the team feed",
	);
});

test("a collection is renamed and deleted by its owner, and nobody else", async () => {
	const { member, editor, admin } = cookies;
	const page = "/?view=collection&id=" + collection;
	const rename = (name, cookie = member) =>
		send(page, cookie, { action: "rename", id: collection, name });
	const remove = (cookie = member) =>
		send(page, cookie, { action: "delete-collection", id: collection });
	const stored = () =>
		db
			.prepare("SELECT name,shared FROM tp_collections WHERE id=?")
			.bind(collection)
			.first();
	const tools = /value="(rename|delete-collection|visibility)"/;
	assert.match(main(await read(page, member)), tools);
	assert.doesNotMatch(main(await read(page, editor)), tools);

	const renamed = await rename("  印刷 Studio ");
	assert.equal(renamed.status, 303);
	assert.equal(renamed.headers.get("location"), page);
	assert.deepEqual(await stored(), { name: "印刷 Studio", shared: 1 });
	// The page itself, the menu of any page, the profile and a post to be saved.
	for (const [path, cookie] of [
		[page, member],
		["/?view=feed", member],
		["/?view=profile&id=" + ids.member, editor],
		["/?view=post&id=" + posts.harbour + "&save=1", member],
	]) {
		const html = await read(path, cookie);
		assert.match(html, /印刷 Studio/, path);
		assert.doesNotMatch(html, /Print shop/, path);
	}

	// A refused name comes back in its field.
	for (const [name, problem] of [
		["x".repeat(81), "Enter a collection name (80 characters maximum)"],
		["   ", "Enter a collection name (80 characters maximum)"],
		["\u200b", "Choose a collection name with a visible character"],
	]) {
		const refused = await rename(name);
		assert.equal(refused.status, 400);
		const text = main(await refused.text());
		assert.match(text, /<h1 id="problem">Rename collection<\/h1>/);
		assert.ok(text.includes(problem));
		assert.equal(text.match(/name="name" value="([^"]*)"/)[1], name);
		assert.ok(text.includes(`name="id" value="${collection}"`));
		assert.match(text, /value="rename">Rename</);
		assert.match(text, /Back to the collection/);
		assert.doesNotMatch(text, /name="visibility"/);
	}

	// Not even an administrator, and shared or not. Deleting a private one is
	// answered like deleting one that is gone, so nobody learns that it exists.
	for (const visibility of ["public", "private"]) {
		await send(page, member, { action: "visibility", id: collection, visibility });
		for (const cookie of [editor, admin]) {
			assert.equal((await rename("Taken", cookie)).status, 404);
			assert.equal(
				(await remove(cookie)).status,
				visibility === "public" ? 404 : 303,
			);
		}
		assert.equal((await rename("Taken", "")).status, 401);
		assert.equal((await remove("")).status, 401);
	}
	assert.deepEqual(await stored(), { name: "印刷 Studio", shared: 0 });

	// The posts, their stars and the other collections stay.
	const rest = async () =>
		(
			await db.batch(
				[
					"SELECT id,published FROM tp_posts ORDER BY id",
					"SELECT * FROM tp_stars ORDER BY member,post",
					"SELECT * FROM tp_collections WHERE id!=?1 ORDER BY id",
					"SELECT * FROM tp_bookmarks WHERE collection!=?1 ORDER BY collection,post",
				].map((query) =>
					query.includes("?1") ? db.prepare(query).bind(collection) : db.prepare(query),
				),
			)
		).map(({ results }) => results);
	const [{ post }] = (
		await db
			.prepare("SELECT post FROM tp_bookmarks WHERE collection=?")
			.bind(collection)
			.all()
	).results;
	await send("/?view=post&id=" + post, member, { action: "create", name: "Also here" });
	const before = await rest();
	assert.equal(before.at(-1).filter((row) => row.post === post).length, 1);
	// A second click finds the collection gone.
	for (const _ of [1, 2]) {
		const answer = await remove();
		assert.equal(answer.status, 303);
		assert.equal(
			answer.headers.get("location"),
			"/?view=profile&id=" + ids.member,
		);
	}
	assert.equal(await stored(), null);
	assert.deepEqual(await rest(), before);
	assert.equal((await rename("Back")).status, 404);
	const profile = await read("/?view=profile&id=" + ids.member, member);
	assert.doesNotMatch(profile, /印刷 Studio/);
	assert.match(profile, /Also here/);
});
