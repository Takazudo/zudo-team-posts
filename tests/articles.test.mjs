import {
	ADMONITION_COMPONENTS,
	DETAILS_COMPONENT,
	TAB_ITEM_COMPONENT,
} from "@takazudo/zudo-doc/mdx-components/vocabulary";
import assert from "node:assert/strict";
import test from "node:test";
import { worker, migrate, seed, post } from "../scripts/local.mjs";
import {
	agentArticles,
	memberArticles,
	memberLifecycle,
	memberMedia,
	parseArticle,
} from "../packages/zudo-team-posts/dist/server.js";
import { readFileSync } from "node:fs";
const fresh = (publish = true) => ({
	expected: 0,
	key: crypto.randomUUID(),
	publish,
});
const article = {
	title: "Release notes",
	body: "## Japanese\n日本語\n## Japanese\n<Note>Updated</Note>",
	topic: "News",
	summary: "Notes",
};
test("shared article syntax creates a text-only AST and stable heading anchors", () => {
	const parsed = parseArticle(
		article.body +
			'\n|a|b|\n|---|---|\n|c|d|\n[Docs](https://example.test)\n![Image](asset:icon)\n[Card](asset:icon)\n<Tabs>\n<TabItem label="One">\nText\n</TabItem>\n</Tabs>',
	);
	assert.deepEqual(
		parsed.outline.map((x) => x.id),
		["japanese", "japanese-1"],
	);
	assert.deepEqual(parsed.assets, ["icon"]);
	assert.equal(parsed.blocks.at(-1).kind, "tabs");
	for (const name of ["Note", "Tip", "Info", "Warning", "Danger", "Caution"]) {
		assert.ok(ADMONITION_COMPONENTS.has(name));
		const [block] = parseArticle(`<${name}>Short text</${name}>`).blocks;
		assert.equal(block.kind, "admonition");
		assert.equal(block.variant, name.toLowerCase());
	}
	assert.equal(
		parseArticle(
			`<${DETAILS_COMPONENT} title="Summary">\nMore\n</${DETAILS_COMPONENT}>`,
		).blocks[0].kind,
		"details",
	);
	assert.equal(
		parseArticle(
			`<Tabs>\n<${TAB_ITEM_COMPONENT} label="Read">\nMore\n</${TAB_ITEM_COMPONENT}>\n</Tabs>`,
		).blocks[0].items[0].label,
		"Read",
	);

	for (const source of [
		"<Unsupported>",
		"[Bad](file:example)",
		"![Outside](https://example.test)",
	])
		assert.throws(() => parseArticle(source), { code: "invalid" });
});
test("atomic publications, grant attribution, visibility and private R2", async (t) => {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	await db.prepare("INSERT INTO tp_ai_identity VALUES(1,1,1)").run();
	const env = await mf.getBindings(),
		url = await mf.ready;
	const admin = await seed(mf, "Yuki Mori");
	const token = async (email) => {
		await post(mf, { action: "invite", email }, admin);
		const result = await post(mf, {
			action: "verify",
			code: mf.messages.at(-1).code,
		});
		return result.headers.get("set-cookie").split(";")[0];
	};
	const other = await token("member@example.test"),
		editor = await token("editor@example.test");
	const lookup = (email) =>
		db.prepare("SELECT id FROM user WHERE email=?").bind(email).first("id");
	const [owner, member, collaborator] = await Promise.all(
		["admin", "member", "editor"].map((n) => lookup(n + "@example.test")),
	);
	const request = (cookie) =>
		new Request(url, {
			method: "POST",
			headers: { cookie, origin: url.origin },
		});
	const api = memberArticles(env, request(admin)),
		peer = memberArticles(env, request(other)),
		co = memberArticles(env, request(editor));
	const media = memberMedia(env, request(admin)),
		theirs = memberMedia(env, request(other));
	const get = async (path, cookie, status = 200) => {
		const response = await fetch(new URL("/?view=" + path, url), {
			headers: { cookie },
			redirect: "manual",
		});
		assert.equal(response.status, status, path);
		assert.equal(response.headers.get("cache-control"), "private, no-store");
		return response.text();
	};
	const agent = (
		member,
		client = "client-x",
		scopes = ["read", "publish", "draft"],
	) =>
		agentArticles(env, async () => ({
			member,
			client,
			scopes,
			expiresAt: Date.now() + 10000,
		}));
	const a = agent(owner),
		key = fresh(),
		named = { ...article, agentName: " Notebook " };
	const count = (table) =>
		db.prepare("SELECT count(*) n FROM " + table).first("n");
	await db
		.prepare(
			"INSERT INTO tp_notification_policy VALUES(1,'synthetic',1,1,'all',80)",
		)
		.run();
	const [first, repeat] = await Promise.all([
		a.save(named, key),
		agent(owner).save(named, key),
	]);
	assert.deepEqual(first, repeat);
	await assert.rejects(a.save({ ...named, agentName: "Another" }, key), {
		code: "replay",
	});
	await assert.rejects(agent(owner, "read", ["read"]).save(article, fresh()), {
		code: "unavailable",
	});
	assert.equal(await count("tp_outbox"), 1);
	assert.equal(await count("tp_companions"), 1);
	const messages = [];
	/** @type {import("../packages/zudo-team-posts/dist/server.js").PublicationTransport} */
	const fakeTransport = async (event) => {
		messages.push(event);
		return { outcome: "accepted", timestamp: "1.0" };
	};
	const event = await db
		.prepare(
			"SELECT post,revision,destination,policy_version,excerpt FROM tp_outbox",
		)
		.first();
	await fakeTransport(event);
	assert.deepEqual(messages, [
		{
			post: first.id,
			revision: 1,
			destination: "synthetic",
			policy_version: 1,
			excerpt: 80,
		},
	]);
	const png = new File(
		[readFileSync("scripts/studio/zudo-team-posts-slack.png")],
		"logo.png",
		{ type: "image/png" },
	);
	const companion = (await media.list()).companions[0];
	assert.equal(companion.name, "Notebook");
	const icon = await media.upload(png, "Logo", "", companion.id);
	assert.equal((await peer.read(first.id)).image, icon);
	await theirs.get(icon);
	// Rehearse an upgrade with a populated post and portrait.
	await db.batch([
		db.prepare(readFileSync("packages/zudo-team-posts/migrations/0021.down.sql", "utf8")),
		db.prepare("DELETE FROM tp_migrations WHERE id='0021'"),
	]);
	assert.equal((await fetch(new URL("/ready",url))).status,503);
	await migrate(db);
	assert.equal((await fetch(new URL("/ready",url))).status,204);
	for (const size of ["", ".small"]) {
		const cached = new Request(url,{headers:{cookie:admin,"Sec-Fetch-Dest":"image","If-None-Match":'"'+icon+size+'"'}});
		await assert.rejects(memberMedia(env,cached).get(icon,size?"small":null),{code:"unavailable"});
	}
	assert.deepEqual((await media.list()).companions, []);
	assert.equal((await peer.read(first.id)).image, null);
	assert.equal((await a.read(first.id)).agent, null);
	for (const operation of [()=>media.get(icon),()=>theirs.get(icon),()=>media.clear(companion.id),()=>media.upload(png,"Logo","",companion.id)])
		await assert.rejects(operation(),{code:"unavailable"});
	await db.prepare("INSERT INTO tp_ai_identity VALUES(1,1,1)").run();
	assert.equal((await peer.read(first.id)).image, icon);
	await assert.rejects(theirs.clear(companion.id), { code: "unavailable" });
	const next = await media.upload(png, "Logo", "", companion.id);
	await assert.rejects(theirs.get(icon), { code: "unavailable" });
	assert.equal((await a.read(first.id)).image, next);
	await media.clear(companion.id);
	assert.equal((await a.read(first.id)).image, null);
	assert.equal(await count("tp_versions"), 1);
	assert.equal(await count("tp_outbox"), 1);
	await agent(owner, "client-y").save(named, fresh());
	await agent(member).save(named, key);
	assert.equal(await count("tp_companions"), 2);
	await db
		.prepare(
			"CREATE TRIGGER fixture_failure BEFORE INSERT ON tp_outbox BEGIN SELECT RAISE(ABORT,'fixture failure'); END",
		)
		.run();
	// The commit is in Git, but the version isn't recorded: nothing shows until the same request comes again.
	const halfway = fresh();
	await assert.rejects(a.save({ ...article, agentName: "Halfway" }, halfway), { code: "checking" });
	for (const [table, n] of [
		["tp_companions", 2],
		["tp_requests", 3],
		["tp_versions", 3],
		["tp_outbox", 3],
		["tp_pending", 1],
	])
		assert.equal(await count(table), n, table);
	await db.prepare("DROP TRIGGER fixture_failure").run();
	await db.prepare("UPDATE tp_ai_identity SET enabled=0").run();
	const finished = await a.save({ ...article, agentName: "Halfway" }, halfway);
	assert.equal((await a.read(finished.id)).agent, null);
	await db.prepare("UPDATE tp_ai_identity SET enabled=1").run();
	assert.deepEqual(await a.save({ ...article, agentName: "Halfway" }, halfway), finished);
	assert.equal((await a.read(finished.id)).agent, "Halfway");
	for (const [table, n] of [
		["tp_companions", 3],
		["tp_posts", 4],
		["tp_requests", 4],
		["tp_versions", 4],
		["tp_outbox", 4],
		["tp_pending", 0],
	])
		assert.equal(await count(table), n, table);
	for (const bad of [
		null,
		false,
		"",
		"  ",
		"a".repeat(49),
		"a\u0001",
		{},
		["Moya"],
		"a\u202e",
		"\u3164",
	])
		await assert.rejects(a.save({ ...article, agentName: bad }, fresh()), {
			code: "invalid",
		});
	await assert.rejects(a.save({ ...article, ownerId: member }, fresh()), {
		code: "invalid",
	});
	const asset = await media.upload(png, "Logo", "Work");
	for (const label of ["👨\u200d👩\u200d👧 family", "کتاب\u200cها"])
		await media.remove(await media.upload(png, label, label));
	const spaced = await media.upload(png, "Logo", " Work ");
	assert.equal((await media.list()).assets.find((a) => a.id === spaced).folder, "Work");
	await media.remove(spaced);
	for (const names of [["Logo\u202e"], ["Logo", "a\u2066"], ["\u200d"], [" "]])
		await assert.rejects(media.upload(png, ...names), { code: "invalid" });
	const draft = await api.save(
		{ ...article, title: "Secret draft", body: "![Logo](asset:" + asset + ")" },
		fresh(false),
	);
	assert.equal((await api.read(draft.id, 1)).first_seq, null);
	assert.deepEqual((await peer.drafts()).items, []);
	assert.equal((await api.drafts()).items[0].id, draft.id);
	assert.equal("drafts" in a, false);
	assert.equal("editors" in a, false);
	await assert.rejects(peer.editors(draft.id), { code: "unavailable" });
	await assert.rejects(media.remove(asset), { code: "in-use" });
	await assert.rejects(peer.read(draft.id, 1), { code: "unavailable" });
	await assert.rejects(theirs.get(asset), { code: "unavailable" });
	await get("media&id=" + asset, other, 404);
	await get("post&id=" + draft.id + "&revision=1", other, 404);
	assert.equal((await peer.feed({ q: "Secret" })).items.length, 0);
	assert.doesNotMatch(await get("feed", other), /Secret draft/);
	assert.match(
		await get("post&id=" + draft.id + "&revision=1", admin),
		/Secret draft/,
	);
	const shared = await api.save(article, fresh(false));
	assert.equal((await api.share(shared.id, collaborator, true, 0)).sharing, 1);
	assert.equal((await api.history(shared.id)).length, 1, "no version for a new co-editor");
	await assert.rejects(api.share(shared.id, collaborator, false, 0), {
		code: "stale",
	});
	await assert.rejects(
		api.save(article, { ...fresh(), id: shared.id, expected: 2 }),
		{ code: "stale" },
	);
	assert.equal((await co.read(shared.id, 1)).title, article.title);
	assert.deepEqual(
		(await co.drafts()).items.map((x) => x.id),
		[shared.id],
	);
	const permissions = await co.editors(shared.id);
	assert.equal(permissions.owner, owner);
	assert.equal(permissions.head, 1);
	assert.equal(permissions.sharing, 1);
	assert.deepEqual(
		permissions.coEditors.map((c) => c.id),
		[collaborator],
	);
	assert.deepEqual(await api.editors(shared.id), permissions);
	await assert.rejects(peer.read(shared.id, 1), { code: "unavailable" });
	const race = await Promise.allSettled(
		[co, api].map((writer) =>
			writer.save(article, { ...fresh(), id: shared.id, expected: 1 }),
		),
	);
	assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
	assert.equal(race.find((x) => x.status === "rejected").reason.code, "stale");
	await api.save(
		{ ...article, title: "New draft" },
		{ ...fresh(false), id: shared.id, expected: 2 },
	);
	assert.equal((await peer.read(shared.id)).title, article.title);
	assert.equal((await api.history(shared.id)).length, 3);
	for (const [version, state] of [
		["", "Published"],
		["&revision=2", "Published"],
		["&revision=3", "Draft"],
	])
		assert.match(
			await get("post&id=" + shared.id + version, admin),
			new RegExp(`class="status-tag"[^>]*>${state}<`),
			state + version,
		);
	assert.equal(await count("tp_outbox"), 5);
	const collection = await api.organize({
		action: "create",
		name: "Reading list",
	});
	await api.organize({
		action: "bookmark",
		collection,
		post: first.id,
		add: true,
	});
	assert.equal((await peer.profile(owner)).collections[0].total, 1);
	await Promise.all(
		[1, 2].map(() =>
			peer.organize({ action: "star", post: first.id, add: true }),
		),
	);
	assert.equal((await peer.read(first.id)).stars, 1);
	assert.match(await get("collection&id=" + collection, other), /Reading list/);
	await api.organize({ action: "visibility", collection, shared: false });
	await get("collection&id=" + collection, other, 404);
	assert.doesNotMatch(await get("profile&id=" + owner, other), /Reading list/);
	assert.deepEqual((await peer.profile(owner)).collections, []);
	assert.equal((await api.feed({ collection })).items[0].stars, 1);
	assert.equal((await peer.feed({ collection })).items.length, 0);
	await assert.rejects(a.feed({ collection }), { code: "unavailable" });
	await get("post&id=" + first.id, "", 401);
	assert.match(await get("post&id=" + first.id, other), /japanese-1/);
	for (let n = 0; n < 9; n++) await api.save(article, fresh());
	await db
		.prepare("UPDATE tp_notification_policy SET authors='human',version=2")
		.run();
	const events = await count("tp_outbox");
	const later = await a.save(
		{ title: "Later", body: "New", agentName: "کتاب\u200cها" },
		fresh(false),
	);
	assert.equal(await count("tp_companions"), 3);
	await a.save(
		{ title: "Later", body: "New" },
		{ ...fresh(), id: later.id, expected: 1 },
	);
	assert.equal(await count("tp_companions"), 4);
	assert.equal(await count("tp_outbox"), events);
	await db
		.prepare("UPDATE tp_notification_policy SET enabled=0,version=3")
		.run();
	const page = await peer.feed({ q: "日本語" });
	assert.equal(page.items.length, 10);
	await api.save(article, fresh());
	const more = await peer.feed({ q: "日本語", cursor: page.next });
	assert.equal(more.items.length, 4);
	assert.equal(
		new Set([...page.items, ...more.items].map((p) => p.id)).size,
		14,
	);
	const popular = await peer.feed({ mostStars: true });
	assert.equal(popular.items[0].id, first.id);
	const rest = await peer.feed({ mostStars: true, cursor: popular.next });
	assert.equal(
		new Set([...popular.items, ...rest.items].map((p) => p.id)).size,
		16,
	);
	assert.equal(rest.next, null);
	await assert.rejects(peer.feed({ mostStars: true, cursor: "1" }), {
		code: "invalid",
	});
	await api.share(shared.id, collaborator, false, 1);
	assert.deepEqual((await co.drafts()).items, []);
	await assert.rejects(co.editors(shared.id), { code: "unavailable" });
	await post(mf, { action: "revoked", id: member }, admin);
	await assert.rejects(peer.drafts(), { code: "unavailable" });
	await get("post&id=" + first.id, other, 401);
	await assert.rejects(peer.read(first.id), { code: "unavailable" });
	await assert.rejects(agent(member).read(first.id), { code: "unavailable" });
	await migrate(db, true);
});

// Synthetic overlap with zudo-doc-cloud features/preview/__tests__/render-runtime.test.ts
// at 60bc941a5ec0a8ecec5c851e4a30c526114991bc. No remote data or MDX evaluation.
test("cloud preview v1 plain notices and details preserve labels and Japanese text", () => {
	for (const tag of ["Note", "Tip", "Info", "Warning", "Details"]) {
		const open = "<" + tag + ' title="表示">',
			close = "</" + tag + ">";
		for (const text of ["本文", "\n本文\n"]) {
			assert.deepEqual(parseArticle(open + text + close).blocks, [
				{
					...(tag === "Details"
						? { kind: "details" }
						: { kind: "admonition", variant: tag.toLowerCase() }),
					label: "表示",
					children: [
						{
							kind: "paragraph",
							text: "本文",
							tight: false,
							children: [{ kind: "text", text: "本文" }],
						},
					],
				},
			]);
		}
	}
	for (const unsupported of [
		'<Tabs groupId="demo">',
		"<Note title={value}>Text</Note>",
	]) {
		assert.throws(() => parseArticle(unsupported), { code: "invalid" });
	}
});

test("typed reader resources match Studio and the exact CSP digest", async () => {
	const { script, integrity } = await import(
		"../packages/zudo-team-posts/dist/resources.js"
	);
	const { font } = await import("../packages/zudo-team-posts/dist/inter.js");
	const { createHash } = await import("node:crypto");
	assert.doesNotMatch(script, /<\/script/i);
	assert.equal(
		await integrity(),
		"sha256-" + createHash("sha256").update(script).digest("base64"),
	);
	assert.equal(
		font,
		readFileSync("scripts/studio/inter-latin.woff2", "base64"),
	);
});

test("cloud authored tabs and hierarchical anchors v1", () => {
	const cases = [
		[
			'<Tabs groupId="pm">\n\n<TabItem label="npm">\n\nRun `npm install`.\n\n</TabItem>\n\n<TabItem label="pnpm">\n\nRun `pnpm add`.\n\n</TabItem>\n\n</Tabs>',
			"npm",
			"npm",
		],
		[
			'<Tabs groupId="pm">\n<TabItem label="npm">x</TabItem>\n<TabItem label="pnpm" default>y</TabItem>\n</Tabs>',
			"pnpm",
			"pnpm",
		],
		[
			'<Tabs>\n<TabItem label="Label A" value="a">x</TabItem>\n<TabItem label="B" value="b">y</TabItem>\n</Tabs>',
			"Label A",
			"a",
		],
		[
			'<Tabs>\n  <TabItem label="only" default>x</TabItem>\n</Tabs>',
			"only",
			"only",
		],
		[
			'<Tabs groupId="g">\n<TabItem label="A &amp; B">x</TabItem>\n</Tabs>',
			"A & B",
			"A & B",
		],
	];
	for (const [source, label, value] of cases) {
		const { blocks } = parseArticle(source);
		const { items } = blocks[0];
		const selected = items.find((t) => t.selected) ?? items[0];
		assert.equal(selected.label, label);
		assert.equal(selected.value, value);
	}
	for (const source of [
		"<Tabs>\n</Tabs>",
		'<Tabs>\n<TabItem label="X">x</TabItem>\n<TabItem label="X">y</TabItem>\n</Tabs>',
		'<Tabs>\n<TabItem label="X" default>x</TabItem>\n<TabItem label="Y" default>y</TabItem>\n</Tabs>',
	])
		assert.throws(() => parseArticle(source), { code: "invalid" });
	assert.deepEqual(
		parseArticle(
			"## Alpha\n### Child\n## Beta\n### Child\n### 日本語",
		).outline.map((h) => h.id),
		["alpha", "alpha-child", "beta", "beta-child", "beta-日本語"],
	);
});

test("cloud heading IDs inherit resolved parents across duplicates and skipped levels", () => {
	const ids = (source) => parseArticle(source).outline.map((h) => h.id);
	assert.deepEqual(
		ids(
			"## Alpha\n### Child\n## Alpha\n### Other\n#### A_B\n#### A_B\n##### End\n## A_B",
		),
		[
			"alpha",
			"alpha-child",
			"alpha-1",
			"alpha-1-other",
			"alpha-1-other-a_b",
			"alpha-1-other-a_b-1",
			"alpha-1-other-a_b-1-end",
			"a_b",
		],
	);
	assert.deepEqual(
		ids("## Alpha\n#### Deep\n### Child\n### Child\n#### Sub\n## Alpha"),
		[
			"alpha",
			"alpha-deep",
			"alpha-child",
			"alpha-child-1",
			"alpha-child-1-sub",
			"alpha-1",
		],
	);
	assert.deepEqual(ids("## Content\n## Save\n## Alpha-1\n## Alpha\n## Alpha"), [
		"content-1",
		"save-1",
		"alpha-1",
		"alpha",
		"alpha-2",
	]);
});
test("assets count referencing posts; hidden and missing views share one not-found page", async (t) => {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	await db.prepare("INSERT INTO tp_ai_identity VALUES(1,1,1)").run();
	const env = await mf.getBindings(),
		url = await mf.ready;
	const admin = await seed(mf, "Yuki Mori");
	await post(mf, { action: "invite", email: "member@example.test" }, admin);
	const other = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	const request = new Request(url, {
		method: "POST",
		headers: { cookie: admin, origin: url.origin },
	});
	const api = memberArticles(env, request),
		media = memberMedia(env, request);
	const page = async (path, cookie, accept = "text/html") => {
		const res = await fetch(new URL("/?view=" + path, url), {
			headers: { cookie, accept },
			redirect: "manual",
		});
		return { status: res.status, headers: res.headers, body: await res.text() };
	};
	const assets = async (cookie = admin) => {
		const res = await page("assets", cookie);
		assert.equal(res.status, 200);
		return res.body;
	};
	// Empty states for a member with no images and no companions.
	assert.match(await assets(other), /No images yet\./);
	assert.match(await assets(other), /No AI companions yet\./);
	const png = new File(
		[readFileSync("scripts/studio/zudo-team-posts-slack.png")],
		"logo.png",
		{ type: "image/png" },
	);
	const asset = await media.upload(png, "Logo", "Work");
	const uses = async () =>
		(await media.list()).assets.find((a) => a.id === asset).uses;
	assert.equal(await uses(), 0);
	assert.match(await assets(), /Work<\/bdi> · Not used/);
	assert.doesNotMatch(await assets(), /No images yet/);
	const body = "![Logo](asset:" + asset + ")";
	const first = await api.save({ ...article, body }, fresh(false));
	await api.save(
		{ ...article, title: "Second version", body },
		{ ...fresh(false), id: first.id, expected: first.version },
	);
	// Two versions of one post are one use; history keeps it counted (article-contract).
	assert.equal(
		await db
			.prepare("SELECT count(*) n FROM tp_references WHERE asset=?")
			.bind(asset)
			.first("n"),
		2,
	);
	assert.equal(await uses(), 1);
	assert.match(await assets(), /Work<\/bdi> · Used in 1 post\b/);
	await api.save({ ...article, title: "Another", body }, fresh(false));
	assert.equal(await uses(), 2);
	assert.match(await assets(), /Work<\/bdi> · Used in 2 posts/);
	assert.doesNotMatch(await assets(), /\d+ references/);
	// A draft without a version uses its images too, also while its Markdown is unfinished.
	// Only an unused image can be deleted.
	const removal = /value="delete"/;
	assert.doesNotMatch(await assets(), removal);
	const sketch = await media.upload(png, "Sketch", "Loose");
	assert.match(await assets(), /Loose<\/bdi> · Not used/);
	assert.match(await assets(), removal);
	const lifecycle = memberLifecycle(env, request);
	const fields = { title: "Draft", summary: "", topic: "", body: `:::note\n![Sketch](asset:${sketch})` };
	const draft = await lifecycle.sync("", { revision: 0, key: crypto.randomUUID(), fields });
	assert.match(await assets(), /Loose<\/bdi> · Used in 1 post\b/);
	assert.doesNotMatch(await assets(), removal);

	// A list from before says "Not used", and a second click finds the image gone.
	const remove = async () => {
		const answer = await fetch(new URL("/?view=assets", url), {
			method: "POST",
			redirect: "manual",
			headers: { cookie: admin, origin: url.origin },
			body: new URLSearchParams({ action: "delete", id: sketch }),
		});
		return { status: answer.status, body: await answer.text() };
	};
	const refused = await remove();
	assert.equal(refused.status, 409);
	assert.match(refused.body, /This image is used in a post or draft, so it can’t be deleted/);
	await lifecycle.sync(draft.id, {
		revision: draft.revision,
		key: crypto.randomUUID(),
		fields: { ...fields, body: "" },
	});
	assert.equal((await remove()).status, 303);
	assert.equal((await remove()).status, 303);
	assert.doesNotMatch(await assets(), /Loose/);

	// A private collection and an unknown id render the same not-found page.
	const hidden = await api.organize({
		action: "create",
		name: "Hidden shelf",
		shared: false,
	});
	const notFound = (body) =>
		body.match(/<section class="empty-list"[\s\S]*?<\/section>/)?.[0];
	const pages = [];
	for (const path of [
		"collection&id=" + hidden,
		"collection&id=missing",
		"profile&id=missing",
		"post&id=" + first.id,
	]) {
		const res = await page(path, other);
		assert.equal(res.status, 404, path);
		assert.match(res.headers.get("content-type"), /^text\/html/);
		assert.equal(res.headers.get("cache-control"), "private, no-store");
		assert.match(res.headers.get("content-security-policy"), /script-src/);
		assert.match(res.body, /Not available/);
		assert.match(res.body, /href="\/\?view=feed"/);
		assert.doesNotMatch(res.body, /Hidden shelf|Second version|Yuki Mori/);
		pages.push(notFound(res.body));
	}
	assert.ok(pages[0]);
	assert.equal(new Set(pages).size, 1);
	// Machine requests keep an empty 404.
	const machine = await page("collection&id=" + hidden, other, "*/*");
	assert.equal(machine.status, 404);
	assert.equal(machine.body, "");
	assert.equal((await page("media&id=" + asset, other, "image/*")).body, "");
});
