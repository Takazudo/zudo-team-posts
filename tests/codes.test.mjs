// Codes by mail: what a guest can learn, how many go out and what is kept.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import test from "node:test";
import { guestCode } from "../packages/zudo-team-posts/dist/auth.js";
import { googleSimulation } from "../scripts/fixtures/google.mjs";
import { migrate, post, seed, worker } from "../scripts/local.mjs";

const cookieOf = (response) =>
	response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");

test("every address gets the same answer after the same time, also from a slow mail service", async (t) => {
	// Only a local installation, which has no strangers, answers without waiting.
	const origin = "https://team.example.test";
	const password = "synthetic local gate passphrase";
	const redirect = "https://client.example.test/callback";
	const slow = 4000;
	let delay = 0;
	const mf = await worker(
		false,
		() => sleep(delay, 204),
		[{ id: "notes", redirect, scopes: ["read"] }],
		undefined,
		{ password, limit: 100 },
		{ BETTER_AUTH_URL: origin },
	);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const people = { kit: "admin", mina: "member", sora: "member", ren: "revoked" };
	const address = (name) => name + "@example.test";
	await db.batch([
		...Object.keys(people).map((name) =>
			db
				.prepare("INSERT INTO user VALUES(?1,?1,?2,1,NULL,datetime('now'),datetime('now'))")
				.bind(name, address(name)),
		),
		db.prepare("INSERT INTO tp_installation VALUES(1,'kit')"),
		...Object.entries(people).map(([name, role]) =>
			db
				.prepare("INSERT INTO tp_members(id,role,changed_by) VALUES(?,?,'kit')")
				.bind(name, role),
		),
		db
			.prepare("INSERT INTO tp_codes VALUES('invitation',?,'invite','kit',unixepoch()+604800,NULL)")
			.bind(address("invited")),
		db.prepare("UPDATE tp_sign_in SET password=1"),
	]);
	const send = (path, values, cookie = "") =>
		mf.dispatchFetch(origin + path, {
			method: "POST",
			redirect: "manual",
			headers: { Origin: origin, Accept: "text/html", Cookie: cookie },
			body: new URLSearchParams(values),
		});
	const pass = cookieOf(await send("/__site-gate", { password }));
	const app =
		"/oauth/authorize?" +
		new URLSearchParams({
			client_id: "notes",
			redirect_uri: redirect,
			resource: origin + "/api/mcp",
			response_type: "code",
			state: "synthetic-state",
			scope: "read",
			code_challenge: "a".repeat(43),
			code_challenge_method: "S256",
		});

	delay = slow;
	// Each place asks for a member of its own, because a code a minute is enough.
	const places = [
		{ member: "kit", path: "/account", action: "request", cookie: pass },
		{ member: "mina", path: "/account", action: "reset-request", cookie: pass },
		{ member: "sora", path: app, action: "request" },
	];
	const answers = await Promise.all(
		places.flatMap(({ member, path, action, cookie }) =>
			[member, "nobody", "ren", "invited", "not an address"].map(
				async (name) => {
					const started = performance.now();
					const response = await send(
						path,
						{ action, email: name.includes(" ") ? name : address(name) },
						cookie,
					);
					const time = performance.now() - started;
					const headers = [...response.headers].filter(
						([key]) => key !== "date",
					);
					return {
						who: `${name}, ${action} on ${path.split("?")[0]}`,
						time,
						answer: JSON.stringify([
							response.status,
							headers,
							await response.text(),
						]),
					};
				},
			),
		),
	);
	for (let place = 0; place < places.length; place++) {
		const group = answers.slice(place * 5, place * 5 + 5);
		assert.match(group[0].answer, /^\[303,/);
		for (const { who, answer } of group)
			assert.equal(answer, group[0].answer, who);
	}
	for (const { who, time } of answers)
		assert.ok(time > 1990 && time < slow, `${who}: ${time} ms`);
	assert.deepEqual(
		mf.messages.map(({ email }) => email).sort(),
		["kit", "mina", "sora"].map(address),
	);

	// Members who are signed in learn what happened, as soon as it did.
	delay = 0;
	const { code } = mf.messages.find(({ email }) => email === address("kit"));
	const session = cookieOf(
		await send("/account", { action: "verify", code }, pass),
	);
	const started = performance.now();
	const own = await send(
		"/account",
		{ action: "reset-request" },
		pass + "; " + session,
	);
	assert.equal(own.status, 303);
	assert.ok(performance.now() - started < 1500);
	assert.equal(mf.messages.at(-1).email, address("kit"));
});

test("a mail that takes longer than the answer still goes out", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const lines = [];
	t.mock.method(console, "error", (line) => lines.push(line));
	const later = [];
	let runtime = { waitUntil: (work) => later.push(work) };
	t.mock.method(process, "getBuiltinModule", (name) => {
		assert.equal(name, "cloudflare:workers");
		return runtime;
	});
	const ask = async () => {
		const asked = Promise.withResolvers(),
			mail = Promise.withResolvers();
		const statement = { bind: () => statement };
		let answered = false;
		const answer = guestCode(
			{
				BETTER_AUTH_URL: "https://team.example.test",
				DB: {
					prepare: () => statement,
					batch: async () => [{ results: [{ kind: "login" }] }],
				},
				MAIL: {
					fetch: () => {
						asked.resolve();
						return mail.promise;
					},
				},
			},
			"kit@example.test",
			"en",
		).then(() => (answered = true));
		await asked.promise;
		const after = async (milliseconds) => {
			t.mock.timers.tick(milliseconds);
			await new Promise((done) => setImmediate(done));
			return answered;
		};
		return { answer, after, mail };
	};
	const first = await ask();
	assert.equal(await first.after(1999), false);
	assert.equal(await first.after(1), true, "the mail is not awaited");
	assert.equal(later.length, 1);
	first.mail.resolve(new Response(null, { status: 503 }));
	assert.equal(await later[0], "unknown");
	assert.equal(lines.length, 1);
	assert.match(
		lines[0],
		/in a sign-in email: Error: The mail service answered 503$/,
	);

	// Without this help from the runtime the answer would cut the mail off.
	runtime = undefined;
	const second = await ask();
	assert.equal(await second.after(5000), false);
	second.mail.resolve(new Response(null, { status: 204 }));
	await second.answer;
	assert.equal(lines.length, 1);
});

async function mailbox(t, mail) {
	const mf = await worker(false, mail);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	await seed(mf, "Kit Vale");
	await db.prepare("UPDATE tp_sign_in SET password=1").run();
	return {
		pass: (seconds) =>
			db
				.prepare("UPDATE tp_codes SET expires=expires-?")
				.bind(seconds)
				.run(),
		/** Asks for a code and tells whether the mail service got one. */
		ask: async (action = "request") => {
			const before = mf.messages.length;
			const response = await post(mf, { action, email: "admin@example.test" });
			assert.equal(response.status, 303);
			return mf.messages.length > before;
		},
		newest: () => mf.messages.at(-1).code,
		use: async (code) =>
			(await post(mf, { action: "verify", code })).status === 303,
	};
}

test("after three unused codes in an hour only one works at a time", async (t) => {
	const { pass, ask, newest, use } = await mailbox(t);
	assert.ok(await ask());
	assert.ok(!(await ask()), "one a minute");
	await pass(60);
	assert.ok(await ask("reset-request"));
	await pass(60);
	assert.ok(await ask());
	const third = newest();
	await pass(60);
	assert.ok(!(await ask()), "the third still works");
	await pass(780);
	assert.ok(!(await ask("reset-request")), "for its last minute, too");
	await pass(60);
	assert.ok(!(await use(third)));
	assert.ok(await ask(), "nobody is locked out");
	await pass(60);
	assert.ok(!(await ask()));
	assert.ok(await use(newest()));
	assert.ok(await ask(), "a used code does not count");
	await pass(3600);
	for (let left = 3; left; left--) {
		assert.ok(await ask(), "after an hour it starts again");
		await pass(60);
	}
	assert.ok(!(await ask()));
});

test("a code works as people type it", async (t) => {
	const { pass, ask, newest, use } = await mailbox(t);
	const wide = (text) =>
		text.replace(/[a-z0-9]/g, (one) => String.fromCodePoint(one.codePointAt() + 0xfee0));
	for (const typed of [
		(code) => code.toUpperCase(),
		(code) => ` ${code.slice(0, 16)} ${code.slice(16)}\u3000`,
		wide,
	]) {
		assert.ok(await ask());
		assert.ok(await use(typed(newest())), typed);
		await pass(60);
	}
	assert.ok(await ask());
	assert.ok(!(await use(newest().slice(1))));
});

test("a code that was never sent holds the next one back for a minute at most", async (t) => {
	let refused = false;
	const { pass, ask, newest, use } = await mailbox(t, () =>
		refused
			? new Response(null, {
					status: 503,
					headers: { "X-Team-Posts-Handoff": "rejected" },
				})
			: 204,
	);
	refused = true;
	for (let left = 3; left; left--) assert.ok(await ask());
	assert.ok(!(await ask()), "the mail service gets no flood either");
	await pass(60);
	refused = false;
	assert.ok(await ask());
	assert.ok(await use(newest()));
});

test("a sign-in deletes the codes and sessions that ended over a day ago", async (t) => {
	const google = googleSimulation();
	const mf = await worker(false, undefined, [], google);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	await seed(mf, "Kit Vale");
	await post(mf, { action: "request", email: "admin@example.test" });
	const admin = cookieOf(await post(mf, { action: "verify", code: mf.messages.at(-1).code }));
	// The later sign-in should exercise cleanup for an already connected member.
	const connect = await google.consent(mf, "admin", admin);
	const linked = await fetch(connect.location, {
		headers: { cookie: [admin, ...connect.cookies.map((c) => c.split(";")[0])].join("; ") },
		redirect: "manual",
	});
	assert.equal(linked.headers.get("location"), "/account");
	const { id } = await db.prepare("SELECT id FROM user").first();
	const ages = { old: -86460, ended: -86340, open: 600 };
	const at = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
	const fill = () =>
		db.batch([
			...Object.entries(ages).flatMap(([name, seconds]) => [
				...["login", "invite"].map((kind) =>
					db
						.prepare(
							"INSERT OR IGNORE INTO tp_codes VALUES(?1||' '||?2,?1||'-'||?2||'@example.test',?2,?3,unixepoch()+?4,NULL)",
						)
						.bind(name, kind, id, seconds),
				),
				db
					.prepare(
						"INSERT OR IGNORE INTO session(id,userId,token,expiresAt,createdAt,updatedAt) VALUES(?1,?2,?1,?3,?3,?3)",
					)
					.bind(name, id, at(seconds)),
				db
					.prepare(
						"INSERT OR IGNORE INTO verification VALUES(?1,?1,'{}',?2,?2,?2)",
					)
					.bind(name, at(seconds)),
			]),
		]);
	const kept = async () => {
		const list = async (sql) =>
			(await db.prepare(sql).all()).results.map(({ name }) => name).sort();
		return {
			codes: await list(
				"SELECT digest name FROM tp_codes WHERE instr(digest,' ')",
			),
			sessions: await list(
				"SELECT id name FROM session WHERE length(id)<10",
			),
			states: await list(
				"SELECT id name FROM verification WHERE length(id)<10",
			),
		};
	};
	const wanted = {
		codes: ["ended invite", "ended login", "open invite", "open login"],
		sessions: ["ended", "open"],
	};

	await fill();
	await post(mf, { action: "request", email: "admin@example.test" });
	assert.equal((await kept()).codes.length, 6, "asking alone deletes nothing");
	const { code } = mf.messages.at(-1);
	assert.equal((await post(mf, { action: "verify", code })).status, 303);
	assert.deepEqual(await kept(), { ...wanted, states: ["ended", "open"] });
	assert.equal(
		(await db.prepare("SELECT count(*) n FROM tp_invitations").first()).n,
		3,
		"the list of invitations keeps its own record",
	);

	await fill();
	const { location, cookies } = await google.consent(mf, "admin", "", {
		hd: "example.test",
	});
	const back = await fetch(location, {
		headers: { cookie: cookies.map((c) => c.split(";")[0]).join("; ") },
		redirect: "manual",
	});
	assert.equal(back.headers.get("location"), "/");
	// Better Auth itself deletes every ended state here.
	assert.deepEqual(await kept(), { ...wanted, states: ["open"] });
});

test("the first administrator's mail leads to the site, also when an app asked for it", async (t) => {
	const mf = await worker(false);
	t.after(() => mf.dispose());
	await migrate(await mf.getD1Database("DB"));
	const { origin } = await mf.ready;
	await guestCode(await mf.getBindings(), "admin@example.test", "en", { waiting: true });
	const { code, text } = mf.messages.at(-1);
	assert.ok(text.includes(`${origin}/account#code=${code}`), text);
});
