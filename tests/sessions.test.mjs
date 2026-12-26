import assert from "node:assert/strict";
import test from "node:test";
import { migrate, post, seed, worker } from "../scripts/local.mjs";

const day = 86400;
const month = 30 * day;
const mina = "mina@example.test";
const cookieOf = (response) => response.headers.getSetCookie()[0].split(";")[0];

async function site(t) {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const { origin } = await mf.ready;
	const kit = await seed(mf, "Kit Vale");
	const get = (path, cookie) =>
		fetch(origin + path, { headers: { cookie }, redirect: "manual" });
	const enter = async (send, cookie) => {
		// Codes for one address are a minute apart; age the ones already sent.
		await db.prepare("UPDATE tp_codes SET expires=expires-61").run();
		await send();
		const { code } = mf.messages.at(-1);
		return cookieOf(await post(mf, { action: "verify", code }, cookie));
	};
	return {
		mf,
		db,
		kit,
		get,
		/** One more session, as in another browser, or with `cookie` in the same one. */
		signIn: (email, cookie) =>
			enter(() => post(mf, { action: "request", email }), cookie),
		join: (email) => enter(() => post(mf, { action: "invite", email }, kit)),
		signedIn: async (cookie) => (await get("/", cookie)).status === 200,
		endIn: (seconds) =>
			db
				.prepare("UPDATE session SET expiresAt=?")
				.bind(new Date(Date.now() + seconds * 1000).toISOString())
				.run(),
		async lasts(expected) {
			const { left } = await db
				.prepare(
					"SELECT (julianday(expiresAt)-julianday('now'))*86400 AS left FROM session",
				)
				.first();
			assert.ok(Math.abs(left - expected) < 60, `${left} is not ${expected}`);
		},
	};
}
const renewed = (response, cookie) => {
	const [set, ...more] = response.headers.getSetCookie();
	assert.deepEqual(more, []);
	assert.equal(set.split(";")[0], cookie);
	assert.match(set, /; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Lax$/);
};

test("a session lasts until 30 days after the last visit", async (t) => {
	const s = await site(t);
	await s.lasts(month);

	// Nothing is written and no cookie is sent on the same day.
	await s.endIn(month - day + 90);
	const early = await s.get("/", s.kit);
	assert.equal(early.status, 200);
	assert.deepEqual(early.headers.getSetCookie(), []);
	await s.lasts(month - day + 90);

	for (const [name, visit] of [
		["a page", () => s.get("/", s.kit)],
		["the editor", () => s.get("/?view=write", s.kit)],
		["another module's page", () => s.get("/connections", s.kit)],
		["a form", () => post(s.mf, { action: "profile", name: "Kit" }, s.kit)],
	])
		await t.test(name, async () => {
			await s.endIn(month - day - 90);
			renewed(await visit(), s.kit);
			await s.lasts(month);
		});

	// From before the update, when a session lasted eight hours.
	await s.endIn(600);
	renewed(await s.get("/", s.kit), s.kit);
	await s.lasts(month);

	await s.endIn(-1);
	const late = await s.get("/", s.kit);
	assert.equal(late.status, 401);
	assert.deepEqual(late.headers.getSetCookie(), []);
});

test("a session is made longer only when the browser learns of it", async (t) => {
	const s = await site(t);
	const { origin } = await s.mf.ready;
	for (const path of ["/", "/account", "/connections"]) {
		await s.endIn(600);
		const head = await fetch(origin + path, {
			method: "HEAD",
			headers: { cookie: s.kit },
		});
		assert.equal(head.status, 200);
		await s.lasts(head.headers.has("set-cookie") ? month : 600);
	}

	// The storage is full, or a limit of the day is reached.
	await s.endIn(600);
	await s.db
		.prepare(
			"CREATE TRIGGER full BEFORE UPDATE ON session BEGIN SELECT RAISE(ABORT,'full'); END",
		)
		.run();
	const read = await s.get("/", s.kit);
	assert.equal(read.status, 200);
	assert.deepEqual(read.headers.getSetCookie(), []);
	await s.db.prepare("DROP TRIGGER full").run();
	renewed(await s.get("/", s.kit), s.kit);
});

test("signing out is not undone by a renewal", async (t) => {
	const s = await site(t);
	await s.endIn(600);
	const out = await post(s.mf, { action: "logout" }, s.kit);
	assert.equal(out.status, 303);
	for (const set of out.headers.getSetCookie()) assert.match(set, /Max-Age=0/);
	assert.equal(await s.signedIn(s.kit), false);

	// Another tab signs out just while this page renews the session.
	const again = await s.signIn("admin@example.test");
	await s.endIn(600);
	await s.db
		.prepare(
			"CREATE TRIGGER gone BEFORE UPDATE ON session BEGIN DELETE FROM session WHERE id=OLD.id; END",
		)
		.run();
	const answer = await s.get("/", again);
	assert.equal(answer.status, 401);
	assert.deepEqual(answer.headers.getSetCookie(), []);
});

test("signing in again in the same browser leaves no other session behind", async (t) => {
	const s = await site(t);
	const phone = await s.signIn("admin@example.test");
	const here = await s.signIn("admin@example.test", s.kit);
	assert.equal(await s.signedIn(s.kit), false);
	assert.equal(await s.signedIn(phone), true);
	assert.match(
		await (await s.get("/account", here)).text(),
		/You are signed in here and in 1 other browser\./,
	);
});

test("a member signs out everywhere else", async (t) => {
	const s = await site(t);
	const here = await s.join(mina);
	const page = async () => (await s.get("/account", here)).text();
	assert.match(await page(), /You are signed in only here, until 30 days after/);
	assert.doesNotMatch(await page(), /Sign out everywhere else/);

	const phone = await s.signIn(mina);
	assert.match(await page(), /You are signed in here and in 1 other browser\./);
	const office = await s.signIn(mina);
	assert.match(await page(), /You are signed in here and in 2 other browsers\./);
	assert.match(await page(), /Sign out everywhere else/);

	assert.equal((await post(s.mf, { action: "logout-elsewhere" })).status, 401);
	assert.equal(await s.signedIn(phone), true);
	const done = await post(s.mf, { action: "logout-elsewhere" }, here);
	assert.equal(done.status, 303);
	assert.equal(done.headers.get("location"), "/account#sign-in");
	assert.equal(await s.signedIn(here), true);
	assert.equal(await s.signedIn(phone), false);
	assert.equal(await s.signedIn(office), false);
	assert.equal(await s.signedIn(s.kit), true);
	assert.match(await page(), /You are signed in only here/);
});
