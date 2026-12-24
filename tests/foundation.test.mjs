import "./invitations.test.mjs";
import "./google.test.mjs";
import "./mail.test.mjs";
import "./images.test.mjs";
import "./public.test.mjs";
import "./publication-v1.test.mjs";
import "./notifications.test.mjs";
import "./articles.test.mjs";
import "./notation.test.mjs";
import "./site-gate.test.mjs";
import "./mcp-gate.test.mjs";
import "./matrix.test.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { worker, migrate, seed, post } from "../scripts/local.mjs";
import { fakeDelivery } from "../examples/local/bindings.ts";
import { handle } from "../packages/zudo-team-posts/dist/server.js";
import "./protocol.test.mjs";
import "./lifecycle.test.mjs";
import "./history.test.mjs";
import "./comments.test.mjs";
import "./preferences.test.mjs";
import "./theme.test.mjs";
import "./frame.test.mjs";
import "./search.test.mjs";
import "./autosave.test.mjs";
import "./git-capture.test.mjs";
import "./git-delivery.test.mjs";
import "./page-queries.test.mjs";
import "./error-pages.test.mjs";

test("anonymous requests never perform a member lookup", async () => {
	const queries = [];
	const response = await handle(
		new Request("http://127.0.0.1"),
		{
			BETTER_AUTH_URL: "http://127.0.0.1",
			DB: {
				prepare(sql) {
					queries.push(sql);
					return { first: async () => null };
				},
			},
		},
		"home",
	);
	assert.equal(response.status, 401);
	assert.deepEqual(queries, ["SELECT 1 FROM tp_public_site WHERE enabled=1"]);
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
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	const media = await mf.getR2Bucket("MEDIA");
	await media.put("draft.txt", "Synthetic secret");
	const url = await mf.ready;
	async function request(path, status, token) {
		const res = await fetch(new URL(path, url), {
			headers: token ? { Cookie: token } : {},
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
	const previous = await db
		.prepare("SELECT checksum FROM tp_migrations WHERE id='0003'")
		.first("checksum");
	await db.prepare("DELETE FROM tp_migrations WHERE id='0003'").run();
	await request("/ready", 503);
	await db
		.prepare("INSERT INTO tp_migrations VALUES('0003','unrecognized')")
		.run();
	await request("/ready", 503);
	await db
		.prepare("UPDATE tp_migrations SET checksum=? WHERE id='0003'")
		.bind(previous)
		.run();
	await request("/ready", 204);
	const bindings = await mf.getBindings();
	const readiness = async (overrides, expected) => {
		const res = await handle(
			new Request(new URL("/ready", url)),
			{ ...bindings, ...overrides },
			"ready",
		);
		assert.equal(res.status, expected);
		assert.equal(await res.text(), "");
		assert.equal(res.headers.get("Cache-Control"), "private, no-store");
	};
	const missing = [
		{ MAIL: undefined },
		{ MAIL: {} },
		{ BETTER_AUTH_SECRET: undefined },
		{ BETTER_AUTH_SECRET: "short" },
		{ BETTER_AUTH_URL: undefined },
		{ BETTER_AUTH_URL: "https://other.example.test" },
	];
	for (const variant of [
		...missing,
		{ BOOTSTRAP_EMAIL: undefined },
		{ BOOTSTRAP_EMAIL: "invalid" },
	])
		await readiness(variant, 503);
	assert.equal(mf.messages.length, 0);

	assert.deepEqual(JSON.parse(await request("/", 401)), {
		error: "unauthorized",
	});
	await request("/draft.txt", 404);
	const token = await seed(mf, "Yuki Mori");
	await readiness({ BOOTSTRAP_EMAIL: undefined }, 204);
	for (const variant of missing) await readiness(variant, 503);
	assert.equal(mf.messages.length, 1);
	const html = await request("/", 200, token);
	assert.match(html, /href="\/account"/);
	assert.doesNotMatch(html, /Session details|Local preview/);
	assert.match(html, /data-screen="feed"/);
	assert.match(html, /New post/);
	assert.match(html, /property="og:image" content="\/img\/social-card.png"/);
	assert.match(html, /property="og:site_name" content="zudo-team-posts"/);
	assert.match(html, /name="twitter:card" content="summary_large_image"/);
	assert.match(html, /rel="icon" href="\/favicon.svg"/);
	assert.match(await request("/team.css", 200), /\.flex\s*\{/);
	assert.match(
		await request("/favicon.svg", 200),
		/prefers-color-scheme: dark/,
	);
	const social = await fetch(new URL("/img/social-card.png", url));
	assert.equal(social.status, 200);
	const png = Buffer.from(await social.arrayBuffer());
	assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
	assert.equal(png.readUInt32BE(16), 1200);
	assert.equal(png.readUInt32BE(20), 630);
	assert.deepEqual(JSON.parse(await request("/", 401)), {
		error: "unauthorized",
	});
	await db.prepare("UPDATE session SET expiresAt=0").run();
	await request("/", 401, token);
	await migrate(db, true);
	await request("/ready", 503);
	await migrate(db);
	await request("/", 401, token);
	await db.prepare("UPDATE tp_migrations SET checksum='changed'").run();
	await assert.rejects(migrate(db), /checksum mismatch/);
});
test("packaged auth, concurrent enrollment and membership changes", async (t) => {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const url = await mf.ready;
	const get = (path, cookie = "", accept = "application/json") =>
		fetch(new URL(path, url), {
			headers: { Cookie: cookie, Accept: accept },
			redirect: "manual",
		});
	const status = async (p, expected) => {
		const res = await p;
		assert.equal(res.status, expected);
		assert.equal(res.headers.get("cache-control"), "private, no-store");
		return res;
	};
	const send = (action, fields = {}, cookie) =>
		post(mf, { action, ...fields }, cookie);
	const anonymous = await status(get("/", "", "text/html"), 303);
	assert.match(anonymous.headers.get("location"), /^\/account\?back=/);
	await status(
		fetch(new URL("/account", url), {
			method: "POST",
			headers: { Origin: "https://example.test" },
			body: new URLSearchParams({
				action: "request",
				email: "admin@example.test",
			}),
		}),
		403,
	);
	await status(get("/", "preview=" + "a".repeat(64)), 401);
	const outsider = await status(
		send("request", { email: "unknown@example.test" }),
		303,
	);
	assert.equal(mf.messages.length, 0);
	const adminEmail = "admin@example.test";
	const requested = await status(send("request", { email: adminEmail }), 303);
	assert.equal(
		outsider.headers.get("location"),
		requested.headers.get("location"),
	);
	const race = async () => {
		const code = mf.messages.at(-1).code;
		const results = await Promise.all(
			[1, 2].map(() => send("verify", { code, back: "https://example.test/" })),
		);
		assert.deepEqual(results.map((r) => r.status).sort(), [303, 400]);
		const ok = results.find((r) => r.status === 303);
		assert.equal(ok.headers.get("location"), "/");
		assert.match(ok.headers.get("set-cookie"), /HttpOnly/i);
		assert.doesNotMatch(await ok.text(), /example.test|token/);
		return ok.headers.get("set-cookie").split(";")[0];
	};
	const admin = await race();
	const lookup = (email) =>
		db.prepare("SELECT id FROM user WHERE email=?").bind(email).first("id");
	const adminId = await lookup(adminEmail);
	assert.equal(
		(await db.prepare("SELECT count(*) AS n FROM tp_installation").first()).n,
		1,
	);
	await status(send("invite", { email: "expired@example.test" }, admin), 303);
	await db.prepare("UPDATE tp_codes SET expires=0").run();
	const expired = await status(
		send("verify", { code: mf.messages.at(-1).code }),
		400,
	);
	const feedback = await expired.text();
	assert.match(feedback, /invalid or expired/);
	assert.doesNotMatch(feedback, /example.test|Yuki Mori|Manage members/);
	assert.ok(!feedback.includes(mf.messages.at(-1).code));
	const memberEmail = "member@example.test";
	await status(send("invite", { email: memberEmail }, admin), 303);
	const member = await race();
	const memberId = await lookup(memberEmail);
	const env = await mf.getBindings();
	const viewsSeen = [];
	const capture = (props) => {
		viewsSeen.push(props);
		return "Rendered account";
	};
	const render = (route, cookie = "", form) =>
		handle(
			new Request(new URL(route === "home" ? "/" : "/account", url), {
				headers: { Cookie: cookie, Origin: url.origin },
				method: form ? "POST" : "GET",
				body: form ? new URLSearchParams(form) : undefined,
			}),
			env,
			route,
			{ home: capture, account: capture },
		);
	await status(render("home"), 401);
	assert.equal(viewsSeen.length, 0);
	await status(render("home", member), 200);
	assert.equal(viewsSeen[0].accountHref, "/account");
	assert.equal(viewsSeen[0].viewer.id, memberId);
	// A custom account view is the whole page; the frame is the default view's.
	assert.doesNotMatch(
		await (await status(render("account", member), 200)).text(),
		/class="rail"/,
	);
	assert.deepEqual(viewsSeen[1].members, []);
	await status(render("account", admin), 200);
	assert.equal(viewsSeen[2].members.length, 2);
	await status(
		render("account", admin, { action: "verify", code: "invalid" }),
		400,
	);
	assert.equal(viewsSeen[3].viewer, null);
	assert.deepEqual(viewsSeen[3].members, []);
	assert.equal(viewsSeen[3].feedback.target, "#code");
	await status(
		render("account", member, { action: "profile", name: "  " }),
		400,
	);
	assert.equal(viewsSeen[4].feedback.target, "#profile");
	await status(
		render("account", admin, { action: "invite", email: "invalid" }),
		400,
	);
	assert.equal(viewsSeen[5].feedback.target, "#members");

	await status(send("admin", { id: memberId }, member), 403);
	await status(send("invite", { email: "other@example.test" }, member), 403);
	await status(
		send(
			"profile",
			{ name: "Yuki Mori", intro: "日本語", avatar: "pine" },
			member,
		),
		303,
	);
	const profile = await (await status(get("/account", member), 200)).text();
	assert.match(profile, /日本語/);
	assert.doesNotMatch(profile, /Manage members|invite-dialog|@example.test/);
	assert.match(profile, /commandfor="profile-dialog" command="show-modal"/);
	assert.match(profile, /commandfor="profile-dialog" command="close"/);
	const image = "/account?image=" + memberId;
	await status(get(image), 401);
	await status(get(image, member), 200);
	await status(send("admin", { id: memberId }, admin), 303);
	const results = await Promise.all([
		send("member", { id: adminId }, admin),
		send("member", { id: memberId }, member),
	]);
	assert.deepEqual(results.map((r) => r.status).sort(), [303, 409]);
	const [remaining, demoted, demotedId] =
		results[0].status === 303
			? [member, admin, adminId]
			: [admin, member, memberId];
	await status(send("revoked", { id: demotedId }, remaining), 303);
	await status(get("/", demoted), 401);
	await status(get(image, demoted), 401);
	await status(get("/account?image=" + demotedId, remaining), 404);
	await status(get("/", remaining), 200);
	assert.equal(
		(
			await db
				.prepare("SELECT count(*) AS n FROM tp_audit WHERE event='revoked'")
				.first()
		).n,
		1,
	);
	const conflict = await status(
		send(
			"revoked",
			{ id: remaining === admin ? adminId : memberId },
			remaining,
		),
		409,
	);
	assert.match(await conflict.text(), /Make another member an administrator/);
	await status(send("logout", {}, remaining), 303);
	await status(get("/", remaining), 401);
	const activeEmail = remaining === admin ? adminEmail : memberEmail;
	await status(send("request", { email: activeEmail }), 303);
	const returned = await status(
		send("verify", { code: mf.messages.at(-1).code, back: "/account" }),
		303,
	);
	assert.equal(returned.headers.get("location"), "/account");
	await status(get("/", returned.headers.get("set-cookie").split(";")[0]), 200);
	assert.equal(
		(await db.prepare("SELECT count(*) AS n FROM tp_installation").first()).n,
		1,
	);
});

test("packaged mail failures and suppression are actionable only for administrators", async (t) => {
	let status = 204;
	const mf = await worker(false, () => status);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const admin = await seed(mf, "Synthetic admin");
	const email = "invited@example.test";
	const invite = () => post(mf, { action: "invite", email }, admin);
	const error = async (response, expected, pattern) => {
		assert.equal(response.status, expected);
		assert.equal(response.headers.get("cache-control"), "private, no-store");
		assert.equal(response.headers.get("location"), null);
		const body = await response.text();
		assert.match(body, pattern);
		assert.match(body, /role="alert".*autofocus/);
		assert.ok(!body.includes(email));
		assert.ok(!body.includes(mf.messages.at(-1).code));
	};
	status = 503;
	await error(await invite(), 503, /one minute/);
	assert.equal(mf.messages.length, 2);
	await error(await invite(), 409, /No new invitation/);
	assert.equal(mf.messages.length, 2);
	const generic = async (address) => {
		const result = await post(mf, { action: "request", email: address });
		assert.equal(result.status, 303);
		assert.equal(result.headers.get("cache-control"), "private, no-store");
		assert.equal(await result.text(), "");
		assert.equal(result.headers.get("location"), "/account?sent=1&back=%2F");
		const notice = await fetch(
			new URL(result.headers.get("location"), await mf.ready),
		);
		const text = await notice.text();
		assert.match(text, /If eligible/);
		assert.doesNotMatch(
			text,
			/example.test|one minute|No new invitation|mail service/i,
		);
		return text;
	};
	const guest = await generic("unknown@example.test");
	assert.equal(await generic("admin@example.test"), guest);
	assert.equal(mf.messages.length, 3);
	assert.equal(await generic("admin@example.test"), guest);
	assert.equal(mf.messages.length, 3);
	await db
		.prepare("UPDATE tp_codes SET expires=expires-61 WHERE consumed IS NULL")
		.run();
	status = 204;
	assert.equal(await generic("admin@example.test"), guest);
	assert.equal(mf.messages.length, 4);
	await db.prepare("UPDATE tp_invitations SET issued=issued-61").run();
	const generation = await db
		.prepare("SELECT id FROM tp_invitations")
		.first("id");
	const accepted = await post(mf, { action: "resend", id: generation }, admin);
	assert.equal(accepted.status, 303);
	const target = new URL(accepted.headers.get("location"), await mf.ready);
	const notice = accepted.headers.get("set-cookie");
	assert.match(notice, /HttpOnly; SameSite=Strict/);
	const confirmation = await fetch(target, {
		headers: { Cookie: admin + "; " + notice.split(";")[0] },
	});
	assert.match(confirmation.headers.get("set-cookie"), /Max-Age=0/);
	assert.doesNotMatch(
		await (await fetch(target, { headers: { Cookie: admin } })).text(),
		/mail service accepted/,
	);
	assert.match(await confirmation.text(), /mail service accepted/);
	assert.doesNotMatch(
		await (await fetch(target)).text(),
		/mail service accepted/,
	);
	assert.equal(mf.messages.length, 5);
	await error(await invite(), 409, /No new invitation/);
	assert.equal(mf.messages.length, 5);
});

test("synthetic client requires a loopback origin", async () => {
	await assert.rejects(
		post({ ready: new URL("https://example.test") }, { action: "logout" }),
		/requires loopback/,
	);
});
