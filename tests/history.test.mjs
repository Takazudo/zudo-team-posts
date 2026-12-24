import assert from "node:assert/strict";
import test from "node:test";
import { compareFields } from "../packages/zudo-team-posts/dist/history.js";
import { memberArticles } from "../packages/zudo-team-posts/dist/server.js";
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

test("history restore enforces POST, origin, revision and editing rights", async (t) => {
	const f = await historyFixture();
	t.after(() => f.mf.dispose());
	const base = f.url.href + "?view=history&id=" + f.id;
	const send = (cookie, values, headers = {}) =>
		fetch(base, {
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
	const before = await f.kit.draft(f.id);
	const stale = await send(f.cookies.admin, {
		action: "restore",
		at: "v1",
		revision: String(before.revision - 1),
		key: crypto.randomUUID(),
	});
	assert.equal(stale.status, 303);
	assert.match(stale.headers.get("location"), /notice=stale$/);
	assert.deepEqual(await f.kit.draft(f.id), before);
	assert.equal(
		(
			await send(
				f.cookies.admin,
				{ action: "restore", at: "v1" },
				{
					"Content-Type": "text/plain",
				},
			)
		).status,
		415,
	);
	assert.equal(
		(
			await send(f.cookies.admin, {
				action: "restore",
				at: "draft",
				revision: String(before.revision),
				key: crypto.randomUUID(),
			})
		).status,
		400,
	);
	const denied = await send(f.cookies.reader, {
		action: "restore",
		at: "v1",
		revision: String(before.revision),
		key: crypto.randomUUID(),
	});
	assert.equal(denied.status, 404);
	assert.equal(
		(await fetch(base, { headers: { Cookie: f.cookies.reader } })).status,
		404,
	);
	const missing = await send(f.cookies.admin, {
		action: "restore",
		at: "v1",
		key: crypto.randomUUID(),
	});
	assert.equal(missing.status, 303);
	assert.match(missing.headers.get("location"), /notice=unrestorable$/);
	const key = crypto.randomUUID();
	const values = {
		action: "restore",
		at: "v1",
		revision: String(before.revision),
		key,
	};
	const done = await send(f.cookies.admin, values);
	assert.match(done.headers.get("location"), /notice=restored$/);
	// A lost acknowledgement retried with the same key performs no second restore.
	const retry = await send(f.cookies.admin, values);
	assert.match(retry.headers.get("location"), /notice=restored$/);
	const after = await f.kit.draft(f.id);
	assert.equal(after.revision, before.revision + 1);
	assert.equal(after.fields.body, bodies.first);
	assert.equal(after.published, before.published);
	const page = await (
		await fetch(base + "&filter=all", { headers: { Cookie: f.cookies.admin } })
	).text();
	assert.match(page, /Restored “Add the first map proof”/);
	// A version recorded outside this draft must be reconciled in the editor before saving.
	const request = new Request(f.url, {
		method: "POST",
		headers: { cookie: f.cookies.admin, origin: f.url.origin },
	});
	await memberArticles(f.env, request).save(
		{ title: "Elsewhere", summary: "", topic: "Design", body: "External" },
		{
			id: f.id,
			expected: after.head,
			key: crypto.randomUUID(),
			publish: false,
		},
	);
	const held = await f.kit.draft(f.id);
	assert.notEqual(held.base, held.head);
	const behind = await (
		await fetch(base, { headers: { Cookie: f.cookies.admin } })
	).text();
	assert.match(behind, /Reconcile in editor/);
	assert.doesNotMatch(behind, /confirm=save/);
	assert.doesNotMatch(
		await (
			await fetch(base + "&confirm=save", {
				headers: { Cookie: f.cookies.admin },
			})
		).text(),
		/id="save-title"/,
	);
});

test("a version says who can read it now, and only known notices show", async (t) => {
	const f = await historyFixture();
	t.after(() => f.mf.dispose());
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
	assert.equal(await audience("v4"), "Team only");
	assert.equal(await audience("v3"), nobodyElse);
	assert.equal(await audience("draft"), nobodyElse);
	await f.db.prepare("UPDATE tp_public_site SET enabled=1").run();
	assert.equal(
		await audience("v4"),
		`<a href="/public/articles/${f.id}">Public</a>`,
	);
	assert.equal(await audience("v3"), nobodyElse);
	assert.equal(await audience("draft"), nobodyElse);

	assert.match(await read("&notice=saved"), /Checkpoint saved\./);
	for (const notice of ["toString", "constructor", "__proto__", "none"])
		assert.doesNotMatch(await read("&notice=" + notice), /history-notice/);
});
