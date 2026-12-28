import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { migrate, post, seed, worker } from "../scripts/local.mjs";

const hash = (code) =>
	"'sha256-" + createHash("sha256").update(code).digest("base64") + "'";

// Only this dialog shows members an address, and only their own.
const withoutOwnAddress = (page) =>
	page.replace(/<dialog id="leave-dialog"[\s\S]*?<\/dialog>/, "");

test("every member page and refusal has the same frame and only allowed scripts", async (t) => {
	const mf = await worker(false);
	t.after(() => mf.dispose());
	await migrate(await mf.getD1Database("DB"));
	await (await mf.getD1Database("DB")).prepare("INSERT INTO tp_ai_identity VALUES(1,1,1)").run();
	const admin = await seed(mf, "Synthetic Admin");
	await post(mf, { action: "invite", email: "member@example.test" }, admin);
	const joined = await post(mf, {
		action: "verify",
		code: mf.messages.at(-1).code,
	});
	const member = joined.headers.get("set-cookie").split(";")[0];
	await post(mf, { action: "profile", name: "Kit Sol" }, member);
	const { origin } = await mf.ready;
	const get = (path, cookie) =>
		mf.dispatchFetch(origin + path, {
			headers: { cookie, accept: "text/html" },
			redirect: "manual",
		});
	for (const [path, status, current] of [
		["/", 200, "Team feed"],
		["/account", 200, "Your account"],
		["/connections", 200, "Your account"],
		["/connections?manage=missing", 404, "Your account"],
		["/?view=settings", 200, "Your account"],
		["/?view=assets", 200, "AI companions"],
		["/?view=write", 200],
		["/?view=notifications", 200],
		["/?view=collection&id=missing", 404],
		["/?view=post&id=missing", 404],
		["/?view=nope", 404],
		["/?view=", 404],
	]) {
		const page = await get(path, member);
		assert.equal(page.status, status, path);
		const html = await page.text();
		for (const [part, count] of [
			['class="rail"', 1],
			['data-zfb-transition-persist="tp-header:', 1],
			['<input name="q" aria-label="Search posts"', 1],
			['<main id="content"', 1],
			["<main", 1],
		])
			assert.equal(html.split(part).length - 1, count, path + " " + part);
		const marked = [
			...html.matchAll(/<a [^>]*aria-current="page"[^>]*>(.*?)<\/a>/gs),
		].map((m) => m[1].replace(/<[^>]*>/g, ""));
		if (current)
			assert.ok(
				marked.some((name) => name.includes(current)),
				path + " marks " + marked,
			);
		assert.doesNotMatch(withoutOwnAddress(html), /member@example\.test/, path);

		const policy = page.headers.get("content-security-policy");
		assert.match(policy, /default-src 'none'/, path);
		assert.match(policy, /frame-ancestors 'none'/, path);
		assert.doesNotMatch(policy, /script-src[^;]*unsafe|unsafe-eval/, path);
		for (const [, attributes, code] of html.matchAll(
			/<script([^>]*)>(.*?)<\/script>/gs,
		)) {
			const integrity = attributes.match(/integrity="([^"]+)"/);
			assert.ok(
				policy.includes(integrity ? `'${integrity[1]}'` : hash(code)),
				path + " " + attributes,
			);
		}
	}
	// A form about something that has just gone answers in the frame as well.
	const gone = await mf.dispatchFetch(origin + "/?view=feed", {
		method: "POST",
		headers: { cookie: member, origin, accept: "text/html" },
		body: new URLSearchParams({ action: "star", id: "missing" }),
		redirect: "manual",
	});
	assert.equal(gone.status, 404);
	assert.match(await gone.text(), /class="rail"[\s\S]*Not available/);
	// Access can be reviewed and revoked even when the frame has no data.
	const db = await mf.getD1Database("DB");
	const { id } = await db
		.prepare("SELECT id FROM tp_members WHERE role='member'")
		.first();
	await db
		.prepare(
			"INSERT INTO tp_connections(id,member,client,redirect,resource,scopes,challenge,token_digest,expires,ends) VALUES('kept',?1,'client-x','https://client.example.test/cb','https://team.example.test/api/mcp','read','','kept',?2,?2)",
		)
		.bind(id, Date.now() + 60000)
		.run();
	await db.prepare("ALTER TABLE tp_collections RENAME TO tp_away").run();
	const listed = await get("/connections", member);
	assert.equal(listed.status, 200);
	const plain = await listed.text();
	assert.match(plain, /manage=kept/);
	assert.doesNotMatch(plain, /class="rail"/);
	assert.match(
		listed.headers.get("content-security-policy"),
		/^default-src 'none'/,
	);
	const revoked = await mf.dispatchFetch(origin + "/connections?manage=kept", {
		method: "POST",
		headers: { cookie: member, origin },
		body: new URLSearchParams({ confirm: "kept" }),
	});
	assert.equal(revoked.status, 200);
	assert.match(await revoked.text(), /Access revoked/);
	assert.equal(
		await db.prepare("SELECT id FROM tp_connections").first(),
		null,
	);
	const account = await (
		await get("/account?already=1&back=%2F%3Fview%3Ddrafts", member)
	).text();
	assert.doesNotMatch(account, /class="rail"/);
	assert.match(account, /You are already signed in as .*href="\/\?view=drafts"/);
	await db.prepare("ALTER TABLE tp_away RENAME TO tp_collections").run();
	// Consent and sign-in stand alone.
	assert.doesNotMatch(await (await get("/account", "")).text(), /class="rail"/);
});
