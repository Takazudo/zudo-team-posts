import assert from "node:assert/strict";
import test from "node:test";
import {
	handle,
	handleProtocol,
} from "../packages/zudo-team-posts/dist/server.js";
import { readable } from "../packages/zudo-team-posts/dist/failure.js";
import { report } from "../packages/zudo-team-posts/dist/report.js";
import { migrate, post, seed, worker } from "../scripts/local.mjs";

const browser = { accept: "text/html,application/xhtml+xml,*/*;q=0.8" };
const visible = (html) => html.slice(html.indexOf("<body>"));
function listen(t) {
	const lines = [];
	t.mock.method(console, "error", (...args) => lines.push(args.join(" ")));
	return lines;
}

test("a browser gets a page for every refusal, other clients the answer as it was", async (t) => {
	const mf = await worker();
	t.after(() => mf.dispose());
	await migrate(await mf.getD1Database("DB"));
	const admin = await seed(mf, "Synthetic Admin");
	await post(mf, { action: "invite", email: "member@example.test" }, admin);
	const joined = await post(mf, {
		action: "verify",
		code: mf.messages.at(-1).code,
	});
	const member = joined.headers.get("set-cookie").split(";")[0];
	const { origin } = await mf.ready;
	const ask = (path, init = {}) =>
		mf.dispatchFetch(origin + path, { redirect: "manual", ...init });
	const form = "application/x-www-form-urlencoded";
	for (const [path, status, init = {}] of [
		["/nope", 404],
		["/public/articles/missing", 404],
		["/account", 415, { method: "POST", type: "text/plain", body: "x" }],
		["/account", 413, { method: "POST", type: form, body: "x".repeat(17000) }],
		["/account", 405, { method: "PUT", body: "x" }],
		["/account", 403, { method: "POST", from: "https://other.example.test" }],
		["/account?mail=other", 400, { cookie: admin }],
		["/?view=team", 403, { cookie: member }],
		["/connections", 401, { method: "POST" }],
		["/oauth/authorize", 400],
	]) {
		const { method, body, cookie = "", type, from = origin } = init;
		const headers = {
			origin: from,
			cookie,
			...(type ? { "content-type": type } : {}),
		};
		const page = await ask(path, {
			method,
			body,
			headers: { ...headers, ...browser },
		});
		const name = `${method ?? "GET"} ${path}`;
		assert.equal(page.status, status, name);
		assert.equal(page.headers.get("cache-control"), "private, no-store", name);
		assert.match(page.headers.get("content-type"), /^text\/html/, name);
		const html = await page.text();
		assert.match(html, /<h1>[^<]+<\/h1>/, name);
		assert.match(html, /<a href="\/">Go to the top page<\/a>/, name);
		assert.doesNotMatch(html, /Synthetic Admin|Reference:/, name);
		const plain = await ask(path, { method, body, headers });
		assert.equal(plain.status, status, name);
		assert.doesNotMatch(plain.headers.get("content-type") ?? "", /html/, name);
		assert.doesNotMatch(await plain.text(), /</, name);
	}
	// A sender can leave the length out, which a stream does.
	const send = (path, cookie, size) =>
		ask(path, {
			method: "POST",
			headers: { origin, cookie, "content-type": form },
			body: new Blob(["x".repeat(size)]).stream(),
			duplex: "half",
		});
	for (const [path, limit, cookie = ""] of [
		["/account", 16384],
		["/?view=notifications", 1024, member],
		["/?view=public", 1024, admin],
		["/?view=sign-in", 1024, admin],
		["/?view=slack", 1024, admin],
	]) {
		assert.equal((await send(path, cookie, limit + 1)).status, 413, path);
		assert.notEqual((await send(path, cookie, limit)).status, 413, path);
	}
	// A private article and an address that never existed look the same. Only
	// the button to sign in repeats the address that was asked for.
	const text = async (path, back) => {
		const html = await (await ask(path, { headers: browser })).text();
		const field = `name="back" value="${back}"`;
		assert.equal(html.split(field).length, 2, path);
		return html.replace(field, "");
	};
	assert.equal(
		await text("/nope", "/?view=feed"),
		await text("/public/articles/missing", "/?view=post&amp;id=missing"),
	);
	// Protocol clients keep their answer even when they accept HTML.
	const api = await ask("/api/v1/nope", { headers: browser });
	assert.deepEqual(
		[api.status, await api.json()],
		[405, { error: "method_not_allowed" }],
	);
	const ready = await ask("/ready", { method: "POST", headers: browser });
	assert.equal(await ready.text(), "");
	const head = await ask("/nope", { method: "HEAD", headers: browser });
	assert.equal(head.status, 404);
	assert.match(head.headers.get("content-type"), /^text\/html/);
	assert.equal(await head.text(), "");
});

test("the link to try again stays on this site", async (t) => {
	listen(t);
	const page = await readable(
		new Request("https://team.example.test//other.example.test/x?y=1", {
			headers: browser,
		}),
		new Response(null, { status: 503 }),
	).text();
	assert.match(page, /href="\/other\.example\.test\/x\?y=1">Try again/);
});

test("the log names what a provider answered, without its text", (t) => {
	const lines = listen(t);
	for (const answer of [
		{
			status: 401,
			statusText: "",
			error: "invalid_client",
			error_description: "No client for kit@example.test",
		},
		{ status: 502, statusText: "Bad Gateway" },
		{ error: "kit@example.test" },
		"kit@example.test",
		undefined,
	])
		report("a sign-in", answer);
	assert.deepEqual(
		lines.map((line) => line.replace(/^Unexpected error \w{8} in a sign-in: /, "")),
		["Answered 401 invalid_client", "Answered 502", "object", "string", "undefined"],
	);
});

test("a failing database gives a page with the reference that the log holds", async (t) => {
	const lines = listen(t);
	const origin = "http://127.0.0.1";
	const secret = "0123456789abcdef0123456789abcdef";
	const failure = () =>
		Promise.reject(
			Error(
				`D1_ERROR: no such table near "Secret title" for kit@example.test at https://db.example.test/x?key=1 ${secret}`,
			),
		);
	const statement = {
		bind: () => statement,
		first: failure,
		all: failure,
		run: failure,
		raw: failure,
	};
	const env = {
		BETTER_AUTH_URL: origin,
		BETTER_AUTH_SECRET: secret,
		AGENT_CLIENTS: "[]",
		DB: { prepare: () => statement, batch: failure, exec: failure },
		MAIL: { fetch: failure },
		MEDIA: { head: failure },
	};
	for (const [path, route] of [
		["/?q=private-words", "GET /public"],
		["/public?q=private-words", "GET /public"],
		["/public/articles/private-id", "GET /public/articles/[slug]"],
	]) {
		lines.length = 0;
		const send = (headers) => {
			const request = new Request(origin + path, { headers });
			return path.startsWith("/public")
				? handleProtocol(request, env)
				: handle(request, env, "home");
		};
		const page = await send(browser);
		assert.equal(page.status, 503, path);
		const html = await page.text();
		const [, reference] = html.match(/Reference: <code>([a-f0-9]{8})<\/code>/);
		assert.match(html, />Try again<\/a>/);
		assert.equal(lines.length, 1, path);
		assert.ok(
			lines[0].startsWith(`Unexpected error ${reference} in ${route}: `),
			lines[0],
		);
		assert.match(lines[0], /D1_ERROR: no such table/);
		assert.doesNotMatch(
			lines[0] + visible(html).replace(/href="[^"]*"/g, ""),
			/Secret title|kit@|db\.example|0123456789|private-/,
		);
		const plain = await send({});
		assert.equal(plain.status, 503);
		assert.equal(await plain.text(), "");
	}
	// The public sign-in answer is the same when nothing could be sent.
	lines.length = 0;
	const methods = {
		first: async () => ({ google: 1, password: 0, code: 1 }),
	};
	const sending = {
		...env,
		DB: {
			...env.DB,
			prepare: (sql) =>
				sql.includes("tp_sign_in")
					? methods
					: sql.includes("tp_closure")
						? { first: async () => null }
						: statement,
		},
	};
	const sent = await handle(
		new Request(origin + "/account", {
			method: "POST",
			headers: { origin, "content-type": "application/x-www-form-urlencoded" },
			body: "action=request&email=kit%40example.test",
		}),
		sending,
		"account",
	);
	assert.equal(sent.status, 303);
	assert.equal(sent.headers.get("location"), "/account?sent=1&back=%2F");
	assert.equal(lines.length, 1);
	assert.doesNotMatch(lines[0], /kit@/);
});
