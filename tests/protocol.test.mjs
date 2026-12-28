import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { migrate, seed, post, worker } from "../scripts/local.mjs";

const redirect = "https://client.example.test/callback";
const scopes = ["read", "draft", "publish"];
const clients = ["notes", "notebook"].map((id) => ({ id, redirect, scopes }));
async function fixture(t) {
	const generated =
		process.env.PROTOCOL_GENERATED === "1"
			? await import(pathToFileURL(join(process.cwd(), "local.mjs")))
			: null;
	const mf = generated
		? await generated.worker(false, clients)
		: await worker(false, undefined, clients);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	const change = generated?.migrate ?? migrate;
	await change(db);
	const { origin } = await mf.ready;
	assert.equal((await fetch(origin + "/ready")).status, 204);
	const checksum = await db
		.prepare("SELECT checksum FROM tp_migrations WHERE id='0005'")
		.first("checksum");
	assert.equal(
		checksum,
		"9e511fc8f4a7b3203b7323e29100c727a562813aee73c6652886cc8ffdc25a62",
	);
	await db
		.prepare("UPDATE tp_migrations SET checksum='mismatch' WHERE id='0005'")
		.run();
	assert.equal((await fetch(origin + "/ready")).status, 503);
	await assert.rejects(change(db), /checksum/);
	await db
		.prepare("UPDATE tp_migrations SET checksum=? WHERE id='0005'")
		.bind(checksum)
		.run();
	const cookie = await seed(mf, "Yuki Mori");
	return { db, mf, cookie, origin };
}

test("packaged Worker uses scoped grants for REST and stateless MCP", async (t) => {
	const { db, mf, cookie, origin } = await fixture(t);
	const request = (path, options = {}) =>
		fetch(origin + path, { redirect: "manual", ...options });
	const form = (path, values, session = cookie) =>
		request(path, {
			method: "POST",
			body: new URLSearchParams(values),
			headers: { origin, cookie: session },
		});
	const consent = (resource, scope, client_id = "notes") => {
		const code_verifier = randomBytes(40).toString("base64url");
		const code_challenge = createHash("sha256")
			.update(code_verifier)
			.digest("base64url");
		const auth = {
			client_id,
			redirect_uri: redirect,
			resource: origin + resource,
		};
		return {
			path:
				"/oauth/authorize?" +
				new URLSearchParams({
					...auth,
					response_type: "code",
					state: "example",
					code_challenge,
					code_challenge_method: "S256",
					scope,
				}),
			exchange: { ...auth, code_verifier, grant_type: "authorization_code" },
		};
	};
	async function grant(
		resource,
		scope = scopes.join(" "),
		client = "notes",
		session = cookie,
	) {
		const { path, exchange } = consent(resource, scope, client);
		const response = await request(path, { headers: { cookie: session } });
		assert.equal(response.status, 200);
		assert.match(await response.text(), /Allow selected/);
		const decision = await form(
			path,
			{
				decision: "allow",
				...Object.fromEntries(scope.split(" ").map((s) => [s, "yes"])),
			},
			session,
		);
		const link = (await decision.text()).match(/href="(https:[^"]+)"/);
		assert.ok(link);
		const target = new URL(link[1].replaceAll("&amp;", "&"));
		assert.equal(target.searchParams.get("state"), "example");
		const body = { ...exchange, code: target.searchParams.get("code") };
		assert.equal(
			(
				await form(
					"/oauth/token",
					{ ...body, code_verifier: "a".repeat(43) },
					"",
				)
			).status,
			400,
		);
		const token = await form("/oauth/token", body, "");
		assert.equal(token.status, 200);
		assert.equal((await form("/oauth/token", body, "")).status, 400);
		const result = await token.json();
		assert.equal(result.scope, scope);
		return result.access_token;
	}
	const api = (path, token, data) =>
		request(path, {
			method: data ? "POST" : "GET",
			headers: {
				Authorization: "Bearer " + token,
				"Content-Type": "application/json",
			},
			body: JSON.stringify(data),
		});
	assert.equal(
		(await request("/.well-known/oauth-authorization-server")).status,
		200,
	);
	assert.equal(
		(
			await (
				await request("/.well-known/oauth-protected-resource/api/mcp")
			).json()
		).resource,
		origin + "/api/mcp",
	);
	assert.equal((await request("/api/v1/search")).status, 401);
	const narrow = consent("/api/v1", "read");
	assert.equal(
		(await form(narrow.path, { decision: "allow", publish: "yes" })).status,
		400,
	);
	assert.equal(
		(await request(narrow.path + "&scope=publish", { headers: { cookie } }))
			.status,
		400,
	);
	assert.equal(
		(
			await request(
				narrow.path.replace("client_id=notes", "client_id=unknown"),
				{ headers: { cookie } },
			)
		).status,
		400,
	);
	assert.equal(
		(
			await request(
				narrow.path.replace("client.example.test", "other.example.test"),
				{ headers: { cookie } },
			)
		).status,
		400,
	);
	const refusal = await form(narrow.path, { decision: "deny" });
	assert.match(await refusal.text(), /error=access_denied/);
	const rest = await grant("/api/v1"),
		mcp = await grant("/api/mcp");
	const rpc = async (method, params, token = mcp) =>
		(
			await api("/api/mcp", token, { jsonrpc: "2.0", id: 1, method, params })
		).json();
	const call = async (name, args, token) => {
		const result = (await rpc("tools/call", { name, arguments: args }, token))
			.result;
		return JSON.parse(result.content[0].text);
	};
	const { result: hello } = await rpc("initialize", {
		protocolVersion: "2025-11-25",
		capabilities: {},
		clientInfo: { name: "test", version: "1" },
	});
	assert.equal(hello.protocolVersion, "2025-11-25");
	assert.match(
		hello.instructions.slice(0, 512),
		/authoring_guide.+first write/,
	);
	const { tools } = (await rpc("tools/list", {})).result;
	const discovery = async (enabled) => {
		const result = (await rpc("tools/list", {})).result;
		for (const name of ["create_draft", "publish"])
			assert.equal(
				Object.hasOwn(
					result.tools.find((tool) => tool.name === name).inputSchema
						.properties,
					"agentName",
				),
				enabled,
			);
	};
	const decide = async (generation, enabled, session = cookie) =>
		(
			await form(
				"/?view=team",
				{ action: "identity", generation, enabled },
				session,
			)
		).status;
	await discovery(false);
	const foreign = await request("/?view=team", {
		method: "POST",
		headers: { cookie, origin: "https://foreign.example.test" },
		body: new URLSearchParams({
			action: "identity",
			generation: "0",
			enabled: "1",
		}),
	});
	assert.equal(foreign.status, 403);
	for (const body of [
		"action=identity&enabled=1&generation=00",
		"action=identity&enabled=1&enabled=0&generation=0",
		"action=identity&enabled=1&generation=0&extra=1",
		"action=identity&enabled=true&generation=0",
	])
		assert.equal((await form("/?view=team", body)).status, 400);
	assert.equal(
		(
			await form("/?view=team", {
				action: "identity",
				enabled: "1",
				generation: "0".repeat(1100),
			})
		).status,
		413,
	);
	assert.equal(await decide(0, 1), 303);
	await discovery(true);
	assert.deepEqual(
		tools.map((t) => [t.name, t.annotations]),
		[
			...["authoring_guide", "search", "fetch", "list_drafts"].map((name) => [
				name,
				{ readOnlyHint: true, openWorldHint: false },
			]),
			...[
				["create_draft", false, false],
				["update", true, false],
				["publish", true, true],
			].map(([name, destructiveHint, openWorldHint]) => [
				name,
				{
					readOnlyHint: false,
					idempotentHint: true,
					destructiveHint,
					openWorldHint,
				},
			]),
		],
	);
	for (const { description, inputSchema } of tools) {
		assert.match(description, /^Use this /);
		for (const property of Object.values(inputSchema.properties))
			assert.ok(property.description);
	}
	const { result: read } = await rpc("tools/call", {
		name: "authoring_guide",
		arguments: {},
	});
	assert.equal(read.isError, false);
	assert.match(read.content[0].text, /^# Writing articles for zudo-team-posts/);
	for (const method of [
		"notifications/initialized",
		"notifications/cancelled",
		"notifications/roots/list_changed",
		"notifications/unknown",
	]) {
		const heard = await api("/api/mcp", mcp, { jsonrpc: "2.0", method });
		assert.deepEqual([heard.status, await heard.text()], [202, ""], method);
	}
	const unnumbered = { jsonrpc: "2.0", id: null, method: "ping" };
	assert.equal(
		(await (await api("/api/mcp", mcp, unnumbered)).json()).error.code,
		-32600,
	);
	const broken = await request("/api/mcp", {
		method: "POST",
		headers: {
			Authorization: "Bearer " + mcp,
			"Content-Type": "application/json",
		},
		body: Buffer.from('{"jsonrpc":"2.0","id":1,"method":"\xff"}', "latin1"),
	});
	assert.equal((await broken.json()).error.code, -32700);
	const limited = await grant("/api/mcp", "read");
	assert.deepEqual(
		(await rpc("tools/list", {}, limited)).result.tools.map((t) => t.name),
		["authoring_guide", "search", "fetch"],
	);
	assert.equal(
		(
			await call(
				"publish",
				{ key: "one", title: "first", body: "body" },
				limited,
			)
		).status,
		403,
	);
	assert.equal((await call("search", { collection: "example" })).status, 400);
	assert.equal((await api("/api/v1/search", mcp)).status, 401);
	await db
		.prepare(
			"INSERT INTO tp_notification_policy VALUES(1,'synthetic',1,1,'all',80)",
		)
		.run();
	const input = {
		key: "example-1",
		title: "Release notes",
		body: "Ready",
		agentName: " Notebook ",
	};
	const publish = (data) => api("/api/v1/publish", rest, data);
	const readOnly = await grant("/api/v1", "read");
	const writer = await grant("/api/v1", "publish");
	for (const token of [readOnly, writer]) {
		const guide = await api("/api/v1/authoring_guide", token);
		assert.equal(guide.status, 200);
		assert.match(guide.headers.get("content-type"), /^text\/markdown/);
		assert.equal(await guide.text(), read.content[0].text);
	}
	assert.equal((await request("/api/v1/authoring_guide")).status, 401);
	assert.equal((await api("/api/v1/authoring_guide?x=1", rest)).status, 400);
	const bad = { key: "fix-1", title: "Fix", body: "One\n\n:::note\nTwo" };
	const refused = await call("create_draft", bad);
	assert.equal(refused.error, "invalid");
	assert.match(refused.message, /^Line 3: .+not closed\. Add :::/);
	const fixed = await call("create_draft", {
		...bad,
		body: bad.body + "\n:::",
	});
	assert.equal(fixed.version, 1);
	assert.match(
		(await call("create_draft", { ...bad, key: "fix-2", body: "[a](asset:b)" }))
			.message,
		/cannot attach/,
	);
	assert.match(
		(await call("create_draft", { key: "fix-3", title: "Fix" })).message,
		/^Add body$/,
	);
	const next = { ...bad, body: "Fixed", id: fixed.id, expected: 1 };
	for (const [name, args, message] of [
		["create_draft", { ...bad, body: "Other" }, /key was used/],
		["create_draft", { ...bad, key: "a:b" }, /^key must be 1 to 80/],
		["update", { ...next, key: "fix-4", expected: 9 }, /again with fetch/],
		["update", { ...next, key: "fix-5", id: "nothing" }, /not created by/],
		["publish", { ...next, key: "fix-6", agentName: "A" }, /out agentName/],
		["update", { ...next, key: "fix-7", topic: "x".repeat(81) }, /topic to 80/],
	])
		assert.match((await call(name, args)).message, message);
	assert.equal((await api("/api/v1/publish", readOnly, input)).status, 403);
	for (const extra of [
		{ owner: "member" },
		{ image: "icon" },
		{ agentName: " " },
	])
		assert.equal((await publish({ ...input, ...extra })).status, 400);
	const draft = await call("create_draft", input);
	assert.equal(draft.version, 1);
	const count = (table) =>
		db.prepare("SELECT COUNT(*) AS n FROM " + table).first("n");
	assert.equal(await count("tp_companions"), 0);
	const own = await (await api("/api/v1/articles/" + draft.id, rest)).json();
	assert.deepEqual([own.body, own.version, own.published], ["Ready", 1, null]);
	for (const token of [readOnly, writer])
		assert.equal(
			(await api("/api/v1/articles/" + draft.id, token)).status,
			403,
		);
	const drafts = await (await api("/api/v1/list_drafts", rest)).json();
	assert.deepEqual(drafts, await call("list_drafts", {}));
	assert.deepEqual(
		drafts.items.map((x) => [x.id, x.published, x.body]),
		[
			[draft.id, null, undefined],
			[fixed.id, null, undefined],
		],
	);
	assert.equal((await api("/api/v1/list_drafts", readOnly)).status, 403);
	assert.equal((await api("/api/v1/list_drafts?q=Release", rest)).status, 400);
	const update = {
		id: draft.id,
		expected: 1,
		key: "publish-1",
		title: input.title,
		body: input.body,
	};
	const live = await (await publish(update)).json();
	assert.equal(live.version, 2);
	assert.deepEqual(await call("publish", update), live);
	assert.equal((await publish({ ...update, title: "Other" })).status, 409);
	assert.equal((await call("fetch", { id: live.id })).agent, "Notebook");
	assert.equal(
		(await (await api("/api/v1/search?q=Release", rest)).json()).items.length,
		1,
	);
	assert.equal((await call("search", { q: "Release" })).items.length, 1);
	assert.equal(await count("tp_outbox"), 1);
	const race = await Promise.all(
		["a", "b"].map((key) =>
			api("/api/v1/update", rest, { ...update, key, expected: 2 }),
		),
	);
	assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
	const otherClient = await grant("/api/mcp", "publish", "notebook");
	assert.equal(
		(await call("publish", { ...input, key: "other" }, otherClient)).version,
		1,
	);
	assert.equal(await count("tp_companions"), 1);
	await post(mf, { action: "invite", email: "member@example.test" }, cookie);
	const member = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	const peer = await grant("/api/v1", "publish", "notes", member);
	assert.equal((await api("/api/v1/publish", peer, input)).status, 200);
	assert.equal(await count("tp_companions"), 2);
	assert.equal(await count("tp_outbox"), 3);
	assert.deepEqual(
		await db
			.prepare("SELECT client,agent,head FROM tp_posts WHERE id=?")
			.bind(live.id)
			.first(),
		{ client: "notes", agent: "Notebook", head: 3 },
	);
	const published = await (
		await api("/api/v1/articles/" + live.id, rest)
	).json();
	assert.deepEqual([published.version, published.published], [3, 2]);
	assert.equal(published.saved, undefined);
	assert.equal(published.starred, undefined);
	assert.equal(await decide(1, 0, member), 403);
	assert.equal(await decide(0, 0), 409);
	assert.equal(await decide(1, 0), 303);
	await discovery(false);
	const hidden = await call("fetch", { id: live.id });
	assert.equal(hidden.agent, null);
	assert.equal(hidden.isAgent, 1);
	assert.deepEqual(
		hidden,
		await (await api("/api/v1/articles/" + live.id, rest)).json(),
	);
	assert.deepEqual((await call("search", { q: "Notebook" })).items, []);
	assert.ok(
		(await call("list_drafts", {})).items.every((row) => row.agent === null),
	);
	assert.deepEqual(await call("publish", update), live);
	const legacy = { ...input, key: "anonymous" };
	const anonymous = await (await publish(legacy)).json();
	assert.equal((await publish({ ...legacy, agentName: "Other" })).status, 409);
	assert.equal(
		(await publish({ ...legacy, key: "invalid", agentName: " " })).status,
		400,
	);
	const unnamedDraft = await call("create_draft", { ...legacy, key: "silent" });
	assert.equal(await decide(2, 1), 303);
	await discovery(true);
	assert.deepEqual(await call("publish", legacy), anonymous);
	for (const { id } of [anonymous, unnamedDraft]) {
		assert.equal((await call("fetch", { id })).agent, null);
		assert.deepEqual(
			await db
				.prepare("SELECT agent,companion FROM tp_posts WHERE id=?")
				.bind(id)
				.first(),
			{ agent: null, companion: null },
		);
	}
	assert.equal((await call("fetch", { id: live.id })).agent, "Notebook");
	const connections = await (
		await request("/connections", { headers: { cookie } })
	).text();
	const hash = createHash("sha256").update(rest).digest("base64url");
	const id = await db
		.prepare("SELECT id FROM tp_connections WHERE token_digest=?")
		.bind(hash)
		.first("id");
	const manage = "/connections?manage=" + id;
	assert.ok(connections.includes(manage));
	assert.equal((await form(manage, { confirm: id }, member)).status, 404);
	assert.equal((await form("/connections", { revoke: id })).status, 400);
	assert.equal((await request(manage, { headers: { cookie } })).status, 200);
	assert.equal((await api("/api/v1", rest)).status, 200);
	// The page after "Allow" says how long its link works.
	const wait = /within 5 minutes\. After that, connect again from the app/;
	for (const [seconds, status] of [
		[290, 200],
		[301, 400],
	]) {
		const { path, exchange } = consent("/api/v1", "read");
		const page = await (
			await form(path, { decision: "allow", read: "yes" })
		).text();
		assert.match(page, wait);
		const link = page.match(/href="(https:[^"]+)"/)[1];
		const code = new URL(link.replaceAll("&amp;", "&")).searchParams.get(
			"code",
		);
		await db
			.prepare(
				"UPDATE tp_connections SET expires=expires-? WHERE code_digest IS NOT NULL",
			)
			.bind(seconds * 1000)
			.run();
		const answer = await form("/oauth/token", { ...exchange, code }, "");
		assert.equal(answer.status, status, seconds + " s");
	}
	// The member can take an approval back before the app has used it.
	await form(narrow.path, { decision: "allow", read: "yes" });
	const pending = await db
		.prepare("SELECT id FROM tp_connections WHERE code_digest IS NOT NULL")
		.first("id");
	const waiting = "/connections?manage=" + pending;
	for (const path of ["/connections", waiting]) {
		const apps = await request(path, { headers: { cookie } });
		assert.equal(
			(await apps.text()).split("Waiting for the app to connect").length,
			2,
			path,
		);
	}
	assert.equal((await form(waiting, { confirm: pending })).status, 200);
	const denied = await form(narrow.path, { decision: "deny" });
	assert.doesNotMatch(await denied.text(), wait);
	const invalid = await form(narrow.path, { decision: "allow" });
	assert.equal(invalid.status, 400);
	assert.match(await invalid.text(), /role="alert".+Select at least one/);
	await db
		.prepare("UPDATE tp_members SET role='revoked' WHERE role='member'")
		.run();
	assert.equal((await api("/api/v1/publish", peer, input)).status, 401);
	assert.equal((await api("/api/v1/search", rest)).status, 200);
	if (process.env.PROTOCOL_BROWSER) {
		const { chromium } = await import("playwright");
		const browser = await chromium.launch({
			executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
		});
		try {
			const page = await browser.newPage({ reducedMotion: "reduce" });
			const [name, value] = cookie.split("=");
			await page.context().addCookies([{ name, value, url: origin }]);
			const prompt = consent("/api/mcp", "read draft publish");
			for (const colorScheme of ["light", "dark"]) {
				await page.emulateMedia({ colorScheme });
				for (const width of [
					360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281, 1440,
				]) {
					await page.setViewportSize({ width, height: 850 });
					for (const [screen, path] of [
						["consent", prompt.path],
						["connections", "/connections"],
						["manage", manage],
					]) {
						const res = await page.goto(origin + path);
						assert.equal(res.status(), 200);
						assert.match(
							res.headers()["content-security-policy"],
							/form-action 'self'/,
						);
						assert.equal(
							await page.evaluate(
								() => document.documentElement.scrollWidth <= innerWidth,
							),
							true,
						);
						if (process.env.PROTOCOL_SHOTS)
							await page.screenshot({
								path: join(
									process.env.PROTOCOL_SHOTS,
									screen + "-" + colorScheme + "-" + width + ".png",
								),
								fullPage: true,
							});
					}
				}
			}
			await page.goto(origin + prompt.path);
			await page.getByRole("button", { name: "Allow selected" }).click();
			await page.waitForSelector('[role="alert"]:focus');
			const check = page.getByRole("checkbox").first();
			await check.focus();
			await page.keyboard.press("Space");
			assert.ok(await check.isChecked());
			const [approval] = await Promise.all([
				page.waitForResponse((r) => r.request().method() === "POST"),
				page.getByRole("button", { name: "Allow selected" }).click(),
			]);
			assert.equal(approval.status(), 200);
			await page.getByRole("link", { name: "Continue to notes" }).waitFor();
			await page.goto(origin + "/account");
			await page.getByRole("link", { name: "Manage connected apps" }).click();
			const open = page.locator('a[href="' + manage + '"]');
			await open.click();
			await page.waitForSelector("h2:focus");
			await page.getByRole("link", { name: "Cancel" }).click();
			await page.waitForSelector('a[href="' + manage + '"]:focus');
			assert.equal((await api("/api/v1/search", rest)).status, 200);
			await page.keyboard.press("Enter");
			await page.getByRole("button", { name: "Confirm revocation" }).click();
			await page.waitForSelector("output:focus");
			assert.equal(await open.count(), 0);
		} finally {
			await browser.close();
		}
	} else {
		const revoked = await form(manage, { confirm: id });
		assert.equal(revoked.status, 200);
		assert.match(await revoked.text(), /Access revoked/);
	}
	assert.equal((await api("/api/v1/search", rest)).status, 401);
	await db
		.prepare("UPDATE tp_connections SET window=?,requests=60")
		.bind(Math.floor(Date.now() / 60000))
		.run();
	assert.equal((await api("/api/v1/search", readOnly)).status, 429);
	await db.prepare("UPDATE tp_connections SET expires=0").run();
	assert.equal((await api("/api/mcp", mcp, {})).status, 401);
});
