import assert from "node:assert/strict";
import test from "node:test";
import { describeEdits, editsText } from "../packages/zudo-team-posts/dist/edits.js";
import { compareFields } from "../packages/zudo-team-posts/dist/history.js";
import { memberArticles, memberLifecycle } from "../packages/zudo-team-posts/dist/server.js";
import { bodies, historyFixture } from "./history-fixture.mjs";

const article = (body, title = "Harbour notes") => ({
	title,
	topic: "Design",
	summary: "Fold test",
	body,
});
const text = (line) => line.parts.map((p) => p.text).join("");
const marks = (line) =>
	line.parts
		.filter((p) => p.mark)
		.map((p) => p.text.trim())
		.filter(Boolean)
		.join(" ");

test("history diff runs older to newer with line numbers and word marks", () => {
	const diff = compareFields(
		article("Keep this\nThe fold ran through the dot.\nEnd"),
		article("Keep this\nThe fold ran east of the dot.\nEnd\nNew line"),
	);
	assert.equal(diff.plus, 2);
	assert.equal(diff.minus, 1);
	const removed = diff.lines.find((l) => l.sign === "-");
	const added = diff.lines.filter((l) => l.sign === "+");
	assert.equal(text(removed), "The fold ran through the dot.");
	assert.equal(marks(removed), "through");
	assert.equal(text(added[0]), "The fold ran east of the dot.");
	assert.equal(marks(added[0]), "east of");
	assert.equal(removed.now, null);
	assert.equal(added[0].old, null);
	assert.deepEqual(
		diff.lines.slice(0, 3).map((l) => [l.old, l.now, text(l)]),
		[
			[1, 1, "Harbour notes"],
			[2, 2, "Design"],
			[3, 3, "Fold test"],
		],
	);
	assert.equal(diff.lines.at(-1).now, 8);
});

test("history diff marks Japanese edits and reports identical content", () => {
	const diff = compareFields(
		article("折り目は桟橋を通ります。"),
		article("折り目は桟橋の東側を通ります。"),
	);
	assert.equal(diff.plus, 1);
	assert.equal(diff.minus, 1);
	const added = diff.lines.find((l) => l.sign === "+");
	assert.equal(text(added), "折り目は桟橋の東側を通ります。");
	assert.ok(added.parts.some((p) => p.mark));
	const same = compareFields(article("同じ"), article("同じ"));
	assert.equal(same.plus + same.minus, 0);
	const title = compareFields(article("x", "Old"), article("x", "New"));
	assert.deepEqual(
		title.lines.filter((l) => l.sign !== " ").map((l) => l.sign + text(l)),
		["-Old", "+New"],
	);
});

test("history diff skips word marks when a long rewrite exceeds the edit limit", () => {
	const rows = (word) =>
		Array.from({ length: 1200 }, (_, i) => word + " line " + i).join("\n");
	const started = Date.now();
	const diff = compareFields(article(rows("old")), article(rows("new")));
	assert.ok(Date.now() - started < 2000);
	assert.ok(diff.plus >= 1200 && diff.minus >= 1200);
	assert.ok(diff.lines.every((l) => l.parts.every((p) => !p.mark)));
});

test("a version without a comment names the parts that it changed", () => {
	const said = (before, after) => editsText(JSON.parse(describeEdits(before, after)), 2);
	const code = (word) =>
		`## Setup\n\n\`\`\`sh\n## ${word}\n\`\`\`\n\n~~~~\n~~~\n## ${word}\n~~~~\n\nDone`;
	assert.equal(said(article(code("install")), article(code("prepare"))), "Edited “Setup”");
	assert.equal(
		said(article("## Setup\n\nOne\n\n## Use\n\nTwo"), article("## Setup\n\nEins\n\n## Use\n\nZwei")),
		"Edited “Setup” and 1 more section",
	);
	// A section with a new heading is still one section.
	const parts = (...names) => names.map((name) => `## ${name}\n\nAbout ${name.at(-1)}`).join("\n\n");
	assert.equal(said(article(parts("A", "B", "C")), article(parts("A", "New B", "C"))), "Edited “New B”");
	assert.equal(
		said(
			article(parts("A", "B", "C").replace("About B", "One\n\nTwo")),
			article(parts("A", "N", "M", "C").replace("About N", "One").replace("About M", "Two")),
		),
		"Edited “N” and 1 more section",
	);
	assert.equal(
		said(article(parts("A", "B", "C")), article(parts("New A", "B", "C").replace("About B", "On B"))),
		"Edited “New A” and 1 more section",
	);
	assert.equal(said(article(parts("A", "B", "C")), article(parts("A", "C"))), "Edited “B”");
	const short = (first, second) => article(`## ${first}\n\n${parts("A")}\n\n## ${second}`);
	assert.equal(said(short("Setup\n\nOne line.", "Use"), short("Install\n\nA line.", "Use")), "Edited “Install”");
	assert.equal(said(short("Setup", "Use"), short("Install", "Usage")), "Edited “Install” and 1 more section");
	assert.equal(said(article(parts("A", "B")), article(parts("B", "D"))), "Edited “A” and 1 more section");
	assert.equal(said(article(parts("A", "B")), article(parts("A", "B").replace("## B\n\n", ""))), "Edited “B”");
	// A deleted section next to one with a new heading, and one that joined the section above.
	assert.equal(
		said(article(parts("A", "B", "C") + "\n\nMore"), article(parts("A", "D").replace("About D", "About C\n\nMore"))),
		"Edited “B” and 1 more section",
	);
	assert.equal(
		said(article(parts("A", "B", "C")), article("## A\n\nAbout A\n\n## D\n\nAbout B\n\nAbout C")),
		"Edited “D” and 1 more section",
	);
	assert.equal(
		said(article("## A\n\nx\n\n## B\n\nb\n\n## C"), article("## A\n\ny\n\nz\n\n## C")),
		"Edited “A” and 1 more section",
	);
	assert.equal(
		said(article("## A\n\nOne\n\nTwo\n\nThree"), article("## A\n\nTwo\n\n## B\n\nThree")),
		"Edited “A” and 1 more section",
	);
	// Code can start on the line of a list mark, and a "~~~" without an end is only a decoration.
	for (const start of ["- ```sh\n  ls\n  ```", "1. ```sh\n   ls\n   ```\n2. ```sh\n   cd\n   ```", "~~~"])
		assert.equal(
			said(
				article(`## One\n\n${start}\n\n## Two\n\na\n\n##　三\n\nb`),
				article(`## One\n\n${start}\n\n## Two\n\nb\n\n##　三\n\nc`),
			),
			"Edited “Two” and 1 more section",
			start,
		);
	const summary = (line) => ({ ...article("Body"), summary: "One\nTwo\n" + line });
	assert.equal(said(summary("Three"), summary("Drei")), "Edited the title or summary");
	// Too many changes for an exact comparison. What begins and ends the same still counts as the same.
	const rewrite = (word) =>
		article(
			Array.from({ length: 1200 }, (_, i) => word + " line " + i).join("\n") + "\n\n## End\n\nSame",
		);
	assert.equal(said(rewrite("old"), rewrite("new")), "Edited the text");
	const { lines, plus, minus } = compareFields(rewrite("old"), rewrite("new"));
	assert.deepEqual([plus, minus], [1200, 1200]);
	assert.deepEqual(
		lines.filter((line) => line.sign === " ").map(text),
		["Harbour notes", "Design", "Fold test", "", "", "## End", "", "Same"],
	);
});

test("history diff marks words until a fixed amount of work is done, whatever the clock says", (t) => {
	// On Cloudflare the clock stands still while a page is computed.
	t.mock.method(Date, "now", () => 0);
	const signs = (start, count) =>
		Array.from({ length: count }, (_, i) =>
			String.fromCodePoint(0x4e00 + ((start * 641 + i) % 20000)),
		).join("");
	const marked = (before, after) =>
		compareFields(article(before.join("\n")), article(after.join("\n")))
			.lines.filter((l) => l.sign === "+")
			.map((l) => marks(l).length);

	const kept = signs(1, 1300);
	assert.deepEqual(
		marked(
			[signs(2, 1300), signs(3, 1300), kept + "old end"],
			[signs(4, 1300), signs(5, 1300), kept + "new end"],
		),
		[0, 0, "new".length],
	);

	const paragraphs = Array.from({ length: 120 }, (_, i) => signs(i, 300));
	const halves = marked(
		paragraphs,
		paragraphs.map((p, i) => p.slice(0, 150) + signs(i + 500, 150)),
	);
	assert.equal(halves.length, 120);
	assert.equal(halves[0], 150);
	const count = halves.filter(Boolean).length;
	assert.ok(count < 100, `${count} of 120 paragraphs marked`);
});

test("History lists the versions, and only a member with access changes them", async (t) => {
	const f = await historyFixture();
	t.after(() => f.mf.dispose());
	const base = f.url.href + "?view=history&id=" + f.id;
	const page = async (query = "", cookie = f.cookies.admin) => {
		const response = await fetch(base + query, { headers: { Cookie: cookie } });
		return { status: response.status, html: await response.text() };
	};
	const send = async (cookie, values, headers = {}) => {
		const response = await fetch(base, {
			method: "POST",
			headers: {
				Origin: f.url.origin,
				Cookie: cookie,
				"Content-Type": "application/x-www-form-urlencoded",
				...headers,
			},
			body: new URLSearchParams(values),
			redirect: "manual",
		});
		return [response.status, new URLSearchParams(response.headers.get("location") ?? "").get("notice")];
	};
	let { html } = await page();
	const rows = [...html.matchAll(/class="event-title"[^>]*>([^<]+)</g)].map(([, title]) => title);
	assert.deepEqual(rows, [
		"Unsaved changes",
		"Add print schedule",
		"Move the fold east",
		"Edited the title or summary and 2 sections",
		"Test the second proof",
		"Add the first map proof",
	]);
	assert.doesNotMatch(html, /name="action" value="restore"/);
	assert.match((await page("&at=v1")).html, /view=write[^"]*restore=1/);
	assert.equal((await page("", f.cookies.reader)).status, 404);
	// Mina has no unsaved changes, and doesn't see that Kit has.
	assert.doesNotMatch((await page("", f.cookies.coeditor)).html, /Unsaved changes/);

	const comment = { action: "comment", version: "3", name: "Keep the pier" };
	assert.deepEqual(await send(f.cookies.reader, comment), [404, null]);
	assert.equal((await send(f.cookies.admin, comment, { Origin: "https://evil.example.test" }))[0], 403);
	assert.equal((await send(f.cookies.admin, comment, { "Content-Type": "text/plain" }))[0], 415);
	const told = async (who) => (await who.notices()).items.map((n) => n.kind);
	const before = [await told(f.kit), await told(f.mina)];
	assert.deepEqual(await send(f.cookies.coeditor, comment), [303, "comment"]);
	assert.match((await page()).html, /Keep the pier/);
	// Version 3 is Kit's. Mina doesn't hear about her own comment on it, and keeps what she heard before.
	assert.deepEqual([await told(f.kit), await told(f.mina)], before);
	await f.kit.annotate(f.id, { version: 3, name: "" });
	await f.kit.annotate(f.id, { version: 3, name: "Kept the pier" });
	assert.deepEqual(await told(f.mina), ["checkpoint", ...before[1]]);
	assert.deepEqual(await send(f.cookies.coeditor, comment), [303, "comment"]);
	assert.deepEqual(await told(f.mina), ["checkpoint", ...before[1]]);
	assert.deepEqual(await send(f.cookies.admin, { ...comment, name: "x".repeat(101) }), [303, "invalid"]);

	const { head, revision } = await f.kit.draft(f.id);
	const save = { action: "checkpoint", head: String(head), revision: String(revision), key: crypto.randomUUID() };
	assert.deepEqual(await send(f.cookies.admin, { ...save, revision: String(revision - 1) }), [303, "stale"]);
	assert.deepEqual(await send(f.cookies.admin, save), [303, "saved"]);
	assert.deepEqual(await send(f.cookies.admin, save), [303, "saved"], "the same request again");
	const after = await f.kit.draft(f.id);
	assert.deepEqual([after.head, after.headFields.body], [head + 1, bodies.working]);
	({ html } = await page());
	assert.doesNotMatch(html, /Unsaved changes/);

	// Both comment on it at the same moment. Mina still hears about Kit's words, which come first.
	const heard = await told(f.mina);
	let first = () => f.kit.annotate(f.id, { version: after.head, name: "Kit's words" });
	const slow = new Proxy(f.env.DB, {
		get(db, name) {
			if (name !== "batch") return db[name].bind(db);
			return async (statements) => {
				await first?.();
				first = undefined;
				return db.batch(statements);
			};
		},
	});
	const headers = { cookie: f.cookies.coeditor, origin: f.url.origin };
	await memberLifecycle({ ...f.env, DB: slow }, new Request(f.url, { method: "POST", headers })).annotate(
		f.id,
		{ version: after.head, name: "Mina's words" },
	);
	assert.deepEqual(await told(f.mina), ["checkpoint", ...heard]);

	// Somebody else saved since: the two texts are combined in the editor.
	await f.edit(f.kit, "Kit's");
	await memberArticles(f.env, new Request(f.url, { method: "POST", headers: { cookie: f.cookies.admin, origin: f.url.origin } })).save(
		{ title: "Elsewhere", summary: "", topic: "Design", body: "External" },
		{ id: f.id, expected: after.head, key: crypto.randomUUID(), publish: false },
	);
	({ html } = await page());
	assert.match(html, /Combine in the editor/);
	assert.doesNotMatch(html, /value="checkpoint"/);
});

test("a version says who can read it now, and only known notices show", async (t) => {
	const f = await historyFixture();
	t.after(() => f.mf.dispose());
	const article = await fetch(f.url.href + "?view=post&id=" + f.id, {
		headers: { cookie: f.cookies.admin },
	});
	assert.deepEqual(
		[...(await article.text()).matchAll(/>\s*(v\d) · [^<]* · (Published|Draft)\s*</g)].map(([, ...words]) => words.join(" ")),
		["v5 Draft", "v4 Draft", "v3 Published", "v2 Draft", "v1 Draft"],
	);
	const read = async (query) => {
		const response = await fetch(f.url.href + "?view=history&id=" + f.id + query, {
			headers: { cookie: f.cookies.admin, accept: "text/html" },
		});
		assert.equal(response.status, 200, query);
		return response.text();
	};
	const audience = async (at) => {
		const html = await read("&at=" + at);
		const [, line] = html.match(/<p class="line audience">(.*?)<\/p>/s);
		return line
			.replace(/<svg.*?<\/svg>/gs, "")
			.replace(/<span class="topic">.*?<\/span>/, "")
			.trim();
	};
	const nobodyElse = "Only you and co-editors";
	assert.equal(await audience("v3"), "Team only");
	assert.equal(await audience("v4"), nobodyElse);
	assert.equal(await audience("draft"), "Only you");
	await f.db.prepare("UPDATE tp_public_site SET enabled=1").run();
	assert.equal(
		await audience("v3"),
		`<a href="/public/articles/${f.id}">Public</a>`,
	);
	assert.equal(await audience("v4"), nobodyElse);
	assert.equal(await audience("draft"), "Only you");

	assert.match(await read("&notice=saved"), /Saved\./);
	for (const notice of ["toString", "constructor", "__proto__", "none"])
		assert.doesNotMatch(await read("&notice=" + notice), /history-notice/);
});

test("versions that only came from a new co-editor don't hide what is published or compared", async (t) => {
	const f = await historyFixture();
	t.after(() => f.mf.dispose());
	const run = (sql, ...values) => f.db.prepare(sql).bind(...values).run();
	const read = async (query = "") =>
		(
			await fetch(f.url.href + "?view=history&id=" + f.id + query, {
				headers: { cookie: f.cookies.admin },
			})
		).text();
	const names = (html) =>
		[...html.match(/id="historyCompare".*?<\/select>/s)[0].matchAll(/<option[^>]*>([^<]*)/g)].map(
			([, name]) => name.trim(),
		);
	const live = (html) => html.match(/Version (\d)<\/span>(?:(?!Version).)*?<span class="live">/s)?.[1];
	assert.equal(live(await read()), "3");
	// The version before it, and not what is unsaved, says what a version changed.
	const compared = await read("&at=v5&mode=changes");
	assert.deepEqual(names(compared), [
		"Unsaved changes · not saved yet",
		"Previous version · version 4",
		"Published version · version 3",
		"Test the second proof · version 2",
		"Add the first map proof · version 1",
	]);
	assert.match(compared, /<option value="v4" selected/);

	// Before release 0.18 a new co-editor made a version with the same text, which can be the published one.
	await run("UPDATE tp_repositories SET switched=0");
	await run("INSERT INTO tp_sharing VALUES(?,5,?,?,1)", f.id, f.ids.owner, f.ids.reader);
	await run("UPDATE tp_posts SET published=6");
	const unsaved = await read();
	assert.equal(live(unsaved), "5");
	assert.match(unsaved, /mode=changes[^>]*>.*?Changes/s);
	assert.match(await read("&mode=changes"), /Previous version|Published version · version 5/);
	assert.match(await read("&at=v5"), /Team only/);
	assert.match(await read("&compare=published"), /aria-current="true"[^>]*>(?:(?!<\/a>).)*Changes/s);

	// Unsaved changes of a post that isn't published are not its published version.
	await run("UPDATE tp_posts SET published=NULL");
	assert.deepEqual(
		names(await read("&at=v5&mode=changes")).filter((name) => /Published|not saved/.test(name)),
		["Unsaved changes · not saved yet"],
	);
});

test("the full timeline stays open after a comment, and a Save that is still checked says so until it ends", async (t) => {
	const f = await historyFixture();
	t.after(() => f.mf.dispose());
	const headers = { cookie: f.cookies.admin, origin: f.url.origin };
	const read = async (query) =>
		(await fetch(f.url.href + "?view=history&id=" + f.id + query, { headers })).text();
	for (const [query, layout] of [
		["&at=v4&comment=1", null],
		["&at=v4&comment=1&layout=rows", "rows"],
	]) {
		const [, action] = (await read(query)).match(/<form class="edit-comment"[^>]*action="([^"]*)"/);
		const answer = await fetch(new URL(action.replaceAll("&amp;", "&"), f.url), {
			method: "POST",
			headers,
			body: new URLSearchParams({ action: "comment", version: "4", name: "Keep the pier", notes: "" }),
			redirect: "manual",
		});
		const { searchParams } = new URL(answer.headers.get("location"), f.url);
		assert.deepEqual(
			["layout", "at", "notice"].map((name) => searchParams.get(name)),
			[layout, "v4", "comment"],
		);
	}

	await f.db
		.prepare(
			`INSERT INTO tp_pending(post,operation,kind,member,client,request_key,digest,version,live,recorded,
 title,summary,topic,body,assets,name,notes,lease,leased) VALUES(?,'o','import',?,'','k','',6,0,0,'T','','','B','[]','','','l',9e15)`,
		)
		.bind(f.id, f.ids.owner)
		.run();
	assert.match(await read("&notice=checking"), /Checking whether this was saved/);
	await f.db.prepare("DELETE FROM tp_pending").run();
	assert.doesNotMatch(await read("&notice=checking"), /history-notice/);
});

test("the editors of a draft learn that the post is one, and nobody else does", async (t) => {
	const { mf, url, env, id, ids, cookies, kit } = await historyFixture();
	t.after(() => mf.dispose());
	const open = async (query, cookie, accept = "text/html") => {
		const response = await mf.dispatchFetch(new URL("/?view=post&id=" + query, url), {
			headers: { cookie, accept },
		});
		const html = await response.text();
		return {
			status: response.status,
			title: html.match(/<title>(.*?) · /)?.[1],
			html,
			inside: html.match(/<section class="empty-list"[\s\S]*?<\/section>/)?.[0],
		};
	};
	await kit.withdraw(id, { published: 3 });
	const missing = await open("missing", cookies.admin);
	assert.equal(missing.title, "Not available");
	for (const cookie of [cookies.admin, cookies.coeditor]) {
		const draft = await open(id, cookie);
		assert.equal(draft.status, 404);
		assert.equal(draft.title, "This post is a draft");
		assert.match(draft.inside, new RegExp(`href="/\\?view=write&amp;id=${id}"`));
		assert.equal((await open(id + "&revision=99", cookie)).inside, missing.inside);
		assert.equal((await open(id, cookie, "*/*")).html, "");
		assert.equal((await open(id + "&revision=2", cookie)).status, 200);
	}
	assert.equal((await open(id, cookies.reader)).inside, missing.inside);
	// Nor does somebody who was a co-editor.
	const owned = memberArticles(
		env,
		new Request(url, { method: "POST", headers: { cookie: cookies.admin, origin: url.origin } }),
	);
	const { sharing } = await owned.editors(id);
	await owned.share(id, ids.coeditor, false, sharing);
	assert.equal((await open(id, cookies.coeditor)).inside, missing.inside);
	// A post that was never saved is a draft as well.
	const { id: fresh } = await kit.sync(undefined, {
		revision: 0,
		fields: article("Not saved yet"),
		key: crypto.randomUUID(),
	});
	assert.equal((await open(fresh, cookies.admin)).title, "This post is a draft");
	assert.equal((await open(fresh, cookies.reader)).inside, missing.inside);
	// The editor opens it for co-editors only after the first Save.
	await owned.share(fresh, ids.reader, true, 0);
	assert.equal((await open(fresh, cookies.reader)).inside, missing.inside);
});
