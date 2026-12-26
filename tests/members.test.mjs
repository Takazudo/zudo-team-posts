import assert from "node:assert/strict";
import test from "node:test";
import { agentClients, studioPals } from "../scripts/fixtures/studio-pals.mjs";
import { migrate, post, worker } from "../scripts/local.mjs";

test("an administrator restores revoked access as a plain member", async (t) => {
	const mf = await worker(false, undefined, agentClients);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const { cookies, ids } = await studioPals(mf);
	const { admin, member } = cookies;
	const url = await mf.ready;
	const get = (path, cookie = "") =>
		fetch(new URL(path, url), {
			redirect: "manual",
			headers: { Cookie: cookie, Accept: "text/html" },
		});
	const role = () =>
		db
			.prepare("SELECT role FROM tp_members WHERE id=?")
			.bind(ids.member)
			.first("role");
	const change = (action, cookie = admin, id = ids.member) =>
		post(mf, { action, id }, cookie);

	assert.equal((await change("admin")).status, 303);
	const list = await (await get("/account", admin)).text();
	for (const action of ["revoked", "member"])
		assert.ok(list.includes(`commandfor="${action}-${ids.member}"`), action);
	assert.doesNotMatch(list, /ren@example\.test/);

	const connections = () =>
		db
			.prepare("SELECT count(*) n FROM tp_connections WHERE member=?")
			.bind(ids.member)
			.first("n");
	await db
		.prepare(
			"INSERT INTO tp_connections(id,member,client,redirect,resource,scopes,challenge,token_digest,expires) VALUES('c1',?,'fixture-mcp','','','','','digest',unixepoch()+600)",
		)
		.bind(ids.member)
		.run();
	assert.equal(await connections(), 1);
	const posts = () =>
		db
			.prepare("SELECT count(*) n FROM tp_posts WHERE owner=?")
			.bind(ids.member)
			.first("n");
	const before = await posts();
	const byline = async () => {
		const feed = await (await get("/?view=feed&q=Mina", cookies.editor)).text();
		assert.match(feed, /class="credit"/);
		return feed.includes(`href="/?view=profile&amp;id=${ids.member}"`);
	};
	assert.equal(await byline(), true);
	const revoked = await change("revoked");
	assert.equal(await byline(), false, "a revoked member has no profile");
	assert.equal(revoked.status, 303);
	const former = revoked.headers.get("location");
	assert.equal(former, "/account?section=revoked#members");
	assert.equal((await get("/", member)).status, 200, "the public feed");
	assert.match(await (await get("/", member)).text(), /data-reader="guest"/);
	const page = await (await get(former, admin)).text();
	assert.match(page, /mina@example\.test/);
	assert.match(page, /ren@example\.test/);
	assert.ok(page.includes(`commandfor="restore-${ids.member}"`));

	// Only administrators see the list or change anything on it.
	const other = cookies.editor;
	assert.equal((await change("restore", other)).status, 403);
	assert.equal((await change("restore", member)).status, 401);
	assert.doesNotMatch(
		await (await get(former, other)).text(),
		/mina@example\.test|ren@example\.test/,
	);
	// No role change brings somebody back, only restoring does.
	for (const action of ["member", "admin"])
		assert.equal((await change(action)).status, 409, action);
	assert.equal(await role(), "revoked");
	assert.equal((await change("restore", admin, ids.admin)).status, 409);

	assert.equal((await change("restore")).status, 303);
	assert.equal(await role(), "member", "not an administrator again");
	assert.equal((await change("restore")).status, 409);
	assert.match(await (await get("/", member)).text(), /data-reader="guest"/);
	assert.equal(await connections(), 0);
	assert.equal(await posts(), before);
	const { results } = await db
		.prepare("SELECT actor,event FROM tp_audit WHERE subject=? ORDER BY id")
		.bind(ids.member)
		.all();
	assert.deepEqual(results.slice(-3), [
		{ actor: ids.admin, event: "admin" },
		{ actor: ids.admin, event: "revoked" },
		{ actor: ids.admin, event: "member" },
	]);

	await post(mf, { action: "request", email: "mina@example.test" });
	const again = await post(mf, {
		action: "verify",
		code: mf.messages.at(-1).code,
	});
	assert.equal(again.status, 303);
	const fresh = again.headers.get("set-cookie").split(";")[0];
	assert.doesNotMatch(
		await (await get("/", fresh)).text(),
		/data-reader="guest"/,
	);
	// The last administrator can still not be removed.
	assert.equal((await change("revoked", admin, ids.admin)).status, 409);
});

test("a name shows something and leaves the text around it alone", async (t) => {
	const mf = await worker(false, undefined, agentClients);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const { cookies, ids } = await studioPals(mf);
	const url = await mf.ready;
	const rename = (name, intro = "") =>
		post(mf, { action: "profile", name, intro }, cookies.member);
	const collect = (name) =>
		fetch(new URL("/?view=profile&id=" + ids.member, url), {
			method: "POST",
			redirect: "manual",
			headers: { Cookie: cookies.member, Origin: url.origin },
			body: new URLSearchParams({ action: "create", name }),
		});
	const stored = () =>
		db.prepare("SELECT name FROM user WHERE id=?").bind(ids.member).first("name");
	for (const [name, what] of [
		["\u200b", "a space without width"],
		["\u200d\ufe0f", "a joiner and a variant mark"],
		["\u3164", "a Hangul filler"],
		["\u2800", "an empty Braille cell"],
		["\u0301", "an accent without a letter"],
		["Mina\u202eotaS", "text turned around"],
		["Mina\u2067", "an open direction"],
		["Mina\u0007", "a bell"],
		["Mina\u2028Sato", "a line break"],
	]) {
		const refused = await rename(name);
		assert.equal(refused.status, 400, what);
		assert.match(await refused.text(), /Choose another display name/, what);
		assert.equal((await collect(name)).status, 400, what);
	}
	assert.equal(await stored(), "Mina Sato");
	// What was typed beside a refused name stays in the form.
	assert.match(
		await (await rename("Former member", "Draws <maps>")).text(),
		/name="name"[^>]*value="Former member"[\s\S]*maxlength="400">Draws &lt;maps&gt;<\/textarea>/,
	);
	for (const [name, letter] of [
		["\u0639\u0644\u06cc\u200c\u0631\u0636\u0627", "\u0639"],
		["\u0915\u094d\u200d\u0937", "\u0915"],
		["\ud83d\udc69\u200d\ud83d\udcbb", "\ud83d\udc69\u200d\ud83d\udcbb"],
		["e\u0301lan", "e\u0301"],
		["佐藤\u3000美奈", "佐"],
		["\u{20bb7}田", "\u{20bb7}"],
	]) {
		assert.equal((await rename(name)).status, 303, name);
		assert.equal(await stored(), name);
		assert.equal((await collect(name)).status, 303, name);
		const page = await fetch(new URL("/account", url), {
			headers: { Cookie: cookies.member },
		});
		const portrait = /class="portrait"[^>]*>([^<]+)</.exec(await page.text());
		assert.ok(portrait?.[1].startsWith(letter), name);
	}
	// A name from earlier versions doesn't stop its owner from changing the rest.
	await db
		.prepare("UPDATE user SET name=? WHERE id=?")
		.bind("\u202eatoS", ids.member)
		.run();
	assert.equal((await rename("\u202eatoS", "New here")).status, 303);
	assert.equal((await rename("\u202eother")).status, 400);
	// The field counts a line break as one character, a form sends two.
	const introduction = "Maps.\n".repeat(66) + "Ink.";
	assert.equal(introduction.length, 400);
	assert.equal((await rename("Mina Sato", introduction.replaceAll("\n", "\r\n"))).status, 303);
	assert.equal(
		await db.prepare("SELECT introduction FROM tp_members WHERE id=?").bind(ids.member).first("introduction"),
		introduction,
	);
	assert.equal((await rename("Mina Sato", introduction + "!")).status, 400);
});
