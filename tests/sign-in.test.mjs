import assert from "node:assert/strict";
import test from "node:test";
import { connectionSignIn } from "../packages/zudo-team-posts/dist/account.js";
import { googleSimulation } from "../scripts/fixtures/google.mjs";
import { googleCallback } from "../packages/zudo-team-posts/dist/google.js";
import { handle } from "../packages/zudo-team-posts/dist/server.js";
import { clientNetwork } from "../packages/zudo-team-posts/dist/signin.js";
import { migrate, post, seed, worker } from "../scripts/local.mjs";

const mina = "mina@example.test";
const secret = "correct horse battery";
const cookieOf = (response) =>
	response.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.join("; ");

async function site(t, google) {
	const mf = await worker(false, undefined, [], google);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const { origin } = await mf.ready;
	const admin = await seed(mf, "Kit Vale");
	const send = (action, values = {}, cookie = "") =>
		post(mf, { action, ...values }, cookie);
	const get = async (path, cookie = "") =>
		fetch(origin + path, { headers: { cookie }, redirect: "manual" });
	const page = async (path, cookie) => (await get(path, cookie)).text();
	const choose = (methods, cookie = admin) =>
		fetch(origin + "/?view=sign-in", {
			method: "POST",
			headers: { Origin: origin, cookie },
			body: new URLSearchParams(methods.map((name) => [name, "yes"])),
			redirect: "manual",
		});
	const invite = async (email) => {
		assert.equal((await send("invite", { email }, admin)).status, 303);
		return mf.messages.at(-1).code;
	};
	const join = async (email) =>
		cookieOf(await send("verify", { code: await invite(email) }));
	const signedIn = async (cookie) => (await get("/", cookie)).status === 200;
	/** Codes for one address are a minute apart; age the ones already sent. */
	const wait = () => db.prepare("UPDATE tp_codes SET expires=expires-61").run();
	const setPassword = async (email, password) => {
		await wait();
		await send("reset-request", { email });
		assert.equal(mf.messages.at(-1).email, email);
		return send("reset", { code: mf.messages.at(-1).code, password });
	};
	return {
		mf,
		db,
		origin,
		admin,
		send,
		get,
		page,
		choose,
		invite,
		join,
		signedIn,
		wait,
		setPassword,
	};
}

test("the sign-in page for an app says where Google and a forgotten password lead", () => {
	const hint = (google, password) =>
		connectionSignIn({
			methods: { google, password, code: false },
			client: "notes",
			action: "/oauth/authorize?client_id=notes",
			sent: false,
			entering: false,
		})
			.match(/<p class="hint">(.*?)<\/p>/s)[1]
			.replace(/<[^>]*>/g, "")
			.replace(/\s+/g, " ");
	const site = " It asks for its shared password first.";
	assert.equal(hint(true, false), "To use Google, sign in on the site." + site);
	assert.equal(hint(false, true), "Forgot your password? Open the site." + site);
	assert.equal(
		hint(true, true),
		"To use Google, or if you forgot your password, sign in on the site." + site,
	);
});

test("administrators choose the methods, and one that works always stays on", async (t) => {
	const s = await site(t);
	const member = await s.join(mina);
	const guest = await s.page("/account");
	assert.match(guest, /Email me a code/);
	assert.doesNotMatch(guest, /type="password"|Sign in with Google/);
	assert.equal((await s.choose(["password"], member)).status, 403);
	assert.equal((await s.choose(["password"], "")).status, 401);

	// Without credentials Google cannot be the only one.
	for (const methods of [[], ["google"]]) {
		const refused = await s.choose(methods);
		assert.equal(refused.status, 409);
		assert.match(await refused.text(), /Keep at least one way to sign in/);
	}
	assert.equal((await s.choose(["password", "other"])).status, 400);
	assert.match(await s.page("/account"), /Email me a code/);

	assert.equal(
		(await s.choose(["password"])).headers.get("location"),
		"/?view=sign-in&saved=1",
	);
	const after = await s.page("/account");
	assert.match(after, /name="password"/);
	assert.match(after, /I have an invitation code/);
	assert.doesNotMatch(after, /Email me a code/);
	assert.deepEqual(
		await s.db.prepare("SELECT google,password,code FROM tp_sign_in").first(),
		{ google: 1, password: 1, code: 0 },
		"the stored choice for Google waits for its credentials",
	);
	assert.equal(
		await s.db
			.prepare("SELECT event FROM tp_audit WHERE subject='sign-in'")
			.first("event"),
		"google,password",
	);
	// Nobody is signed out by the change.
	assert.ok(await s.signedIn(member));
});

test("email codes step in when Google was the only method and loses its credentials", async (t) => {
	const s = await site(t);
	await s.db.prepare("UPDATE tp_sign_in SET google=1,password=0,code=0").run();
	assert.match(await s.page("/account"), /Email me a code/);
	await s.wait();
	await s.send("request", { email: "admin@example.test" });
	const login = await s.send("verify", { code: s.mf.messages.at(-1).code });
	assert.equal(login.status, 303);
	assert.match(
		await s.page("/?view=sign-in", s.admin),
		/Email codes still work, because nothing else/,
	);
});

test("a member sets a password with an emailed code and signs in with it", async (t) => {
	const s = await site(t);
	const old = await s.join(mina);
	for (const action of ["password", "reset-request", "reset"])
		assert.equal((await s.send(action, { email: mina })).status, 404);
	assert.equal((await s.choose(["password", "code"])).status, 303);

	await s.wait();
	const asked = await s.send("reset-request", { email: mina, back: "/x" });
	assert.equal(
		asked.headers.get("location"),
		"/account?step=reset&sent=1&back=%2Fx",
	);
	const mail = s.mf.messages.at(-1);
	assert.equal(mail.subject, "Set your password for zudo-team-posts");
	assert.ok(
		mail.text.includes(
			s.origin + "/account?step=reset&sent=1#code=" + mail.code,
		),
	);
	// A password that is refused does not use the code up.
	for (const password of ["", "too short", "x".repeat(129)]) {
		const short = await s.send("reset", { code: mail.code, password });
		assert.equal(short.status, 400);
		assert.match(await short.text(), /12 to 128 characters/);
	}
	const set = await s.send("reset", { code: mail.code, password: secret });
	assert.equal(set.status, 303);
	assert.ok(await s.signedIn(cookieOf(set)));
	assert.ok(!(await s.signedIn(old)), "earlier sessions end");
	assert.equal(
		(await s.send("reset", { code: mail.code, password: secret })).status,
		400,
	);
	const stored = await s.db
		.prepare("SELECT password FROM account WHERE providerId='credential'")
		.first("password");
	assert.match(stored, /^[a-f0-9]{32}:[a-f0-9]{128}$/);

	const login = await s.send("password", {
		email: "MINA@example.test",
		password: secret,
		back: "/?view=drafts",
	});
	assert.equal(login.headers.get("location"), "/?view=drafts");
	const session = cookieOf(login);
	assert.ok(await s.signedIn(session));
	assert.match(await s.page("/account", session), /Password set\./);

	// A wrong password, a member without one and a stranger look the same.
	// Only the address that was typed stays in its field.
	const answers = [];
	for (const [email, password] of [
		[mina, secret + "!"],
		["admin@example.test", secret],
		["nobody@example.test", secret],
	]) {
		const response = await s.send("password", { email, password });
		assert.equal(response.status, 401);
		assert.equal(response.headers.get("set-cookie"), null);
		const text = await response.text();
		assert.equal(text.split(` value="${email}"`).length, 2);
		answers.push(text.replace(email, ""));
	}
	assert.equal(new Set(answers).size, 1);
	const odd = await s.send("password", { email: '"><b>@x', password: "x" });
	assert.ok((await odd.text()).includes('value="&quot;&gt;&lt;b&gt;@x"'));

	// A new password replaces the old one.
	assert.equal((await s.setPassword(mina, secret + " 2")).status, 303);
	assert.equal(
		(await s.send("password", { email: mina, password: secret })).status,
		401,
	);
	const id = await s.db
		.prepare("SELECT id FROM user WHERE email=?")
		.bind(mina)
		.first("id");
	await s.send("revoked", { id }, s.admin);
	assert.equal(
		(await s.send("password", { email: mina, password: secret + " 2" })).status,
		401,
	);
});

test("signed in, the code for a password goes only to the member's own address", async (t) => {
	const s = await site(t);
	const member = await s.join(mina);
	await s.choose(["password", "code"]);
	await s.wait();
	await s.send("reset-request", { email: "admin@example.test" }, member);
	assert.equal(s.mf.messages.at(-1).email, mina);
	const again = await s.send("reset-request", {}, member);
	assert.equal(again.status, 409);
	const late = await s.send("reset-request", { back: "/account" });
	assert.equal(late.headers.get("location"), "/account?back=%2Faccount", "after the session");
	assert.match(await again.text(), /No new code was confirmed as sent/);
	const page = await s.page("/account?step=reset&sent=1", member);
	assert.match(page, /We sent a code to your team email address/);
	assert.match(page, /autocomplete="new-password"/);
	const mistyped = await s.send("reset", { code: "0".repeat(32), password: secret }, member);
	assert.equal(mistyped.status, 400);
	assert.match(
		await mistyped.text(),
		/Go back and ask for a new one\.[\s\S]*Back to your account/,
	);
});

test("guessing stops after ten tries from one place, for that address only", async (t) => {
	const s = await site(t);
	await s.join(mina);
	await s.choose(["password", "code"]);
	assert.equal((await s.setPassword(mina, secret)).status, 303);
	const attempt = (email, password) => s.send("password", { email, password });
	assert.equal((await attempt(mina, "wrong")).status, 401);
	assert.equal((await attempt(mina, secret)).status, 303, "clears the count");
	const tries = await Promise.all(
		Array.from({ length: 14 }, () => attempt(mina, "wrong")),
	);
	const count = (status) => tries.filter((r) => r.status === status).length;
	assert.deepEqual([count(401), count(429)], [10, 4]);
	assert.equal((await attempt(mina, secret)).status, 429);
	assert.equal((await attempt("admin@example.test", "wrong")).status, 401);
	const { results } = await s.db
		.prepare("SELECT DISTINCT key FROM tp_sign_in_attempts")
		.all();
	assert.ok(results.every(({ key }) => /^[a-f0-9]{64}$/.test(key)));
	// A new password works at once.
	assert.equal((await s.setPassword(mina, secret + " 2")).status, 303);
	assert.equal((await attempt(mina, secret + " 2")).status, 303);
	const [{ key: here, n }] = (
		await s.db
			.prepare("SELECT key,count(*) n FROM tp_sign_in_attempts GROUP BY key ORDER BY n DESC")
			.all()
	).results;
	assert.equal(n, 12, "wrong passwords from here still count for everybody here");
	await s.db
		.prepare(
			`INSERT INTO tp_sign_in_attempts SELECT ?,unixepoch() FROM json_each('[${Array(37).fill(0)}]')`,
		)
		.bind(here)
		.run();
	for (let i = 0; i < 3; i++)
		assert.equal((await attempt(mina, secret + " 2")).status, 303, "right ones don't");
	assert.equal((await attempt("somebody@example.test", "wrong")).status, 401);
	assert.equal((await attempt(mina, secret + " 2")).status, 429);
	await s.db.prepare("UPDATE tp_sign_in_attempts SET tried=tried-900").run();
	assert.equal((await attempt(mina, secret + " 2")).status, 303);
});

test("addresses of one IPv6 network count as one client", () => {
	for (const [address, network] of [
		["203.0.113.7", "203.0.113.7"],
		["unknown", "unknown"],
		["2001:DB8:0:12:a:b:c:d", "2001:db8:0:12"],
		["2001:db8:0:12::1", "2001:db8:0:12"],
		["2001:db8::12:0:0:0:1", "2001:db8:0:12"],
		["2001:0db8::1", "2001:db8:0:0"],
		["::1", "0:0:0:0"],
	])
		assert.equal(clientNetwork(address), network, address);
});

test("with email codes off, only invitations still use one", async (t) => {
	const s = await site(t);
	await s.wait();
	await s.send("request", { email: "admin@example.test" });
	const early = s.mf.messages.at(-1).code;
	await s.choose(["password"]);
	const sent = s.mf.messages.length;
	await s.wait();
	const asked = await s.send("request", { email: "admin@example.test" });
	assert.equal(asked.headers.get("location"), "/account?back=%2F");
	assert.doesNotMatch(await s.page("/account?sent=1"), /a code is on its way/);
	assert.equal(s.mf.messages.length, sent);
	const refused = await s.send("verify", { code: early });
	assert.equal(refused.status, 400);
	assert.match(
		await refused.text(),
		/invalid or expired\. Ask your administrator to resend the invitation/,
	);
	const joined = await s.send("verify", { code: await s.invite(mina) });
	assert.equal(joined.headers.get("location"), "/account?setup=1#sign-in");
	assert.match(
		await s.page("/account?setup=1", cookieOf(joined)),
		/choose how you\s+sign in next time/,
	);
});

test("Google needs explicit confirmation and a fresh code for the same member", async (t) => {
	const google = googleSimulation();
	const s = await site(t, google);
	await s.join(mina);
	const visit = async (who, extra) => {
		const { location, cookies } = await google.consent(s.mf, who, "", extra);
		return fetch(location, {
			headers: { cookie: cookies.map((c) => c.split(";")[0]).join("; ") },
			redirect: "manual",
		});
	};
	const failed = "/account?google=failed&back=%2F";
	const linked = () =>
		s.db
			.prepare("SELECT count(*) n FROM account WHERE providerId='google'")
			.first("n");
	const confirm = "/account?step=connect";
	const begin = async (extra = {}) => {
		const response = await visit("member", extra);
		assert.equal(response.headers.get("location"), confirm);
		const cookie = cookieOf(response);
		assert.doesNotMatch(cookie, /session_token/);
		const page = await s.page(confirm, cookie);
		const connection = page.match(/name="connection" value="([^"]+)"/)?.[1];
		assert.ok(connection, page.slice(-600));
		return (action, fields = {}) => s.send("confirm-" + action, { connection, ...fields }, cookie);
	};
	assert.equal((await visit("member", { email_verified: false })).headers.get("location"), failed);
	const unknown = await begin({ email: "nobody@example.test" });
	const count = s.mf.messages.length;
	await unknown("send");
	assert.equal(s.mf.messages.length, count);
	const cancelled = await begin();
	assert.equal((await cancelled("cancel")).headers.get("location"), "/account?back=%2F");
	assert.match(await (await cancelled("send")).text(), /expired or is no longer available/);
	const expired = await begin();
	await s.db.prepare("UPDATE verification SET expiresAt=datetime('now','-1 hour')").run();
	assert.match(await (await expired("send")).text(), /expired or is no longer available/);
	assert.equal(await linked(), 0);
	await s.wait();
	const workspace = await begin({ hd: "example.test" });
	await workspace("send");
	const { code, email } = s.mf.messages.at(-1);
	assert.equal(email, mina);
	assert.equal((await s.send("verify", { code })).status, 400);
	assert.equal((await workspace("code", { code: "incorrect" })).status, 400);
	const other = await begin();
	assert.equal((await other("code", { code })).status, 400);
	assert.equal(await linked(), 0);
	const attempts = await Promise.all([workspace("code", { code }), workspace("code", { code })]);
	const sessions = attempts.filter(r => cookieOf(r).includes("session_token"));
	assert.equal(sessions.length, 1, JSON.stringify(attempts.map(r => [r.status, r.headers.get("location")])));
	assert.ok(await s.signedIn(cookieOf(sessions[0])));
	assert.equal(await linked(), 1);
	assert.equal((await visit("member")).headers.get("location"), "/");
	assert.match(await (await workspace("code", { code })).text(), /expired or is no longer available/);
	const conflict = await begin({ sub: "another" });
	await conflict("send");
	assert.equal(await linked(), 1);
	await s.db.prepare("UPDATE user SET email='kit@gmail.com' WHERE email LIKE 'admin@%'").run();
	assert.equal((await visit("admin", { email: "Kit@gmail.com" })).headers.get("location"), confirm);
	assert.equal(await linked(), 1);
	await s.db.prepare("UPDATE tp_members SET role='revoked' WHERE role='member'").run();
	assert.equal((await visit("member")).headers.get("location"), confirm);
	// Turned off, neither the button nor the callback is there.
	const pending = await google.consent(s.mf, "admin");
	assert.equal((await s.choose(["code"])).status, 303);
	assert.doesNotMatch(await s.page("/account"), /Sign in with Google/);
	assert.equal((await s.send("google")).status, 404);
	assert.equal((await fetch(pending.location)).status, 404);
});

test("the log names what failed in a sign-in, not a mistake of the member", async (t) => {
	const google = googleSimulation();
	const s = await site(t, google);
	const env = await s.mf.getBindings();
	const lines = [];
	t.mock.method(console, "error", (line) => lines.push(line));
	let keys = 500;
	const { fetch } = globalThis;
	t.mock.method(globalThis, "fetch", async (...input) => {
		const request = new Request(...input);
		if (request.url.startsWith(s.origin)) return fetch(request);
		return request.url.endsWith("/certs") && keys !== 200
			? new Response(null, { status: keys })
			: google.fetch(request);
	});
	const visit = async (who, known = true) => {
		const { location, cookies } = await google.consent(s.mf, who);
		const headers = known
			? { cookie: cookies.map((c) => c.split(";")[0]).join("; ") }
			: {};
		const answer = await googleCallback(new Request(location, { headers }), env);
		assert.equal(answer.headers.get("location"), known && keys === 200 && who === "member" ? "/account?step=connect" : "/account?google=failed&back=%2F");
		return lines.splice(0);
	};
	const [token, ...more] = await visit("admin");
	assert.match(token, /The identity token of Google could not be verified/);
	assert.deepEqual(more, []);
	keys = 200;
	assert.deepEqual(await visit("member"), []);
	assert.deepEqual(await visit("admin", false), [], "in another browser");

	const full = /^Unexpected error [a-f0-9]{8} in sign-in: Error: D1_ERROR: full/;
	const refuse = (table) =>
		s.db
			.prepare(
				`CREATE TRIGGER full_${table} BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'full'); END`,
			)
			.run();
	await refuse("verification");
	const [state] = await visit("admin");
	assert.match(state, full);
	await refuse("session");
	const headers = { Origin: s.origin, cookie: s.admin };
	const ask = (path, init) =>
		handle(new Request(s.origin + path, { headers, ...init }), env, "account");
	const body = new URLSearchParams({ action: "logout" });
	const out = await ask("/account", { method: "POST", body });
	assert.match(out.headers.get("set-cookie"), /Max-Age=0/);
	assert.match(lines.splice(0).join(), full);
	await s.db.prepare("ALTER TABLE session RENAME TO away").run();
	assert.equal((await ask("/account")).status, 503);
	assert.match(lines[0], /in sign-in: Error: D1_ERROR: no such table: session/);
});

test("a sign-in page that stayed open knows when another tab has signed in", async (t) => {
	const s = await site(t, googleSimulation());
	assert.equal((await s.choose(["google", "password", "code"])).status, 303);
	const member = await s.join(mina);
	const wanted = "/?view=write&id=a1";
	const back = "back=" + encodeURIComponent(wanted);
	const leads = async (what, answer, to = wanted) =>
		assert.deepEqual(
			[answer.status, answer.headers.get("location")],
			[303, to],
			what,
		);
	for (const query of ["", "sent=1&", "step=code&"])
		await leads(query, await s.get("/account?" + query + back, member));
	await leads("another site", await s.get("/account?back=%2F%2Fexample.org", member), "/");

	// It may be somebody else who tries, so the answer names who is signed in.
	const already = "/account?already=1&" + back;
	const mails = s.mf.messages.length;
	for (const [action, values] of [
		["google"],
		["request", { email: mina }],
		["verify", { code: "used up" }],
		["password", { email: "admin@example.test", password: secret }],
	])
		await leads(action, await s.send(action, { ...values, back: wanted }, member), already);
	assert.equal(s.mf.messages.length, mails, "a code would not help");
	for (const path of [already, "/account?google=failed&" + back]) {
		const page = await s.page(path, member);
		assert.match(
			page,
			/You are already signed in as Team member\. <a href="\/\?view=write&amp;id=a1">Go on/,
		);
		assert.doesNotMatch(page, /Google sign-in was not completed/);
	}
	assert.match(await s.page(already), /Sign in with Google/);

	assert.match(await s.page("/account", member), /<title>Your account/);
	assert.match(
		await s.page("/account?step=reset&" + back, member),
		/<title>Set your password/,
	);
	assert.match(await s.page("/account?" + back), /Sign in with Google/);
	// Signed out, a code that doesn't work is still refused.
	const wrong = await s.send("verify", { code: "used up", back: wanted });
	assert.equal(wrong.status, 400);
	assert.match(
		await wrong.text(),
		/That code is invalid or expired\. Request a new sign-in code/,
	);
});

test("an administrator cannot lock themselves out with Google alone", async (t) => {
	const google = googleSimulation();
	const s = await site(t, google);
	await s.send("request", { email: "admin@example.test" });
	const recent = cookieOf(await s.send("verify", { code: s.mf.messages.at(-1).code }));
	const refused = await s.choose(["google"]);
	assert.equal(refused.status, 409);
	assert.match(await refused.text(), /You could not sign in again yourself/);
	const { location, cookies } = await google.consent(s.mf, "admin", recent);
	await fetch(location, {
		headers: {
			cookie: [recent, ...cookies.map((c) => c.split(";")[0])].join("; "),
		},
		redirect: "manual",
	});
	const peer = await s.join(mina);
	assert.equal((await s.choose(["google"])).status, 303);
	const blocked = await reviewForm(s, peer, true);
	assert.match(blocked.body, /Ask a team administrator/);
	assert.doesNotMatch(blocked.body, /value="review-(?:send|password)"|value="connect-google"/);
	assert.equal((await blocked.submit("review-send")).status, 400);
	assert.equal((await blocked.submit("review-cancel")).status, 303);
	const login = await google.consent(s.mf, "admin");
	const back = await fetch(login.location, {
		headers: { cookie: login.cookies.map(c => c.split(";")[0]).join("; ") },
		redirect: "manual",
	});
	assert.equal(back.headers.get("location"), "/");
	assert.ok(await s.signedIn(cookieOf(back)));
	const page = await s.page("/account");
	assert.match(page, /Sign in with Google/);
	assert.doesNotMatch(page, /name="email"/);
});

test("Google confirmation respects password-only proof and the current methods", async (t) => {
	const google = googleSimulation();
	const s = await site(t, google);
	await s.join(mina);
	await s.choose(["google", "password"]);
	await s.setPassword(mina, secret);
	const { location, cookies } = await google.consent(s.mf, "member");
	const result = await fetch(location, {
		headers: { cookie: cookies.map(c => c.split(";")[0]).join("; ") },
		redirect: "manual",
	});
	const cookie = cookieOf(result);
	const page = await s.page(result.headers.get("location"), cookie);
	assert.doesNotMatch(page, /Email me a code/);
	const connection = page.match(/name="connection" value="([^"]+)"/)?.[1];
	assert.ok(connection);
	const confirm = (password) => s.send("confirm-password", { connection, password }, cookie);
	assert.equal((await s.send("confirm-send", { connection }, cookie)).status, 400);
	assert.equal((await confirm("wrong")).status, 400);
	await s.choose(["google", "code"]);
	assert.equal((await confirm(secret)).status, 400);
	await s.choose(["google", "password"]);
	const ok = await confirm(secret);
	assert.equal(ok.headers.get("location"), "/");
	assert.ok(await s.signedIn(cookieOf(ok)));
	assert.equal((await s.db.prepare("SELECT count(*) n FROM user").first("n")), 2);
});

test("cancelled Google codes keep the delivery cooldown and leave room to sign in", async (t) => {
	const google = googleSimulation();
	const s = await site(t, google);
	await s.join(mina);
	const before = s.mf.messages.length;
	const { location, cookies } = await google.consent(s.mf, "member");
	const result = await fetch(location, {
		headers: { cookie: cookies.map(c => c.split(";")[0]).join("; ") },
		redirect: "manual",
	});
	const cookie = cookieOf(result);
	const page = await s.page(result.headers.get("location"), cookie);
	const connection = page.match(/name="connection" value="([^"]+)"/)?.[1];
	assert.ok(connection);
	const send = () => s.send("confirm-send", { connection }, cookie);
	await send();
	await send();
	assert.equal(s.mf.messages.length, before + 1, "one minute between deliveries");
	await s.wait();
	await send();
	const discarded = s.mf.messages.at(-1).code;
	assert.equal(s.mf.messages.length, before + 2);
	await s.wait();
	await send();
	assert.equal(s.mf.messages.length, before + 2, "reserve the last slot");
	await s.send("confirm-cancel", { connection }, cookie);
	assert.equal((await s.send("verify", { code: discarded })).status, 400);
	assert.equal((await s.send("confirm-code", { connection, code: discarded }, cookie)).status, 400);
	const request = () => s.send("request", { email: mina });
	await request();
	assert.equal(s.mf.messages.length, before + 3);
	const ordinary = s.mf.messages.at(-1).code;
	await s.wait();
	await request();
	assert.equal(s.mf.messages.length, before + 3, "cancel does not reset the shared limit");
	assert.ok(await s.signedIn(cookieOf(await s.send("verify", { code: ordinary }))));
	assert.equal(await s.db.prepare("SELECT count(*) n FROM account WHERE providerId='google'").first("n"), 0);
});

const reviewPath = "/account?step=google";
async function reviewForm(s, session, begin = false) {
	if (begin) {
		const res = await s.send("review-begin", {}, session);
		assert.equal(res.headers.get("location"), reviewPath);
	}
	const response = await s.get(reviewPath, session);
	assert.equal(response.status, 200);
	assert.match(response.headers.get("cache-control"), /no-store/);
	const body = await response.text();
	const connection = body.match(/name="connection" value="([^"]+)"/)?.[1];
	assert.ok(connection);
	return {
		body,
		submit: (action, fields = {}, cookie = session) =>
			s.send(action, { connection, ...fields }, cookie),
	};
}

test("a direct settings action always stops for review, even with a fresh login", async (t) => {
	const s = await site(t, googleSimulation());
	await s.join(mina);
	await s.choose(["google", "code", "password"]);
	await s.setPassword(mina, secret);
	const deadline = () => s.db.prepare(`SELECT createdAt,expiresAt FROM verification
 WHERE id LIKE 'tp-settings-google:%'`).first();
	for (const method of ["code", "password"]) {
		if (method === "code") await s.send("request", { email: mina });
		const session = cookieOf(method === "code"
			? await s.send("verify", { code: s.mf.messages.at(-1).code })
			: await s.send("password", { email: mina, password: secret }));
		// Simulate four minutes already elapsed before this legacy form opens.
		await s.db.prepare(`UPDATE verification SET createdAt=datetime('now','-4 minutes'),
 expiresAt=datetime('now','+1 minute') WHERE identifier LIKE 'login:%'`).run();
		const initial = await deadline();
		assert.ok(initial);
		const direct = await s.send("connect-google", { back: "//other.example.test" }, session);
		assert.equal(direct.status, 303);
		assert.ok(direct.headers.get("location") === reviewPath, "must show review before OAuth");
		assert.ok(!direct.headers.getSetCookie().some(c => c.includes(".state=")));
		assert.equal(await s.db.prepare("SELECT count(*) n FROM verification WHERE identifier LIKE 'oauth:%'").first("n"), 0);
		assert.deepEqual(await deadline(), initial);
		const form = await reviewForm(s, session);
		assert.ok(form.body.includes("matching this email") && form.body.includes(mina));
		assert.ok(form.body.includes('value="connect-google"') && form.body.includes('value="review-cancel"'));
		assert.equal((await s.send("connect-google", { connection: "" }, session)).status, 400);
		if (method === "code") {
			assert.equal((await form.submit("review-cancel")).headers.get("location"), "/account#sign-in");
			assert.equal((await form.submit("connect-google")).status, 400);
			assert.ok(await s.signedIn(session));
			assert.equal(await deadline(), null);
		} else {
			const consent = await form.submit("connect-google");
			assert.equal(consent.status, 303);
			assert.ok(consent.headers.get("location")?.startsWith("https://accounts.google.com/"));
			assert.ok(consent.headers.getSetCookie().some(c => c.includes(".state=")));
			assert.deepEqual(await deadline(), initial);
			assert.equal((await form.submit("connect-google")).status, 400);
		}
		assert.equal(await s.db.prepare("SELECT count(*) n FROM account WHERE providerId='google'").first("n"), 0);
	}
});

test("settings binds proof and consent to this member, session and one form", async (t) => {
	const s = await site(t, googleSimulation());
	const email = "admin@example.test";
	const linked = () => s.db.prepare("SELECT count(*) n FROM account WHERE providerId='google'").first("n");
	const member = await s.join(mina);
	const [adminId, peerId] = await Promise.all([email, mina].map(address =>
		s.db.prepare("SELECT id FROM user WHERE email=?").bind(address).first("id")));
	// Enrollment is not a fresh sign-in. Even the original direct action must stop.
	assert.equal((await s.send("connect-google", { back: "//other.example.test" }, member)).headers.get("location"), reviewPath);
	const first = await reviewForm(s, member);
	assert.doesNotMatch(first.body, /value="connect-google"|name="password"/);
	assert.equal((await first.submit("review-code", { code: s.mf.messages.at(-1).code })).status, 400);
	assert.equal((await first.submit("review-send", {}, s.admin)).status, 400);
	assert.equal((await first.submit("review-cancel")).headers.get("location"), "/account#sign-in");
	assert.equal((await first.submit("review-send")).status, 400);
	assert.ok(await s.signedIn(member));
	await s.choose(["google", "password", "code"]);
	await s.send("reset-request", { email: mina });
	const wrongPurpose = s.mf.messages.at(-1).code;
	const form = await reviewForm(s, member, true);
	assert.equal((await form.submit("review-code", { code: wrongPurpose })).status, 400);
	await s.wait();
	const deliveries = s.mf.messages.length;
	await form.submit("review-send");
	await form.submit("review-send");
	assert.equal(s.mf.messages.length, deliveries + 1);
	const { code } = s.mf.messages.at(-1);
	assert.equal((await s.send("verify", { code })).status, 400);
	const proofs = await Promise.all([1, 2].map(() => form.submit("review-code", { code })));
	assert.deepEqual(proofs.map(r => r.status).sort(), [303, 400]);
	assert.equal(await linked(), 0);
	const ready = await reviewForm(s, member);
	assert.match(ready.body, /mina@example.test/);
	assert.doesNotMatch(ready.body, /admin@example.test|name="code"/);
	assert.equal((await ready.submit("connect-google", {}, s.admin)).status, 400);
	assert.equal((await form.submit("connect-google")).status, 400);
	await s.db.prepare("UPDATE verification SET expiresAt=datetime('now','-1 second') WHERE identifier LIKE 'review:%'").run();
	assert.equal((await ready.submit("connect-google")).status, 400);
	assert.ok(await s.signedIn(member));
	assert.equal(await linked(), 0);
	assert.deepEqual((await s.db.prepare("SELECT id FROM user").all()).results.map(r => r.id).sort(), [adminId, peerId].sort());
	assert.equal((await s.choose(["google"], member)).status, 403);
	assert.equal((await s.choose(["google"])).status, 409);
});

test("renewal never refreshes settings proof and a password reset cannot replace it", async (t) => {
	const s = await site(t, googleSimulation());
	await s.join(mina);
	await s.choose(["google", "password"]);
	const reset = cookieOf(await s.setPassword(mina, secret));
	const form = await reviewForm(s, reset, true);
	assert.match(form.body, /current-password/);
	assert.doesNotMatch(form.body, /review-send|value="connect-google"/);
	assert.equal((await form.submit("review-send")).status, 400);
	assert.equal((await form.submit("review-password", { password: secret })).status, 303);
	const ready = await reviewForm(s, reset);
	assert.match(ready.body, /value="connect-google"/);
	await ready.submit("review-cancel");
	assert.equal((await ready.submit("connect-google")).status, 400);
	const session = cookieOf(await s.send("password", { email: mina, password: secret }));
	const verified = await reviewForm(s, session, true);
	assert.match(verified.body, /value="connect-google"/);
	await s.db.prepare("UPDATE verification SET createdAt=datetime('now','-301 seconds') WHERE identifier LIKE 'review:%'").run();
	await s.db.prepare("UPDATE session SET createdAt=datetime('now','-2 days'),updatedAt=datetime('now','-2 days'),expiresAt=datetime('now','+28 days')").run();
	const renewed = await s.get("/account", session);
	assert.ok(renewed.headers.getSetCookie().some(c => c.includes("session_token")));
	assert.equal((await verified.submit("connect-google")).status, 400);
	const again = await reviewForm(s, session, true);
	assert.match(again.body, /current-password/);
	await s.choose(["google", "code"]);
	assert.equal((await again.submit("review-password", { password: secret })).status, 400);
	assert.equal(await s.db.prepare("SELECT count(*) n FROM account WHERE providerId='google'").first("n"), 0);
});

test("settings confirmation stays inside the site gate and the installation that issued it", async (t) => {
	const google = googleSimulation();
	const password = crypto.randomUUID();
	const mf = await worker(false, undefined, [], google, { password });
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const { origin } = await mf.ready;
	const pass = cookieOf(await fetch(origin + "/__site-gate", {
		method: "POST", redirect: "manual", headers: { origin },
		body: new URLSearchParams({ password, back: "/account" }),
	}));
	const send = (action, fields = {}, session = pass) => post(mf, { action, ...fields }, session);
	const login = async () => {
		await send("request", { email: "admin@example.test" });
		return cookieOf(await send("verify", { code: mf.messages.at(-1).code }));
	};
	await login();
	const member = await login();
	assert.equal((await send("review-begin", {}, member)).status, 401);
	const both = pass + "; " + member;
	const attempt = await google.consent(mf, "admin", both);
	const state = attempt.cookies.map(c => c.split(";")[0]).join("; ");
	const answer = (url, session) => fetch(url, {
		redirect: "manual", headers: { cookie: session + "; " + state },
	});
	assert.equal((await answer(attempt.location, member)).status, 401);
	const other = await site(t, googleSimulation());
	const target = new URL(attempt.location);
	target.host = new URL(other.origin).host;
	assert.equal((await answer(target, other.admin)).headers.get("location"), "/account?google=failed");
	assert.equal((await answer(attempt.location, both)).headers.get("location"), "/account");
	assert.equal(await db.prepare("SELECT count(*) n FROM account WHERE providerId='google'").first("n"), 1);
	assert.equal(await other.db.prepare("SELECT count(*) n FROM account WHERE providerId='google'").first("n"), 0);
	assert.deepEqual(mf.blocked, []);
});

test("a recent password works once and the connected subject signs in without another proof", async (t) => {
	const google = googleSimulation();
	const s = await site(t, google);
	await s.join(mina);
	await s.choose(["google", "password"]);
	await s.setPassword(mina, secret);
	const recent = cookieOf(await s.send("password", { email: mina, password: secret }));
	const finish = async (session) => {
		const answer = await google.consent(s.mf, "member", session);
		return fetch(answer.location, {
			redirect: "manual",
			headers: { cookie: [session, ...answer.cookies.map(c => c.split(";")[0])].filter(Boolean).join("; ") },
		});
	};
	assert.equal((await finish(recent)).headers.get("location"), "/account");
	const login = await finish("");
	assert.equal(login.headers.get("location"), "/");
	assert.ok(await s.signedIn(cookieOf(login)));
	assert.equal((await s.choose(["code"], cookieOf(login))).status, 403);
	assert.equal(await s.db.prepare("SELECT count(*) n FROM account WHERE providerId='google'").first("n"), 1);
});

test("uncertain delivery and excessive attempts do not connect or change sign-in", async (t) => {
	let uncertain = false;
	const mf = await worker(false, () => uncertain ? 503 : 204, [], googleSimulation());
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const session = await seed(mf, "Kit Vale");
	uncertain = true;
	const { origin } = await mf.ready;
	const form = await reviewForm({
		get: (path, cookie) => fetch(origin + path, { headers: { cookie } }),
		send: (action, fields, cookie) => post(mf, { action, ...fields }, cookie),
	}, session, true);
	const before = mf.messages.length;
	for (let i = 0; i < 2; i++) assert.equal((await form.submit("review-send")).status, 303);
	assert.equal(mf.messages.length, before + 1);
	for (let i = 0; i < 10; i++) assert.equal((await form.submit("review-code", { code: "wrong" })).status, 400);
	assert.equal((await form.submit("review-code", { code: mf.messages.at(-1).code })).status, 429);
	assert.equal((await form.submit("review-cancel")).status, 303);
	assert.equal(await db.prepare("SELECT count(*) n FROM account").first("n"), 0);
	assert.equal(await db.prepare("SELECT count(*) n FROM session").first("n"), 1);
});
