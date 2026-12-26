import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { migrate, worker } from "../scripts/local.mjs";
import { paths } from "../packages/zudo-team-posts/dist/writerbundle.js";

const password = "synthetic gate passphrase";
const html = { Accept: "text/html,application/xhtml+xml" };
const passFor = (secret, origin, expires) =>
	`v1.${expires}.${createHmac("sha256", secret)
		.update(`team-posts-site-gate/v1\n${origin}\n${expires}`)
		.digest("base64url")}`;
const now = () => Math.floor(Date.now() / 1000);
async function start(t, gate) {
	const mf = await worker(false, undefined, [], undefined, gate);
	t.after(() => mf.dispose());
	await migrate(await mf.getD1Database("DB"));
	const { origin } = await mf.ready;
	return { mf, origin };
}
function request(origin, path, { cookie = "", ...init } = {}) {
	return fetch(origin + path, {
		redirect: "manual",
		...init,
		headers: { ...(cookie ? { Cookie: cookie } : {}), ...init.headers },
	});
}
function login(origin, fields, headers = { Origin: origin }) {
	return request(origin, "/__site-gate", {
		method: "POST",
		headers,
		body: new URLSearchParams(fields),
	});
}
async function enter(origin, back = "/") {
	const res = await login(origin, { password, back });
	assert.equal(res.status, 303);
	return res.headers.get("set-cookie").split(";")[0];
}
function closed(res) {
	assert.equal(res.headers.get("cache-control"), "private, no-store");
	assert.match(res.headers.get("vary") ?? "", /Cookie/);
}

test("an http address leads to the same place on https", async (t) => {
	const site = "https://team.example.test";
	const plain = "http://team.example.test";
	for (const gate of [undefined, password]) {
		const extra = { BETTER_AUTH_URL: site };
		const mf = await worker(false, undefined, [], undefined, gate, extra);
		t.after(() => mf.dispose());
		await migrate(await mf.getD1Database("DB"));
		const ask = (address, init) =>
			mf.dispatchFetch(address, { redirect: "manual", ...init });
		for (const path of [
			"/",
			"/?view=post&id=a%20b&q=%E5%B7%9D",
			"/account",
			"/ready",
			"/public",
			"/api/v1",
		])
			for (const method of ["GET", "HEAD"]) {
				const res = await ask(plain + path, { method });
				assert.equal(res.status, 301, method + " " + path);
				assert.equal(res.headers.get("location"), site + path);
				assert.equal(res.headers.get("set-cookie"), null);
				closed(res);
			}
		// A form is not sent again, and another address is still refused.
		const body = new URLSearchParams({ action: "code" });
		const sent = await ask(plain + "/account", { method: "POST", body });
		assert.equal(sent.status, 403);
		for (const other of ["http://other.example.test/", plain + ":8080/"])
			assert.equal((await ask(other)).status, 403, other);
	}
});

test("an unset gate keeps the existing open behavior", async (t) => {
	const { origin } = await start(t);
	const home = await request(origin, "/", { headers: html });
	assert.equal(home.status, 303);
	assert.equal(home.headers.get("location"), "/account?back=%2F");
	assert.equal((await request(origin, "/team.css")).status, 200);
	assert.equal((await request(origin, "/ready")).status, 204);
	const unknown = await request(origin, "/__site-gate", { headers: html });
	assert.equal(unknown.status, 404);
	assert.doesNotMatch(await unknown.text(), /Site password/);
	const account = await (await request(origin, "/account")).text();
	assert.doesNotMatch(account, /Lock site/);
	const off = await start(t, { type: "off", password });
	assert.equal((await request(off.origin, "/", { headers: html })).status, 303);
});

test("the password gate guards pages, protocols, images and static files", async (t) => {
	const { mf, origin } = await start(t, { password });
	for (const path of [
		"/",
		"/?view=feed&x=1",
		"/account",
		"/public",
		"/oauth/authorize?client_id=notes&state=x",
	]) {
		const res = await request(origin, path, { headers: html });
		assert.equal(res.status, 401, path);
		closed(res);
		assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
		assert.equal(res.headers.get("x-robots-tag"), "noindex");
		const body = await res.text();
		assert.match(body, /<h1>Site password<\/h1>/);
		assert.match(body, /rel="icon" href="\/favicon.svg"/);
		assert.match(body, /action="\/__site-gate"/);
		assert.ok(
			body.includes(`name="back" value="${path.replaceAll("&", "&amp;")}"`),
			path,
		);
		assert.doesNotMatch(body, /<script/);
	}
	const head = await request(origin, "/", { method: "HEAD", headers: html });
	assert.equal(head.status, 401);
	assert.equal(await head.text(), "");
	for (const [path, init] of [
		["/api/v1", {}],
		["/?view=navigation", {}],
		["/api/v1/search?q=x", {}],
		["/.well-known/oauth-protected-resource/api/v1", {}],
		["/oauth/authorize", {}],
		["/oauth/token", {}],
		["/public/images/0123/asset.png", { headers: { Accept: "image/*" } }],
		["/__zfb/routes.json", {}],
		["/", { method: "POST", headers: { Origin: origin } }],
	]) {
		const res = await request(origin, path, init);
		assert.equal(res.status, 401, path);
		closed(res);
		assert.equal(res.headers.get("content-type"), "application/json", path);
		assert.deepEqual(await res.json(), { error: "site_password_required" });
	}
	// A form of a page that stayed open longer than its pass.
	const send = (path) =>
		request(origin, path, {
			method: "POST",
			headers: { Origin: origin, ...html },
			body: new URLSearchParams({ action: "star" }),
		});
	const late = await send("/?view=post&id=a1");
	assert.equal(late.status, 401);
	closed(late);
	const page = await late.text();
	assert.match(page, /What you sent was not saved\./);
	assert.ok(page.includes('name="back" value="/?view=post&amp;id=a1"'));
	assert.deepEqual(await (await send("/api/v1/posts")).json(), {
		error: "site_password_required",
	});
	// The MCP OAuth flow answers for itself; tests/mcp-gate.test.mjs covers it.
	const mcp = await request(origin, "/api/mcp", { method: "POST", body: "{}" });
	assert.equal(mcp.status, 401);
	closed(mcp);
	assert.match(mcp.headers.get("www-authenticate"), /^Bearer /);
	assert.deepEqual(await mcp.json(), { error: "unauthorized" });
	const machineHead = await request(origin, "/api/v1", { method: "HEAD" });
	assert.equal(machineHead.status, 401);
	assert.equal(await machineHead.text(), "");
	const css = await request(origin, "/team.css");
	assert.equal(css.status, 200);
	assert.match(css.headers.get("content-type"), /text\/css/);
	closed(css);
	const icon = await request(origin, "/favicon.svg");
	assert.equal(icon.status, 200);
	assert.match(await icon.text(), /prefers-color-scheme: dark/);
	closed(icon);
	assert.equal((await request(origin, "/img/social-card.png")).status, 401);
	assert.equal(
		(await request(origin, "/team-fonts/VT323-latin.woff2")).status,
		401,
	);
	assert.equal((await request(origin, "/ready")).status, 204);
	const other = await mf.dispatchFetch(
		origin.replace("127.0.0.1", "localhost") + "/",
		{ headers: html, redirect: "manual" },
	);
	assert.equal(other.status, 403);
	assert.equal(await other.text(), "");
});

test("login is same-origin, bounded and redirects only within the site", async (t) => {
	const { origin } = await start(t, { password, limit: 8 });
	for (const headers of [
		{},
		{ Origin: "https://other.example.test" },
		{ Origin: "null" },
	])
		assert.equal((await login(origin, { password }, headers)).status, 403);
	const json = await request(origin, "/__site-gate", {
		method: "POST",
		headers: { Origin: origin, "Content-Type": "application/json" },
		body: JSON.stringify({ password }),
	});
	assert.equal(json.status, 415);
	// A sender can leave the length out, which a stream does.
	const long = await request(origin, "/__site-gate", {
		method: "POST",
		headers: {
			Origin: origin,
			"Content-Type": "application/x-www-form-urlencoded",
		},
		body: new Blob(["x".repeat(16385)]).stream(),
		duplex: "half",
	});
	assert.equal(long.status, 413);
	const wrong = await login(origin, { password: "incorrect", back: "/public" });
	assert.equal(wrong.status, 401);
	closed(wrong);
	const body = await wrong.text();
	assert.match(body, /role="alert"[^>]*>That password did not match/);
	assert.match(body, /name="back" value="\/public"/);
	assert.equal(wrong.headers.get("set-cookie"), null);
	for (const [back, expected] of [
		["/?view=feed", "/?view=feed"],
		["//evil.example.test/x", "/"],
		["/\\evil.example.test", "/"],
		["https://evil.example.test/", "/"],
		["/%0d%0aSet-Cookie:x", "/%0d%0aSet-Cookie:x"],
		["/__site-gate/logout", "/"],
		["javascript:alert(1)", "/"],
	]) {
		const res = await login(origin, { password, back });
		assert.equal(res.status, 303, back);
		assert.equal(res.headers.get("location"), expected, back);
	}
	// Eight attempts were allowed in this window; the next one is refused unchecked.
	const limited = await login(origin, { password });
	assert.equal(limited.status, 429);
	assert.equal(limited.headers.get("retry-after"), "60");
	assert.match(await limited.text(), /Too many attempts/);
	assert.equal(limited.headers.get("set-cookie"), null);
});

test("a whole IPv6 network has few tries of the site password, but more than one address", async (t) => {
	const { origin } = await start(t, { password, limit: 3 });
	const guess = async (address) =>
		(
			await login(
				origin,
				{ password: "incorrect" },
				{ Origin: origin, "CF-Connecting-IP": address },
			)
		).status;
	for (const end of [":1", "2:3:4:51", ":abc1"])
		assert.equal(await guess("2001:db8:0:12:" + end), 401);
	for (const end of [":1", ":7:91", "a:b:c:d1"])
		assert.equal(await guess("2001:db8:0:12:" + end), 429);
	for (const other of ["2001:db8:0:12::2", "2001:db8:0:13::1", "203.0.113.1"])
		assert.equal(await guess(other), 401, other);
});

test("the site password leads on to a long address, and to the way back from Google", async (t) => {
	const { origin } = await start(t, { password });
	const long = "/?view=feed&q=" + "a%20".repeat(1500);
	assert.equal((await login(origin, { password, back: long })).headers.get("location"), long);
	const back = "/api/auth/callback/google?state=abc&code=4%2F0A";
	const page = await request(origin, back, { headers: html });
	assert.equal(page.status, 401);
	assert.match(await page.text(), /name="back" value="\/api\/auth\/callback\/google\?state=abc&(amp;)?code=4%2F0A"/);
	assert.equal((await login(origin, { password, back })).headers.get("location"), back);
});

test("the site pass is a scoped, expiring, password-bound cookie", async (t) => {
	const { origin } = await start(t, { password });
	const res = await login(origin, { password, back: "/" });
	const attributes = res.headers.get("set-cookie");
	assert.match(
		attributes,
		/^tp-site-gate=v1\.\d{10}\.[\w-]{43}; Path=\/; Max-Age=43200; HttpOnly; SameSite=Lax$/,
	);
	assert.doesNotMatch(attributes, /Domain|Secure/);
	const gate = attributes.split(";")[0];
	assert.ok(!gate.includes(password));
	const expires = Number(gate.split(".")[1]);
	assert.ok(Math.abs(expires - (now() + 43200)) < 5);
	assert.equal(
		gate.split("=")[1],
		passFor(password, origin, expires),
		"pass derivation",
	);
	const open = (cookie) => request(origin, "/team-pass-probe", { cookie });
	assert.equal((await open(gate)).status, 404);
	for (const cookie of [
		"tp-site-gate=" + passFor(password, origin, now() - 1),
		"tp-site-gate=" + passFor(password, origin, now() + 43200 * 30),
		"tp-site-gate=" + passFor("rotated passphrase value", origin, expires),
		"tp-site-gate=" +
			passFor(password, "https://staging.example.test", expires),
		gate.slice(0, -1) + (gate.endsWith("A") ? "B" : "A"),
		"__Host-" + gate,
		"tp-site-gate=",
	])
		assert.equal((await open(cookie)).status, 401, cookie);
	const out = await request(origin, "/__site-gate/logout", {
		method: "POST",
		headers: { Origin: origin },
	});
	assert.equal(out.status, 303);
	assert.equal(out.headers.get("location"), "/__site-gate");
	assert.equal(
		out.headers.get("set-cookie"),
		"tp-site-gate=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
	);
	assert.equal(
		(await request(origin, "/__site-gate/logout", { cookie: gate })).status,
		405,
	);
	assert.equal(
		(
			await request(origin, "/__site-gate/logout", {
				method: "POST",
				headers: { Origin: "https://other.example.test" },
			})
		).status,
		403,
	);
});

test("rotation and another environment invalidate existing passes", async (t) => {
	const first = await start(t, { password });
	const gate = await enter(first.origin);
	const rotated = await start(t, {
		password: "a rotated synthetic passphrase",
	});
	const value = gate.split("=")[1];
	const moved = "tp-site-gate=" + value;
	assert.equal(
		(await request(rotated.origin, "/", { cookie: moved, headers: html }))
			.status,
		401,
	);
	const same = await start(t, { password });
	assert.equal(
		(await request(same.origin, "/", { cookie: moved, headers: html })).status,
		401,
		"a pass for one origin never opens another",
	);
	const local = "tp-site-gate=" + passFor(password, same.origin, now() + 600);
	assert.equal(
		(await request(same.origin, "/", { cookie: local, headers: html })).status,
		303,
	);
});

test("fixed files are kept by the browser under the access rules of their address", async (t) => {
	const kept = "private, max-age=31536000, immutable";
	const { mf, origin } = await start(t, { password });
	const gate = await enter(origin);
	const post = (fields) =>
		request(origin, "/account", {
			method: "POST",
			cookie: gate,
			headers: { Origin: origin },
			body: new URLSearchParams(fields),
		});
	await post({ action: "request", email: "admin@example.test" });
	const session = await post({
		action: "verify",
		code: mf.messages.at(-1).code,
	});
	const member = `${gate}; ${session.headers.get("set-cookie").split(";")[0]}`;
	const open = ["font", "navigation", "search", "typography"];
	for (const [name, path] of Object.entries(paths)) {
		const locked = await request(origin, path);
		assert.equal(locked.status, 401, name);
		closed(locked);
		const guest = await request(origin, path, { cookie: gate });
		assert.equal(guest.status, open.includes(name) ? 200 : 401, name);
		if (!open.includes(name)) closed(guest);
		const own = await request(origin, path, { cookie: member });
		assert.equal(own.headers.get("cache-control"), kept, name);
		assert.equal(own.headers.get("vary"), null, name);
		const content = await own.text();
		for (const old of [path.replace(/v=.*/, "v=old"), path.split("&v=")[0]]) {
			const current = await request(origin, old, { cookie: member });
			assert.equal(current.headers.get("cache-control"), "private, no-store");
			assert.equal(await current.text(), content, old);
		}
	}
	const link = async (init) =>
		/<link rel="stylesheet" href="([^"]*(?:stylesheet|team\.css)[^"]*)"/
			.exec(await (await request(origin, "/account", init)).text())[1]
			.replace("&amp;", "&");
	const style = await link({ cookie: gate, headers: html });
	assert.match(style, /^\/\?view=stylesheet&v=[a-f0-9]{16}$/);
	assert.equal((await request(origin, style)).status, 401);
	const sheet = await request(origin, style, { cookie: gate });
	assert.equal(sheet.headers.get("cache-control"), kept);
	assert.equal(
		await sheet.text(),
		await (await request(origin, "/team.css")).text(),
	);
	// The password form is outside, so it names the file that opens without a pass.
	assert.equal(await link({ headers: html }), "/team.css");
	const page = await request(origin, "/", { cookie: member, headers: html });
	closed(page);
});

test("the password grants entry only, never member or protocol rights", async (t) => {
	const { mf, origin } = await start(t, { password });
	const gate = await enter(origin);
	const home = await request(origin, "/?view=write", {
		cookie: gate,
		headers: html,
	});
	assert.equal(home.status, 303);
	assert.equal(
		home.headers.get("location"),
		"/account?back=%2F%3Fview%3Dwrite",
	);
	const account = await request(origin, "/account", { cookie: gate });
	assert.equal(account.status, 200);
	const page = await account.text();
	assert.match(page, /<h1>Sign in<\/h1>/);
	assert.match(page, /action="\/__site-gate\/logout"/);
	for (const [path, init, status] of [
		["/api/v1", {}, 401],
		["/api/mcp", { method: "POST", body: "{}" }, 401],
		["/?view=public", { method: "POST", headers: { Origin: origin } }, 401],
		["/public", {}, 404],
	]) {
		const res = await request(origin, path, { cookie: gate, ...init });
		assert.equal(res.status, status, path);
		assert.doesNotMatch(res.headers.get("content-type") ?? "", /text\/html/);
	}
	// Member sign-in still needs its own code, behind the site pass.
	const anonymous = await request(origin, "/account", {
		method: "POST",
		headers: { Origin: origin },
		body: new URLSearchParams({
			action: "request",
			email: "admin@example.test",
		}),
	});
	assert.equal(anonymous.status, 401);
	const signIn = await fetch(origin + "/account", {
		method: "POST",
		redirect: "manual",
		headers: { Origin: origin, Cookie: gate },
		body: new URLSearchParams({
			action: "request",
			email: "admin@example.test",
		}),
	});
	assert.equal(signIn.status, 303);
	const verified = await fetch(origin + "/account", {
		method: "POST",
		redirect: "manual",
		headers: { Origin: origin, Cookie: gate },
		body: new URLSearchParams({
			action: "verify",
			code: mf.messages.at(-1).code,
		}),
	});
	assert.equal(verified.status, 303);
	const session = verified.headers.get("set-cookie").split(";")[0];
	// A member session without the site pass is still stopped at the gate.
	assert.equal(
		(await request(origin, "/?view=feed", { cookie: session, headers: html }))
			.status,
		401,
	);
	const both = `${gate}; ${session}`;
	assert.equal(
		(await request(origin, "/?view=feed", { cookie: both, headers: html }))
			.status,
		200,
	);
	// Member sign-out keeps the site pass; locking the site keeps nothing open.
	const signOut = await fetch(origin + "/account", {
		method: "POST",
		redirect: "manual",
		headers: { Origin: origin, Cookie: both },
		body: new URLSearchParams({ action: "logout" }),
	});
	assert.equal(signOut.status, 303);
	assert.doesNotMatch(signOut.headers.get("set-cookie") ?? "", /tp-site-gate/);
});

test("guest pages and images stay revocable behind the gate", async (t) => {
	const { mf, origin } = await start(t, { password });
	const gate = await enter(origin);
	const account = (values, cookie = "") =>
		request(origin, "/account", {
			method: "POST",
			cookie: [gate, cookie].filter(Boolean).join("; "),
			headers: { Origin: origin },
			body: new URLSearchParams(values),
		});
	await account({ action: "request", email: "admin@example.test" });
	const admin = (
		await account({ action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	assert.equal(
		(await account({ action: "profile", name: "Synthetic Admin" }, admin))
			.status,
		303,
	);
	const { memberArticles, memberMedia } = await import(
		"../packages/zudo-team-posts/dist/server.js"
	);
	const env = await mf.getBindings();
	const actor = new Request(origin, {
		method: "POST",
		headers: { origin, cookie: admin },
	});
	const image = await memberMedia(env, actor).upload(
		new File(
			[
				readFileSync(
					new URL(
						"../scripts/studio/zudo-team-posts-slack.png",
						import.meta.url,
					),
				),
			],
			"fixture.png",
			{ type: "image/png" },
		),
		"Synthetic label",
		"",
	);
	await memberArticles(env, actor).save(
		{
			title: "Studio pals journal",
			topic: "Studio",
			summary: "Synthetic",
			body: "日本語\n![Studio](asset:" + image + ")",
		},
		{ publish: true, expected: 0, key: crypto.randomUUID() },
	);
	const both = `${gate}; ${admin}`;
	const change = async (action, generation) => {
		const body = new URLSearchParams({ action, generation, ack: "yes" });
		const res = await request(origin, "/?view=public", {
			method: "POST",
			cookie: both,
			headers: { Origin: origin },
			body,
		});
		assert.equal(res.status, 303, action);
	};
	await change("enable", 0);
	const read = (path, cookie = gate) =>
		request(origin, path, { cookie, headers: { Accept: "*/*" } });
	const list = await (await read("/public")).text();
	const article = list.match(/href="(\/public\/articles\/[^"]+)"/)[1];
	const src = (await (await read(article)).text()).match(
		/src="(\/public\/images\/[^"]+)"/,
	)[1];
	const picture = await read(src);
	assert.equal(picture.status, 200);
	assert.equal(picture.headers.get("content-type"), "image/png");
	closed(picture);
	/** Asks as a page does, with or without the tag of the browser's copy. */
	const show = (cookie, tag) =>
		request(origin, src, {
			cookie,
			headers: {
				Accept: "image/*",
				"Sec-Fetch-Dest": "image",
				...(tag && { "If-None-Match": tag }),
			},
		});
	const tag = (await show(gate)).headers.get("etag");
	assert.equal((await show(gate, tag)).status, 304);
	const locked = await show("", tag);
	assert.equal(locked.status, 401);
	closed(locked);
	for (const path of ["/public", article, src]) {
		const res = await read(path, "");
		assert.equal(res.status, 401, path);
		assert.doesNotMatch(res.headers.get("content-type"), /html/);
	}
	await change("disable", 1);
	for (const path of ["/public", article, src])
		assert.equal((await read(path)).status, 404, path);
	assert.equal((await show(gate, tag)).status, 404);
});

test("a misconfigured gate fails closed", async (t) => {
	for (const gate of [
		{},
		{ password: "" },
		{ password: "   short    " },
		{ type: "on", password },
		{ type: "Password", password },
		{ password, assetsBinding: true },
		{ password, limit: false },
	]) {
		const { origin } = await start(t, gate);
		const label = JSON.stringify(gate);
		const page = await request(origin, "/", { headers: html });
		assert.equal(page.status, 503, label);
		closed(page);
		assert.match(await page.text(), /Site access is not configured/, label);
		const api = await request(origin, "/api/v1");
		assert.equal(api.status, 503, label);
		assert.deepEqual(await api.json(), { error: "site_unavailable" });
		assert.equal((await request(origin, "/ready")).status, 503, label);
		const attempt = await login(origin, { password: gate.password ?? "" });
		assert.equal(attempt.status, 503, label);
		assert.equal(attempt.headers.get("set-cookie"), null, label);
		const forged =
			"tp-site-gate=" + passFor(gate.password ?? "", origin, now() + 600);
		assert.equal(
			(await request(origin, "/", { cookie: forged, headers: html })).status,
			503,
			label,
		);
	}
});
