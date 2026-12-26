import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { migrate, worker } from "../scripts/local.mjs";

const password = "synthetic local gate passphrase";
const redirect = "https://client.example.test/callback";
const clients = [
	{ id: "notes", redirect, scopes: ["read", "draft", "publish"] },
];
const html = { Accept: "text/html" };
const siteLocked = { error: "site_password_required" };
// The initializer suite reruns this file against a generated, gated host.
const generated =
	process.env.PROTOCOL_GENERATED === "1"
		? await import(pathToFileURL(join(process.cwd(), "local.mjs")))
		: null;

async function start(t, { gate = true, ...options } = {}) {
	const mf = generated
		? await generated.worker(false, clients)
		: await worker(
				false,
				undefined,
				clients,
				undefined,
				gate ? { password, ...options } : undefined,
			);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await (generated?.migrate ?? migrate)(db);
	const { origin } = await mf.ready;
	const request = (path, { cookie, headers, ...init } = {}) =>
		fetch(origin + path, {
			redirect: "manual",
			...init,
			headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers },
		});
	const form = (path, values, cookie) =>
		request(path, {
			method: "POST",
			cookie,
			headers: { Origin: origin, ...html },
			body: new URLSearchParams(values),
		});
	const cookieOf = (response) =>
		response.headers.get("set-cookie").split(";")[0];
	let pass = "";
	if (gate) pass = cookieOf(await form("/__site-gate", { password }));
	const signIn = async (email) => {
		await form("/account", { action: "request", email }, pass);
		return cookieOf(
			await form(
				"/account",
				{ action: "verify", code: mf.messages.at(-1).code },
				pass,
			),
		);
	};
	const admin = await signIn("admin@example.test");
	const joined = [pass, admin].filter(Boolean).join("; ");
	await form("/account", { action: "profile", name: "Yuki Mori" }, joined);
	return { mf, db, origin, request, form, cookieOf, pass, admin, joined };
}
function authorization(origin, { resource = "/api/mcp", scope = "read" } = {}) {
	const verifier = randomBytes(40).toString("base64url");
	const shared = {
		client_id: "notes",
		redirect_uri: redirect,
		resource: origin + resource,
	};
	const query = new URLSearchParams({
		...shared,
		response_type: "code",
		state: "synthetic-state",
		scope,
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		code_challenge_method: "S256",
	});
	return {
		path: "/oauth/authorize?" + query,
		query,
		exchange: {
			...shared,
			code_verifier: verifier,
			grant_type: "authorization_code",
		},
	};
}
async function returned(response) {
	assert.equal(response.status, 200);
	const link = (await response.text()).match(/href="(https:[^"]+)"/);
	return new URL(link[1].replaceAll("&amp;", "&")).searchParams;
}
// Follows only what discovery returns, as a client that knows just the MCP URL.
async function connect(f, options) {
	return (await approve(f, options)).access_token;
}
async function approve(f, { scope, grant, cookie, resource, pass }) {
	const flow = authorization(f.origin, { scope, resource });
	const params = await returned(
		await f.form(
			flow.path,
			{
				decision: "allow",
				...Object.fromEntries(grant.split(" ").map((s) => [s, "yes"])),
			},
			cookie,
		),
	);
	assert.equal(params.get("state"), "synthetic-state");
	assert.equal(params.get("iss"), f.origin);
	const response = await f.request("/oauth/token", {
		method: "POST",
		cookie: pass,
		body: new URLSearchParams({ ...flow.exchange, code: params.get("code") }),
	});
	assert.equal(response.status, 200);
	const result = await response.json();
	const offline = scope.includes("offline_access") ? " offline_access" : "";
	assert.equal(result.scope, grant + offline);
	assert.equal(result.expires_in, 900);
	return result;
}
const rpc = (f, token, method, params, headers = {}) =>
	f.request("/api/mcp", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			...(token ? { Authorization: "Bearer " + token } : {}),
			...headers,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
	});
async function call(f, token, name, args) {
	const response = await rpc(f, token, "tools/call", { name, arguments: args });
	assert.equal(response.status, 200);
	const { result } = await response.json();
	return { ...result, data: JSON.parse(result.content[0].text) };
}
function challenged(response, origin, rejected = true) {
	assert.equal(response.status, 401);
	assert.equal(
		response.headers.get("www-authenticate"),
		`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp"${rejected ? ', error="invalid_token"' : ""}`,
	);
	assert.equal(response.headers.get("cache-control"), "private, no-store");
}

test("a gated site connects an MCP client through OAuth without the site password", async (t) => {
	const f = await start(t);
	const { origin } = f;
	const seeded = await connect(f, {
		scope: "read publish",
		grant: "publish",
		cookie: f.joined,
	});
	const article = await call(f, seeded, "publish", {
		key: "seed-1",
		title: "Studio journal",
		body: "Synthetic body",
	});

	// Discovery starts from the challenge on the endpoint itself.
	const first = await rpc(f, null, "initialize", {});
	challenged(first, origin, false);
	const metadataUrl = first.headers
		.get("www-authenticate")
		.match(/resource_metadata="([^"]+)"/)[1];
	const resource = await (await fetch(metadataUrl)).json();
	assert.equal(resource.resource, origin + "/api/mcp");
	const issuer = resource.authorization_servers[0];
	const discovery = await fetch(
		issuer + "/.well-known/oauth-authorization-server",
	);
	assert.equal(discovery.headers.get("cache-control"), "private, no-store");
	const server = await discovery.json();
	assert.equal(server.authorization_endpoint, origin + "/oauth/authorize");
	assert.equal(server.token_endpoint, origin + "/oauth/token");
	assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);
	assert.equal(server.authorization_response_iss_parameter_supported, true);

	// The member signs in on the authorization page, still without a site pass.
	const flow = authorization(origin, { scope: "read draft publish" });
	const prompt = await f.request(flow.path, { headers: html });
	assert.equal(prompt.status, 200);
	assert.equal(prompt.headers.get("cache-control"), "private, no-store");
	const signIn = await prompt.text();
	assert.match(signIn, /<h1>Sign in<\/h1>/);
	assert.match(signIn, /Sign in to review access for notes\./);
	// Without a site pass only the plain stylesheet opens.
	assert.match(signIn, /href="\/team\.css"/);
	assert.doesNotMatch(signIn, /view=stylesheet/);
	assert.doesNotMatch(signIn, /Allow selected|Site password|invitation code/);
	const sent = await f.form(flow.path, {
		action: "request",
		email: "admin@example.test",
	});
	// codes.test.mjs checks how long the answers take.
	const unknown = await f.form(flow.path, {
		action: "request",
		email: "nobody@example.test",
	});
	for (const response of [sent, unknown]) {
		assert.equal(response.status, 303);
		assert.equal(response.headers.get("location"), flow.path + "&sent=1");
		assert.equal(response.headers.get("set-cookie"), null);
	}
	assert.match(
		await (await f.request(flow.path + "&sent=1", { headers: html })).text(),
		/If this address can sign in, a code is on its way\./,
	);
	const wrong = await f.form(flow.path, {
		action: "verify",
		code: "0".repeat(32),
	});
	assert.equal(wrong.status, 400);
	assert.match(await wrong.text(), /role="alert"[^>]*>That code is invalid/);
	// Consent cannot be posted before sign-in, nor after the session ended.
	const late = await f.form(flow.path, { decision: "allow", read: "yes" });
	assert.equal(late.status, 401);
	assert.match(
		await late.text(),
		/>Sign in again to continue\.<[\s\S]*name="action" value="request"/,
	);
	const mail = f.mf.messages.at(-1);
	const { code } = mail;
	assert.ok(mail.text.includes(code));
	assert.doesNotMatch(
		mail.text + mail.html,
		/#code=/,
		"the code is for this page",
	);
	const verified = await f.form(flow.path + "&sent=1", {
		action: "verify",
		code,
	});
	assert.equal(verified.status, 303);
	assert.equal(verified.headers.get("location"), flow.path);
	const member = f.cookieOf(verified);
	assert.doesNotMatch(verified.headers.get("set-cookie"), /site-gate/);
	assert.equal(
		(await f.form(flow.path, { action: "verify", code })).status,
		400,
		"a code works once",
	);

	// A sign-in form that another tab still shows.
	const second = await f.form(flow.path, { action: "verify", code }, member);
	assert.equal(second.status, 303);
	assert.equal(second.headers.get("location"), flow.path);

	const consent = await f.request(flow.path, { cookie: member, headers: html });
	assert.equal(consent.status, 200);
	assert.match(await consent.text(), /as Yuki Mori for up to 30 days\?/);
	const denied = await returned(
		await f.form(flow.path, { decision: "deny" }, member),
	);
	assert.equal(denied.get("error"), "access_denied");
	assert.equal(denied.get("code"), null);

	// The member narrows the request to reading.
	const read = await connect(f, {
		scope: "read draft publish",
		grant: "read",
		cookie: member,
	});
	const initialized = await rpc(f, read, "initialize", {
		protocolVersion: "2025-11-25",
		capabilities: {},
		clientInfo: { name: "test", version: "1" },
	});
	assert.equal(initialized.status, 200);
	assert.equal(initialized.headers.get("cache-control"), "private, no-store");
	assert.match(initialized.headers.get("vary"), /Cookie/);
	assert.equal((await initialized.json()).result.protocolVersion, "2025-11-25");
	const listed = await (await rpc(f, read, "tools/list", {})).json();
	assert.deepEqual(
		listed.result.tools.map((tool) => tool.name),
		["authoring_guide", "search", "fetch"],
	);
	const found = await call(f, read, "search", { q: "Studio" });
	assert.deepEqual(
		found.data.items.map((item) => item.id),
		[article.data.id],
	);
	assert.equal(
		(await call(f, read, "fetch", { id: article.data.id })).data.body,
		"Synthetic body",
	);
	const posts = () =>
		f.db.prepare("SELECT count(*) AS n FROM tp_posts").first("n");
	const before = await posts();
	for (const name of ["create_draft", "update", "publish"]) {
		const refused = await call(f, read, name, {
			key: "write-1",
			title: "No",
			body: "No",
		});
		assert.equal(refused.isError, true, name);
		assert.equal(refused.data.status, 403, name);
	}
	assert.equal(await posts(), before);
	// Clients probe for an event stream; the answer must not look like sign-in.
	const stream = await f.request("/api/mcp", {
		headers: { Authorization: "Bearer " + read, Accept: "text/event-stream" },
	});
	assert.equal(stream.status, 405);

	// Neither the member session nor the token opens anything else.
	for (const [path, init] of [
		["/", { headers: html }],
		["/?view=feed", { headers: html }],
		["/account", { headers: html }],
		["/connections", { headers: html }],
		["/public", { headers: html }],
		["/api/v1", {}],
		["/api/v1/search?q=Studio", {}],
		["/api/v1/publish", { method: "POST", body: "{}" }],
		["/api/mcp/", {}],
		["/api/auth/callback/google?state=x&code=y", {}],
		["/.well-known/oauth-protected-resource/api/v1", {}],
		["/.well-known/oauth-protected-resource", {}],
		["/public/images/0123/asset.png", {}],
		["/__zfb/routes.json", {}],
		["/oauth/token", {}],
	]) {
		const response = await f.request(path, {
			...init,
			cookie: member,
			headers: { ...init.headers, Authorization: "Bearer " + read },
		});
		assert.equal(response.status, 401, path);
		const body = await response.text();
		if (init.headers === html && !path.startsWith("/api/"))
			assert.match(body, /<h1>Site password<\/h1>/, path);
		else assert.deepEqual(JSON.parse(body), siteLocked, path);
	}

	// Cookies never stand in for a token, with or without the site pass.
	for (const cookie of [f.pass, member, f.joined])
		challenged(
			await rpc(f, null, "tools/list", {}, { Cookie: cookie }),
			origin,
			false,
		);
	for (const token of ["invalid", "a".repeat(72)])
		challenged(await rpc(f, token, "tools/list", {}), origin);

	const digest = createHash("sha256").update(read).digest("base64url");
	const row = (sql) => f.db.prepare(sql).bind(digest).run();
	await row("UPDATE tp_connections SET expires=0 WHERE token_digest=?");
	challenged(await rpc(f, read, "tools/list", {}), origin);
	// A token issued for another environment's origin fails in this one.
	await f.db
		.prepare(
			"UPDATE tp_connections SET expires=?,resource='https://other.example.test/api/mcp' WHERE token_digest=?",
		)
		.bind(Date.now() + 900000, digest)
		.run();
	challenged(await rpc(f, read, "tools/list", {}), origin);
	await f.db
		.prepare("UPDATE tp_connections SET resource=? WHERE token_digest=?")
		.bind(origin + "/api/mcp", digest)
		.run();
	assert.equal((await rpc(f, read, "tools/list", {})).status, 200);
	const id = await f.db
		.prepare("SELECT id FROM tp_connections WHERE token_digest=?")
		.bind(digest)
		.first("id");
	assert.equal(
		(await f.form("/connections?manage=" + id, { confirm: id }, f.joined))
			.status,
		200,
	);
	challenged(await rpc(f, read, "tools/list", {}), origin);
	assert.equal((await rpc(f, seeded, "tools/list", {})).status, 200);
});

test("the page of an app renews the session of the member, also without a pass", async (t) => {
	const f = await start(t);
	await f.db
		.prepare("UPDATE session SET expiresAt=?")
		.bind(new Date(Date.now() + 600000).toISOString())
		.run();
	const page = await f.request(authorization(f.origin).path, {
		cookie: f.admin,
		headers: html,
	});
	assert.equal(page.status, 200);
	const [renewed, ...others] = page.headers.getSetCookie();
	assert.deepEqual(others, []);
	assert.ok(renewed.startsWith(f.admin + "; Max-Age=2592000;"), renewed);
});

test("the MCP flow opens no REST grant, enrollment or malformed request", async (t) => {
	const f = await start(t);
	const rest = authorization(f.origin, { resource: "/api/v1" });
	const page = await f.request(rest.path, { headers: html, cookie: f.admin });
	assert.equal(page.status, 401);
	const locked = await page.text();
	assert.match(locked, /<h1>Site password<\/h1>/);
	assert.ok(locked.includes(`name="back" value="${rest.path.replaceAll("&", "&amp;")}"`));
	assert.equal(
		(await f.form(rest.path, { decision: "allow", read: "yes" }, f.admin))
			.status,
		401,
	);
	const params = await returned(
		await f.form(rest.path, { decision: "allow", read: "yes" }, f.joined),
	);
	const body = { ...rest.exchange, code: params.get("code") };
	const exchange = (cookie) =>
		f.request("/oauth/token", {
			method: "POST",
			cookie,
			body: new URLSearchParams(body),
		});
	const refusal = await exchange();
	assert.equal(refusal.status, 401);
	assert.deepEqual(await refusal.json(), siteLocked);
	const issued = await exchange(f.pass);
	assert.equal(issued.status, 200, "the refused exchange kept the code");
	const token = (await issued.json()).access_token;
	challenged(await rpc(f, token, "tools/list", {}), f.origin);

	const mcp = authorization(f.origin);
	for (const change of [
		(q) => q.set("client_id", "unknown"),
		(q) => q.set("redirect_uri", "https://other.example.test/callback"),
		(q) => q.set("code_challenge_method", "plain"),
		(q) => q.delete("code_challenge"),
		(q) => q.delete("state"),
		(q) => q.set("scope", "admin"),
	]) {
		const query = new URLSearchParams(mcp.query);
		change(query);
		const response = await f.request("/oauth/authorize?" + query, {
			headers: html,
		});
		assert.equal(response.status, 400, String(query));
		assert.doesNotMatch(await response.text(), /Sign in/);
	}
	for (const change of [
		(q) => q.append("resource", f.origin + "/api/v1"),
		(q) => q.set("resource", "https://other.example.test/api/mcp"),
		(q) => q.set("resource", f.origin + "/api/mcp/"),
		(q) => q.delete("resource"),
	]) {
		const query = new URLSearchParams(mcp.query);
		change(query);
		const response = await f.request("/oauth/authorize?" + query);
		assert.equal(response.status, 401, String(query));
		assert.deepEqual(await response.json(), siteLocked);
	}
	assert.equal(
		(
			await f.request(mcp.path, {
				method: "POST",
				headers: { Origin: "https://other.example.test" },
				body: new URLSearchParams({ action: "request" }),
			})
		).status,
		403,
	);
	// An invitation still needs the site: this page signs in existing members only.
	await f.form(
		"/account",
		{ action: "invite", email: "new@example.test" },
		f.joined,
	);
	const invitation = f.mf.messages.at(-1);
	assert.equal(invitation.email, "new@example.test");
	const refused = await f.form(mcp.path, {
		action: "verify",
		code: invitation.code,
	});
	assert.equal(refused.status, 400);
	assert.equal(refused.headers.get("set-cookie"), null);
	assert.equal(
		(
			await f.form(
				"/account",
				{ action: "verify", code: invitation.code },
				f.pass,
			)
		).status,
		303,
		"the refusal kept the invitation usable",
	);
});

test("a connection renews itself for 30 days and a stolen refresh token ends it", async (t) => {
	const f = await start(t);
	const day = 86400000;
	const metadata = await (
		await f.request("/.well-known/oauth-authorization-server")
	).json();
	assert.deepEqual(metadata.grant_types_supported, [
		"authorization_code",
		"refresh_token",
	]);
	assert.ok(metadata.scopes_supported.includes("offline_access"));
	const resource = await (
		await f.request("/.well-known/oauth-protected-resource/api/mcp")
	).json();
	assert.ok(!resource.scopes_supported.includes("offline_access"));

	const send = (refresh_token, extra = {}, init = {}) =>
		f.request("/oauth/token", {
			method: "POST",
			...init,
			body: new URLSearchParams({
				grant_type: "refresh_token",
				client_id: "notes",
				refresh_token,
				...extra,
			}),
		});
	const renew = async (token, extra) => {
		const response = await send(token, extra);
		assert.equal(response.status, 200);
		assert.equal(response.headers.get("cache-control"), "private, no-store");
		return response.json();
	};
	const refused = async (response, error = "invalid_grant", status = 400) => {
		assert.equal(response.status, status);
		assert.deepEqual(await response.json(), { error });
	};
	const works = async (token, expected = 200) =>
		assert.equal((await rpc(f, token, "tools/list", {})).status, expected);
	const idOf = (tokens) => tokens.refresh_token.split(".")[0];
	const row = (tokens) =>
		f.db
			.prepare("SELECT * FROM tp_connections WHERE id=?")
			.bind(idOf(tokens))
			.first();
	const set = (tokens, values) =>
		f.db
			.prepare(`UPDATE tp_connections SET ${values} WHERE id=?`)
			.bind(idOf(tokens))
			.run();
	const open = () =>
		approve(f, {
			scope: "read draft publish offline_access",
			grant: "read",
			cookie: f.joined,
		});

	// The permission page doesn't offer offline_access as a permission.
	const { path } = authorization(f.origin, { scope: "read offline_access" });
	const consent = await (await f.request(path, { cookie: f.joined })).text();
	assert.equal(consent.match(/type="checkbox"/g).length, 1);
	for (const scope of ["offline_access", "read offline_access offline_access"])
		assert.equal(
			(
				await f.request(authorization(f.origin, { scope }).path, {
					cookie: f.joined,
				})
			).status,
			400,
			scope,
		);

	const first = await open();
	const { ends } = await row(first);
	assert.ok(Math.abs(ends - Date.now() - 30 * day) < 60000);
	for (const secret of [first.access_token, first.refresh_token])
		assert.ok(!JSON.stringify(await row(first)).includes(secret));

	// An expired access token is replaced; a wider scope is not granted.
	await set(first, "expires=0");
	challenged(await rpc(f, first.access_token, "tools/list", {}), f.origin);
	const second = await renew(first.refresh_token, { scope: "read publish" });
	assert.equal(second.scope, "read offline_access");
	assert.equal(second.expires_in, 900);
	assert.notEqual(second.refresh_token, first.refresh_token);
	await works(second.access_token);
	await works(first.access_token, 401);
	assert.equal(
		(await call(f, second.access_token, "publish", { key: "a" })).data.status,
		403,
	);
	assert.equal((await row(first)).ends, ends, "renewal keeps the end date");

	// Parallel and repeated renewals get one pair; the replaced token overlaps.
	const both = await Promise.all([
		renew(second.refresh_token, { resource: f.origin + "/api/mcp" }),
		renew(second.refresh_token),
	]);
	assert.deepEqual(both[0], both[1]);
	const third = both[0];
	await works(third.access_token);
	await works(second.access_token);
	assert.deepEqual(await renew(second.refresh_token), third);

	// Nothing but the right client, resource and channel can use it.
	await refused(await send(third.refresh_token, { client_id: "other" }));
	await refused(
		await send(third.refresh_token, { resource: f.origin + "/api/v1" }),
		"invalid_target",
	);
	await refused(
		await send(third.refresh_token, { client_id: "" }),
		"invalid_request",
	);
	const [id, turn, mac] = third.refresh_token.split(".");
	for (const forged of [
		[id, Number(turn) + 1, mac],
		[id, turn, "A".repeat(86)],
		[crypto.randomUUID(), turn, mac],
		[id, "0" + turn, mac],
		[third.access_token],
	])
		await refused(await send(forged.join(".")));
	await works(third.refresh_token, 401);
	await works(third.access_token);

	// A lost answer can be fetched again later, until its token is used.
	const fourth = await renew(third.refresh_token);
	await works(third.access_token);
	await set(first, "renewed=renewed-7200000,expires=0");
	await works(third.access_token, 401);
	assert.deepEqual(await renew(third.refresh_token), fourth);
	await works(fourth.access_token);

	// After that, the spent token ends the connection for both holders.
	const other = await open();
	await refused(await send(third.refresh_token));
	assert.equal(await row(first), null);
	await works(fourth.access_token, 401);
	await refused(await send(fourth.refresh_token));
	await works(other.access_token);

	// The listing keeps a connection whose access token has lapsed.
	await set(other, "expires=0");
	const listing = async () =>
		(await f.request("/connections", { cookie: f.joined })).text();
	const until = new Date((await row(other)).ends).toISOString().slice(0, 10);
	assert.ok((await listing()).includes(`Expires: <time datetime="${until}`));
	assert.ok((await listing()).includes(idOf(other)));
	const kept = await open();
	assert.ok(await row(other), "a new approval keeps renewable connections");

	// The last access token never outlives the 30 days.
	await set(other, `ends=${Date.now() + 100000}`);
	const last = await renew(other.refresh_token);
	assert.ok(last.expires_in <= 100);
	assert.ok((await row(other)).expires <= (await row(other)).ends);
	await set(other, "ends=1,expires=1");
	await refused(await send(last.refresh_token));
	assert.ok(!(await listing()).includes(idOf(other)));

	// Revoking stops both tokens.
	assert.equal(
		(
			await f.form(
				"/connections?manage=" + idOf(kept),
				{ confirm: idOf(kept) },
				f.joined,
			)
		).status,
		200,
	);
	await works(kept.access_token, 401);
	await refused(await send(kept.refresh_token));

	// REST grants renew only with the site pass.
	const rest = await approve(f, {
		scope: "read",
		grant: "read",
		cookie: f.joined,
		resource: "/api/v1",
		pass: f.pass,
	});
	assert.equal(rest.scope, "read");
	await refused(await send(rest.refresh_token), siteLocked.error, 401);
	assert.equal(
		(await send(rest.refresh_token, {}, { cookie: f.pass })).status,
		200,
	);

	// Losing membership ends every connection.
	await f.form(
		"/account",
		{ action: "invite", email: "member@example.test" },
		f.joined,
	);
	const joined = await f.form(
		"/account",
		{ action: "verify", code: f.mf.messages.at(-1).code },
		f.pass,
	);
	const member = await approve(f, {
		scope: "read",
		grant: "read",
		cookie: [f.pass, f.cookieOf(joined)].join("; "),
	});
	await works(member.access_token);
	await f.db
		.prepare("UPDATE tp_members SET role='revoked' WHERE role='member'")
		.run();
	assert.equal(await row(member), null);
	await refused(await send(member.refresh_token));
});

if (!generated) {
	test("the authorization page offers the sign-in methods of the site", async (t) => {
		const f = await start(t);
		const flow = authorization(f.origin);
		const password = "correct horse battery";
		const methods = (values) =>
			f.db.prepare(`UPDATE tp_sign_in SET ${values}`).run();
		await methods("password=1,code=0");
		await f.db.prepare("UPDATE tp_codes SET expires=0").run();
		await f.form(
			"/account",
			{ action: "reset-request", email: "admin@example.test" },
			f.pass,
		);
		const { code } = f.mf.messages.at(-1);
		const attempt = (value) =>
			f.form(flow.path, {
				action: "password",
				email: "admin@example.test",
				password: value,
			});
		const page = await (await f.request(flow.path, { headers: html })).text();
		assert.match(page, /name="password"/);
		assert.doesNotMatch(page, /Email me a code/);
		// Codes are off, and a password is set only behind the site password.
		for (const action of ["request", "verify", "reset", "reset-request"])
			assert.equal((await f.form(flow.path, { action, code })).status, 401);
		assert.equal(
			(await f.form("/account", { action: "reset", code, password }, f.pass))
				.status,
			303,
		);
		const wrong = await attempt("wrong");
		assert.equal(wrong.status, 401);
		assert.match(await wrong.text(), / value="admin@example\.test"/);
		const signedIn = await attempt(password);
		assert.equal(signedIn.status, 303);
		assert.equal(signedIn.headers.get("location"), flow.path);
		const consent = await f.request(flow.path, {
			cookie: f.cookieOf(signedIn),
			headers: html,
		});
		assert.match(await consent.text(), /Allow selected/);
		await methods("password=0,code=1");
		assert.equal((await attempt(password)).status, 401);
	});

	test("sign-in posts in the MCP flow are rate limited and a broken gate stays closed", async (t) => {
		const f = await start(t, { limit: 2 });
		const { path } = authorization(f.origin);
		const attempt = () =>
			f.form(path, { action: "verify", code: "0".repeat(32) });
		assert.equal((await attempt()).status, 400);
		assert.equal((await attempt()).status, 400);
		const limited = await attempt();
		assert.equal(limited.status, 429);
		assert.equal(limited.headers.get("retry-after"), "60");
		assert.match(
			await limited.text(),
			/Too many attempts[\s\S]*name="code"[\s\S]*Back to sign-in/,
			"the code still works after the minute",
		);

		const mf = await worker(false, undefined, clients, undefined, {
			password: "short",
		});
		t.after(() => mf.dispose());
		const { origin } = await mf.ready;
		for (const [target, method] of [
			["/api/mcp", "POST"],
			["/.well-known/oauth-authorization-server", "GET"],
			["/oauth/token", "POST"],
			[authorization(origin).path, "GET"],
		])
			assert.equal(
				(await fetch(origin + target, { method })).status,
				503,
				target,
			);
	});

	test("two installations never accept each other's MCP tokens", async (t) => {
		const [one, two] = [await start(t), await start(t)];
		const token = await connect(one, {
			scope: "read",
			grant: "read",
			cookie: one.admin,
		});
		assert.equal((await rpc(one, token, "tools/list", {})).status, 200);
		challenged(await rpc(two, token, "tools/list", {}), two.origin);
	});

	test("without a gate the same flow signs in on Your account", async (t) => {
		const f = await start(t, { gate: false });
		const flow = authorization(f.origin);
		const anonymous = await f.request(flow.path, { headers: html });
		assert.equal(anonymous.status, 303);
		const location = anonymous.headers.get("location");
		assert.equal(location, "/account?back=" + encodeURIComponent(flow.path));
		assert.match(
			await (await f.request(location, { headers: html })).text(),
			/name="back" value="\/oauth\/authorize\?client_id=notes&amp;/,
		);
		await f.form("/account", {
			action: "request",
			email: "admin@example.test",
		});
		assert.equal((await f.request(flow.path)).status, 401);
		const token = await connect(f, {
			scope: "read",
			grant: "read",
			cookie: f.admin,
		});
		assert.equal((await rpc(f, token, "tools/list", {})).status, 200);
		challenged(await rpc(f, null, "tools/list", {}), f.origin, false);
		challenged(
			await rpc(f, null, "tools/list", {}, { Cookie: f.admin }),
			f.origin,
			false,
		);
	});

	test("a gated visitor with a site pass uses the normal sign-in", async (t) => {
		const f = await start(t);
		const { path } = authorization(f.origin);
		const response = await f.request(path, { cookie: f.pass, headers: html });
		assert.equal(response.status, 303);
		assert.match(response.headers.get("location"), /^\/account\?back=/);
	});
}
