import assert from "node:assert/strict";
import test, { after } from "node:test";
import { post } from "../scripts/local.mjs";
import { visualFixture } from "./visual/fixture.mjs";

const { mf, gate, url, posts, cookies } = await visualFixture();
after(() => Promise.all([mf.dispose(), gate.dispose()]));

const ask = (path, cookie = "") =>
	fetch(new URL(path, url), {
		headers: { cookie, accept: "text/html" },
		redirect: "manual",
	});
const read = async (path, cookie, status = 200) => {
	const response = await ask(path, cookie);
	assert.equal(response.status, status, path);
	return (await response.text())
		.replace(/<script[^>]*>.*?<\/script>/gs, "")
		.replaceAll("&amp;", "&");
};
const words = (html) => html.replace(/<[^>]*>/g, "").trim();
const headings = (html) =>
	[...html.matchAll(/<h1[^>]*>(.*?)<\/h1>/gs)].map(([, inside]) =>
		words(inside),
	);

test("a link and the place it opens have one name", async () => {
	const html = await read("/?view=feed", cookies.admin);
	// The frame: everything around the content of the page.
	const frame = html.replace(/<main id="content">.*<\/main>/s, "");
	const names = {};
	for (const [, href, label, inside] of frame.matchAll(
		/<a (?:id="\w+" )?(?:class="[^"]*" )?href="(\/[^"]*)"(?: aria-label="([^"]*)")?[^>]*>(.*?)<\/a>/gs,
	)) {
		names[href] ??= new Set();
		names[href].add(label ?? words(inside));
	}
	for (const [href, name, heading = name] of [
		["/?view=starred", "Starred"],
		["/?view=drafts", "My posts"],
		["/?view=team", "Team settings"],
		["/?view=search", "Search posts"],
		["/?view=assets", "Images", "Images and AI companions"],
		["/account", "Your account"],
		["/connections", "Connected apps"],
		["/?view=settings", "Editor settings", "Your account"],
	]) {
		assert.deepEqual([...(names[href] ?? [])], [name], href);
		assert.deepEqual(headings(await read(href, cookies.admin)), [heading]);
	}
	assert.deepEqual([...names["/?view=assets#companions"]], ["AI companions"]);
	assert.match(
		await read("/?view=assets", cookies.admin),
		/<h2 id="companions">AI companions<\/h2>/,
	);
	assert.match(
		await read("/connections?manage=fixture-mcp", cookies.admin),
		/<a class="back-link" href="\/connections">(<svg.*?<\/svg>)?Connected apps<\/a>/s,
	);
});

test("the page of notifications has a main heading, the menu under the bell none", async () => {
	const page = await read("/?view=notifications", cookies.member);
	assert.deepEqual(headings(page), ["Notifications"]);
	const menu = await read("/?view=notifications&panel=1", cookies.member);
	assert.deepEqual(headings(menu), []);
	for (const html of [page, menu])
		assert.match(html, /aria-labelledby="inbox-title".*id="inbox-title"/s);
});

test("the search page keeps the words from its address", async () => {
	const page = await read(
		"/?view=search&q=" + encodeURIComponent('fold "harbour"'),
		cookies.member,
	);
	assert.match(page, /<input type="search"[^>]* value="fold &quot;harbour&quot;"/);
});

test("signing in leads back to the page", async () => {
	/** Where the sign-in links and buttons of a page lead in the end. */
	const ways = (html) =>
		[
			...html.matchAll(
				/href="\/account\?back=([^"]*)"|name="back" value="([^"]*)"/g,
			),
		].map(([, link, field]) => field ?? decodeURIComponent(link));
	const article = "/?view=post&id=" + posts.harbour;
	for (const [path, status, back] of [
		["/", 200, "/?view=feed"],
		["/public", 200, "/?view=feed"],
		[
			"/public?q=fold+%26+crease&topic=Design&kind=human&sort=oldest&layout=cards&view=team",
			200,
			"/?view=feed&q=fold+%26+crease&topic=Design&kind=human&sort=oldest",
		],
		["/public?cursor=" + posts.harbour, 200, "/?view=feed"],
		["/public/articles/" + posts.harbour, 200, article],
		// A link from the time when the team was public.
		["/public/articles/gone", 404, "/?view=post&id=gone"],
		["/nope", 404, "/?view=feed"],
	]) {
		const found = ways(await read(path, "", status));
		assert.ok(found.length, path);
		for (const way of found) assert.equal(way, back, path);
	}
	// The whole way, as a member and with the methods the page offers.
	for (const [path, back] of [
		["/public/articles/" + posts.harbour, article],
		[
			"/account?section=invitations",
			"/account?section=invitations#members",
		],
		["/account?section=revoked", "/account?section=revoked#members"],
		["/account?section=other", "/"],
		["/connections", "/connections"],
		["/connections?manage=fixture-mcp", "/connections?manage=fixture-mcp"],
	]) {
		const first = await ask(path);
		let page = await read(first.headers.get("location") ?? path);
		const link = page.match(/href="(\/account\?back=[^"]*)"/)?.[1];
		if (link) page = await read(link);
		for (const way of ways(page)) assert.equal(way, back, path);
		assert.ok(ways(page).length > 1);
		await (await mf.getD1Database("DB"))
			.prepare("UPDATE tp_codes SET expires=expires-61")
			.run();
		await post(mf, { action: "request", email: "admin@example.test", back });
		const signedIn = await post(mf, {
			action: "verify",
			code: mf.messages.at(-1).code,
			back,
		});
		assert.equal(signedIn.headers.get("location"), back);
		const cookie = signedIn.headers.getSetCookie()[0].split(";")[0];
		assert.equal((await ask(back, cookie)).status, 200);
	}
});
