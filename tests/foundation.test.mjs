import test from "node:test";
import assert from "node:assert/strict";
import { worker, migrate, seed } from "../scripts/local.mjs";
import { fakeDelivery } from "../examples/local/bindings.ts";
import { handle } from "../packages/zudo-team-posts/dist/server.js";

test("anonymous requests never perform a member lookup", async () => {
	let queried = false;
	const response = await handle(
		new Request("http://localhost"),
		{
			DB: {
				prepare() {
					queried = true;
				},
			},
		},
		"home",
	);
	assert.equal(response.status, 401);
	assert.equal(queried, false);
});
test("mail and Slack are isolated in-memory sinks", async () => {
	const { messages, sinks } = fakeDelivery();
	await sinks.mail("local invite");
	await sinks.slack("synthetic summary");
	assert.deepEqual(
		messages.map((x) => x.channel),
		["mail", "slack"],
	);
	assert.equal(fakeDelivery().messages.length, 0);
});
test("packaged Worker serves session-sensitive HTML with local D1 and private R2", async (t) => {
	const mf = worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	const media = await mf.getR2Bucket("MEDIA");
	await media.put("draft.txt", "Synthetic secret");
	const url = await mf.ready;
	async function request(path, status, token) {
		const res = await fetch(new URL(path, url), {
			headers: token ? { Cookie: "preview=" + token } : {},
		});
		assert.equal(res.status, status, path);
		if (path === "/" || path === "/ready")
			assert.equal(res.headers.get("cache-control"), "private, no-store");
		return res.text();
	}
	await request("/ready", 503);
	await migrate(db);
	await migrate(db);
	assert.equal(await request("/ready", 204), "");
	assert.equal(await request("/", 401), "");
	await request("/draft.txt", 404);
	const token = await seed(db, "Yuki Mori");
	const html = await request("/", 200, token);
	assert.match(html, /<h1>Welcome, Yuki Mori<\/h1>/);
	assert.doesNotMatch(html, /<script/);
	assert.match(await request("/team.css", 200), /\.flex\s*\{/);
	assert.equal(await request("/", 401), "");
	await db.prepare("UPDATE preview_sessions SET expires=0").run();
	await request("/", 401, token);
	await migrate(db, true);
	await request("/ready", 503);
	await migrate(db);
	await request("/", 401, token);
	await db.prepare("UPDATE tp_migrations SET checksum='changed'").run();
	await assert.rejects(migrate(db), /checksum mismatch/);
});
