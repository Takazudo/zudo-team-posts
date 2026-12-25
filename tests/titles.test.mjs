import assert from "node:assert/strict";
import test, { after } from "node:test";
import { memberLifecycle } from "../packages/zudo-team-posts/dist/server.js";
import { visualFixture } from "./visual/fixture.mjs";

const site = "zudo-team-posts";
const { mf, gate, url, gateUrl, posts, paths, cookies } = await visualFixture();
after(() => Promise.all([mf.dispose(), gate.dispose()]));

const read = async (path, cookie = "", status = 200, base = url) => {
	const response = await fetch(new URL(path, base), {
		headers: { cookie, accept: "text/html" },
		redirect: "manual",
	});
	assert.equal(response.status, status, path);
	return response.text();
};
const title = (html) => {
	const found = [...html.matchAll(/<title>(.*?)<\/title>/gs)];
	assert.equal(found.length, 1);
	return found[0][1];
};
/** What a link preview reads from a page. */
const preview = (html) =>
	Object.fromEntries(
		[
			...html.matchAll(
				/<(?:meta (?:name|property)|link rel)="(description|canonical|(?:og|twitter):[^"]+)" (?:content|href)="([^"]*)">/g,
			),
		].map(([, name, content]) => [name, content]),
	);
const picture = {
	"og:site_name": site,
	"og:image": url.origin + "/img/social-card.png",
	"og:image:width": "1200",
	"og:image:height": "630",
	"twitter:card": "summary_large_image",
	"twitter:image": url.origin + "/img/social-card.png",
};

test("every screen has its own title", async () => {
	const screens = {
		[paths.feed]: "",
		[paths.results]: "Results for “harbour”",
		[paths.article]: "A fold through the harbour",
		[paths.article + "&revision=2"]: "A fold through the harbour (revision 2)",
		[paths.articleJa]: "海と川を刷り分ける",
		[paths.editor]: "Edit A fold through the harbour",
		[paths.editorNew]: "New post",
		[paths.history]: "History of A fold through the harbour",
		[paths.drafts]: "My posts",
		[paths.notifications]: "Notifications",
		[paths.account]: "Your account",
		[paths.invitations]: "Invitations",
		[paths.revoked]: "Revoked members",
		[paths.signInReset]: "Set your password",
		[paths.signInSettings]: "Sign-in settings",
		[paths.team]: "Team settings",
		[paths.publicSettings]: "Public reading",
		[paths.slack]: "Slack notifications",
		[paths.settings]: "Editor settings",
		[paths.searchForm]: "Search posts",
		[paths.assets]: "Images and AI companions",
		[paths.connections]: "Connected apps",
		[paths.connection]: "Manage connection",
		[paths.profile]: "Mina Sato",
		[paths.collection]: "Print shop",
		[paths.starred]: "Starred",
	};
	const names = Object.values(screens);
	assert.equal(new Set(names).size, names.length);
	for (const [path, name] of Object.entries(screens))
		assert.equal(
			title(await read(path, cookies.admin)),
			name ? `${name} · ${site}` : site,
			path,
		);
	for (const [path, name] of Object.entries({
		"/account": "Sign in",
		"/account?step=code": "Sign in with a code",
		"/account?sent=1": "Check your email",
		"/account?step=reset": "Set your password",
	}))
		assert.equal(title(await read(path)), `${name} · ${site}`, path);
});

test("a shared link shows the article", async () => {
	const path = "/public/articles/" + posts.harbour,
		summary = "Moving the crease one square east.";
	const html = await read(path);
	assert.equal(title(html), "A fold through the harbour · " + site);
	assert.deepEqual(preview(html), {
		...picture,
		canonical: url.origin + path,
		"og:url": url.origin + path,
		"og:type": "article",
		"og:title": "A fold through the harbour",
		"og:description": summary,
		description: summary,
	});
	assert.equal(
		preview(await read(path + "?from=mail")).canonical,
		url.origin + path,
	);
	for (const other of ["/", "/public", "/account"])
		assert.deepEqual(preview(await read(other)), picture, other);
	// The members' page of the same post stays out of previews.
	assert.deepEqual(
		Object.keys(preview(await read(paths.article, cookies.member))),
		Object.keys(picture),
	);
});

test("no text of a post or a search can leave its place in the head", async () => {
	const wild = `"Quotes" & 'more' </title><script>alert(1)</script>`,
		safe =
			"&quot;Quotes&quot; &amp; &#39;more&#39; &lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;";
	const api = memberLifecycle(
		await mf.getBindings(),
		new Request(url, {
			method: "POST",
			headers: { cookie: cookies.admin, origin: url.origin },
		}),
	);
	const { id } = await api.sync("", {
		revision: 0,
		fields: {
			title: wild,
			summary: "S " + wild,
			topic: "Design",
			body: "Text",
		},
		key: crypto.randomUUID(),
	});
	const { head, revision } = await api.draft(id);
	const { version } = await api.checkpoint(id, { head, revision, key: crypto.randomUUID() });
	await api.publish(id, { head: version, key: crypto.randomUUID() });
	const guest = await read("/public/articles/" + id);
	const tags = preview(guest);
	assert.equal(title(guest), `${safe} · ${site}`);
	assert.equal(tags["og:title"], safe);
	assert.equal(tags["og:description"], "S " + safe);
	assert.equal(tags.description, "S " + safe);
	const search = "q=" + encodeURIComponent(wild);
	for (const [path, cookie, name] of [
		["/?view=post&id=" + id, cookies.member, safe],
		["/?view=write&id=" + id, cookies.admin, "Edit " + safe],
		["/?view=feed&" + search, cookies.member, `Results for “${safe}”`],
		["/public?" + search, "", `Results for “${safe}”`],
	]) {
		const html = await read(path, cookie);
		assert.equal(title(html), `${name} · ${site}`, path);
		assert.ok(!html.includes("<script>alert"), path);
	}
});

test("a title does not tell whether a post exists", async () => {
	for (const id of [posts.samples, "missing"])
		assert.equal(
			title(await read("/?view=post&id=" + id, cookies.editor, 404)),
			"Not available · " + site,
		);
	assert.equal(
		title(await read(paths.article, "", 401, gateUrl)),
		"Site password · " + site,
	);
	const db = await mf.getD1Database("DB");
	await db.prepare("UPDATE tp_public_site SET enabled=0").run();
	for (const id of [posts.harbour, posts.samples, "missing"]) {
		assert.equal(
			title(await read("/public/articles/" + id, "", 404)),
			"Not found · " + site,
		);
		const back = encodeURIComponent("/?view=post&id=" + id);
		assert.equal(
			title(await read("/account?back=" + back)),
			"Sign in · " + site,
		);
	}
});
