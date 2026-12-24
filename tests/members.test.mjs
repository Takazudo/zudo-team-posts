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
	const revoked = await change("revoked");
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
