import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { worker, seed, migrate, post } from "../scripts/local.mjs";

async function fixture(t, mail) {
	const mf = await worker(false, mail);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const admin = await seed(mf, "Rin Mori");
	const email = "min@example.test";
	const send = (action, fields = {}, cookie = admin) =>
		post(mf, { action, ...fields }, cookie);
	const get = async (cookie = admin, query = "") =>
		(
			await fetch(
				new URL("/account?section=invitations" + query, await mf.ready),
				{ headers: { Cookie: cookie } },
			)
		).text();
	const sql = (q) => db.prepare(q);
	const invite = () => send("invite", { email: " Min@Example.test " });
	const latest = () =>
		sql("SELECT * FROM tp_invitations WHERE email='min@example.test'").first();
	const down = () =>
		db.batch([
			...readFileSync(
				"packages/zudo-team-posts/migrations/0007.down.sql",
				"utf8",
			)
				.split("\n-- next\n")
				.map((q) => sql(q)),
			sql("DELETE FROM tp_migrations WHERE id='0007'"),
		]);
	return { mf, admin, email, db, send, get, sql, invite, latest, down };
}
test("generation changes only once and cancellation cannot enroll or revive on rollback", async (t) => {
	const { mf, email, send, get, sql, invite, latest, down, db } =
		await fixture(t);
	assert.equal((await invite()).status, 303);
	const { id } = await latest();
	const old = mf.messages.at(-1).code;
	assert.ok((await get()).includes(email));
	assert.ok(!(await get("")).includes(email));
	assert.ok(!(await get(undefined, "&status=expired")).includes(email));
	assert.equal((await send("resend", { id })).status, 409);
	await sql("UPDATE tp_invitations SET issued=issued-61").run();
	const attempts = await Promise.all([
		send("resend", { id }),
		send("resend", { id }),
	]);
	assert.deepEqual(attempts.map((r) => r.status).sort(), [303, 409]);
	assert.equal((await send("verify", { code: old }, "")).status, 400);
	assert.equal((await send("cancel", { id })).status, 409);
	const next = await latest();
	assert.notEqual(next.id, id);
	assert.equal((await send("cancel", { id: next.id })).status, 303);
	assert.equal((await invite()).status, 409);
	assert.match(await get(), /Cancelled/);
	await down();
	assert.equal(
		await sql("SELECT count(*) FROM tp_codes WHERE kind='invite'").first(
			"count(*)",
		),
		0,
	);
	await migrate(db);
	assert.equal(
		(await send("verify", { code: mf.messages.at(-1).code }, "")).status,
		400,
	);
	assert.equal(await sql("SELECT count(*) FROM user").first("count(*)"), 1);
});

test("legacy overlapping codes keep original expiry and either can complete one enrollment", async (t) => {
	const { mf, send, invite, latest, down, sql, db, email, get } =
		await fixture(t);
	await down();
	assert.equal((await fetch(new URL("/ready", await mf.ready))).status, 503);
	// Seed the previous schema directly, without relying on a new runtime to write to an old ledger.
	const codes = [
		crypto.randomUUID(),
		crypto.randomUUID(),
		crypto.randomUUID(),
	].map((x) => x.replaceAll("-", ""));
	for (const [index, code] of codes.entries()) {
		const digest = Buffer.from(
			await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code)),
		).toString("hex");
		await sql(
			"INSERT INTO tp_codes SELECT ?,?,'invite',id,unixepoch()+?,NULL FROM tp_members WHERE role='admin'",
		)
			.bind(digest, email, index * 300)
			.run();
	}
	const before = await sql(
		"SELECT digest,expires FROM tp_codes WHERE kind='invite' ORDER BY digest",
	).all();
	await migrate(db);
	assert.deepEqual(
		(
			await sql(
				"SELECT digest,expires FROM tp_codes WHERE kind='invite' ORDER BY digest",
			).all()
		).results,
		before.results,
	);
	assert.equal((await latest()).handoff, "unknown");
	assert.equal((await invite()).status, 409);
	assert.equal((await send("verify", { code: codes[0] }, "")).status, 400);
	const join = await send("verify", { code: codes[1] }, "");
	assert.equal(join.status, 303);
	const member = join.headers.get("set-cookie").split(";")[0];
	assert.equal((await send("verify", { code: codes[2] }, "")).status, 400);
	assert.ok((await latest()).accepted);
	assert.match(await get(), /inv-status accepted/);
	assert.doesNotMatch(
		await get(member),
		/inv-status|Manage members|min@example/,
	);
	const id = (await latest()).id;
	assert.equal((await send("cancel", { id }, member)).status, 403);
	assert.equal((await send("resend", { id }, member)).status, 403);
	for (const address of [email, "admin@example.test"]) {
		const duplicate = await send("invite", { email: address });
		assert.equal(duplicate.status, 409);
		assert.ok(!(await duplicate.text()).includes(address));
	}
	await down();
	await migrate(db);
	assert.equal((await send("verify", { code: codes[1] }, "")).status, 400);
	assert.equal(
		await sql(
			"SELECT role FROM user JOIN tp_members USING(id) WHERE email='min@example.test'",
		).first("role"),
		"member",
	);
});
test("redeem, cancel and resend compete for a single transition", async (t) => {
	const { mf, send, invite, latest, sql } = await fixture(t);
	await invite();
	const { id } = await latest();
	const code = mf.messages.at(-1).code;
	await sql("UPDATE tp_invitations SET issued=issued-60").run();
	const [join, cancel, resend] = await Promise.all([
		send("verify", { code }, ""),
		send("cancel", { id }),
		send("resend", { id }),
	]);
	assert.equal(
		[join, cancel, resend].filter((r) => r.status === 303).length,
		1,
	);
	const after = await latest();
	assert.equal(Boolean(after.accepted), join.status === 303);
	assert.equal(Boolean(after.cancelled), cancel.status === 303);
	assert.equal(after.id !== id, resend.status === 303);
	assert.equal(
		await sql("SELECT count(*) FROM user").first("count(*)"),
		join.status === 303 ? 2 : 1,
	);
	assert.equal((await send("verify", { code }, "")).status, 400);
});
test("late provider acceptance cannot change the next handoff", async (t) => {
	const started = Promise.withResolvers(),
		release = Promise.withResolvers();
	let first = true;
	const { send, invite, latest, sql, email, mf } = await fixture(
		t,
		({ email }) => {
			if (email === "admin@example.test") return 204;
			if (!first) return 503;
			first = false;
			started.resolve();
			return release.promise;
		},
	);
	const pending = invite();
	await started.promise;
	try {
		const { id, handoff } = await latest();
		assert.equal(handoff, "unknown");
		await sql("UPDATE tp_invitations SET issued=issued-60").run();
		const result = await send("resend", { id });
		assert.equal(result.status, 503);
		const body = await result.text();
		assert.ok(!body.includes(email) && !body.includes(mf.messages.at(-1).code));
	} finally {
		release.resolve(204);
	}
	assert.equal((await pending).status, 503);
	assert.equal((await latest()).handoff, "failed");
	assert.equal(mf.messages.length, 3);
});
test("expiry, filtering, bounded pages, cleanup and denied mutations", async (t) => {
	const { mf, admin, send, invite, latest, sql, get } = await fixture(t);
	await invite();
	const { id } = await latest();
	const code = mf.messages.at(-1).code;
	await sql(
		"UPDATE tp_invitations SET issued=unixepoch()-900,expires=unixepoch()",
	).run();
	await sql(
		"UPDATE tp_codes SET expires=unixepoch() WHERE kind='invite'",
	).run();
	assert.equal((await send("verify", { code }, "")).status, 400);
	assert.equal((await send("cancel", { id })).status, 409);
	assert.equal((await send("resend", { id })).status, 409);
	assert.match(await get(undefined, "&status=expired"), /inv-status expired/);
	assert.equal((await send("resend", { id, expected: "expired" })).status, 303);
	const next = (await latest()).id;
	const foreign = await fetch(new URL("/account", await mf.ready), {
		method: "POST",
		headers: { Cookie: admin, Origin: "https://other.example.test" },
		body: new URLSearchParams({ action: "cancel", id: next }),
	});
	assert.equal(foreign.status, 403);
	assert.equal((await send("resend", { id: next }, "")).status, 401);
	await sql(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<21)
 INSERT INTO tp_invitations(email,id,issued,expires) SELECT x||'@example.test',lower(hex(randomblob(16))),unixepoch()-1000-x,unixepoch()-100-x FROM n`).run();
	const page = await get(undefined, "&status=bogus&page=-1");
	assert.equal(page.match(/class="inv-item"/g).length, 20);
	assert.ok(!page.includes("bogus"));
	assert.equal(
		(await get(undefined, "&page=2")).match(/class="inv-item"/g).length,
		2,
	);
	await sql(
		"UPDATE tp_invitations SET issued=unixepoch()-2592001 WHERE email='21@example.test'",
	).run();
	await send("invite", { email: "another@example.test" });
	assert.equal(
		await sql(
			"SELECT count(*) FROM tp_invitations WHERE email='21@example.test'",
		).first("count(*)"),
		0,
	);
	await sql("DELETE FROM session").run();
	assert.equal((await send("cancel", { id: next })).status, 401);
	assert.doesNotMatch(await get(), /min@example/);
});

test("demotion fences the issuer, other admins can replace unusable codes", async (t) => {
	const { mf, admin, send, invite, latest, sql, email, get } = await fixture(t);
	await send("invite", { email: "second@example.test" });
	const signup = await send("verify", { code: mf.messages.at(-1).code }, "");
	const other = signup.headers.get("set-cookie").split(";")[0];
	const lookup = (address) =>
		sql("SELECT id FROM user WHERE email=?").bind(address).first("id");
	const second = await lookup("second@example.test");
	assert.equal((await send("admin", { id: second })).status, 303);
	await invite();
	const code = mf.messages.at(-1).code;
	const { id } = await latest();
	await sql("UPDATE tp_invitations SET issued=issued-61").run();
	assert.equal(
		(await send("member", { id: await lookup("admin@example.test") }, other))
			.status,
		303,
	);
	assert.ok(!(await get(admin)).includes(email));
	assert.equal((await send("resend", { id })).status, 403);
	assert.equal((await send("cancel", { id })).status, 403);
	assert.equal((await send("verify", { code }, "")).status, 400);
	assert.equal((await send("resend", { id }, other)).status, 303);
	assert.equal((await latest()).issuer, second);
	assert.equal((await send("verify", { code }, "")).status, 400);
	assert.equal(
		(await send("verify", { code: mf.messages.at(-1).code }, "")).status,
		303,
	);
});

test("readiness rejects missing lifecycle triggers and checksum drift", async (t) => {
	const { mf, sql } = await fixture(t);
	const ready = async () =>
		(await fetch(new URL("/ready", await mf.ready))).status;
	assert.equal(await ready(), 204);
	const checksum = await sql(
		"SELECT checksum FROM tp_migrations WHERE id='0007'",
	).first("checksum");
	await sql("UPDATE tp_migrations SET checksum='wrong' WHERE id='0007'").run();
	assert.equal(await ready(), 503);
	await sql("UPDATE tp_migrations SET checksum=? WHERE id='0007'")
		.bind(checksum)
		.run();
	assert.equal(await ready(), 204);
	await sql("DROP TRIGGER tp_invite_cancel").run();
	assert.equal(await ready(), 503);
});
