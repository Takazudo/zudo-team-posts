import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { migrate, seed, post } from "../scripts/local.mjs";

const redirect = "https://client.example.test/callback";
const scopes = ["read", "draft", "publish"];
const clients = ["notes", "notebook"].map((id) => ({ id, redirect, scopes }));
const read = (path) => readFileSync(path, "utf8");
async function fixture(t) {
	const cwd = mkdtempSync(join(tmpdir(), "posts-protocol-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const npm = (...args) =>
		execFileSync("npm", args, { cwd, encoding: "utf8", timeout: 120000 });
	const [pack] = JSON.parse(
		npm(
			"pack",
			resolve("packages/zudo-team-posts"),
			"--json",
			"--ignore-scripts",
		),
	);
	writeFileSync(join(cwd, "package.json"), '{"private":true,"type":"module"}');
	npm(
		"install",
		"--ignore-scripts",
		"--no-audit",
		"--no-fund",
		"--prefer-offline",
		"./" + pack.filename,
		"@takazudo/zfb@9.1.0",
	);
	const pkg = join(cwd, "node_modules/@takazudo/zudo-team-posts");
	const root = resolve("examples/local/.cloudflare/output/v1/workers/default");
	const config = JSON.parse(read(root + "/worker.config.json"));
	const { buildSync } = createRequire(
		import.meta.resolve("@takazudo/zfb-adapter-cloudflare"),
	)("esbuild");
	const entry = buildSync({
		stdin: {
			contents: `
 import base from "./_worker.js";
 import {handleProtocol} from "./dist/protocol.js";
 export default {fetch(request,env,ctx){
 const path=new URL(request.url).pathname;
 return path==="/connections"||/^\\/(api|oauth|\\.well-known)\\//.test(path)
 ?handleProtocol(request,env,${JSON.stringify(clients)}):base.fetch(request,env,ctx);
 }}`,
			resolveDir: pkg,
		},
		external: ["./_worker.js", "node:*"],
		bundle: true,
		format: "esm",
		platform: "neutral",
		mainFields: ["module", "main"],
		conditions: ["workerd", "worker"],
		write: false,
	}).outputFiles[0].text;
	const listener = createServer();
	await new Promise((done) => listener.listen(0, "127.0.0.1", done));
	const { port } = listener.address();
	await new Promise((done) => listener.close(done));
	const origin = "http://127.0.0.1:" + port,
		messages = [];
	const mf = Object.assign(
		new Miniflare(
			convertV4MiniflareOptions({
				host: "127.0.0.1",
				port,
				bindings: {
					BETTER_AUTH_URL: origin,
					BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
					BOOTSTRAP_EMAIL: "admin@example.test",
				},
				serviceBindings: {
					MAIL: async (request) => {
						messages.push(await request.json());
						return new Response(null, { status: 204 });
					},
				},
				compatibilityDate: config.compatibilityDate,
				compatibilityFlags: config.compatibilityFlags,
				modulesRoot: root + "/bundle",
				modules: [
					{
						type: "ESModule",
						path: root + "/bundle/entry.js",
						contents: entry,
					},
					...Object.keys(config.manifest.modules).map((path) => ({
						type: "ESModule",
						path: root + "/bundle/" + path,
					})),
				],
				d1Databases: ["DB"],
				r2Buckets: ["MEDIA"],
				assets: {
					directory: root + "/assets",
					routerConfig: { has_user_worker: true },
					binding: "ASSETS",
				},
			}),
		),
		{ messages },
	);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const migration = (suffix) =>
		db.batch(
			read(pkg + "/migrations/0005" + suffix + ".sql")
				.split("\n-- next\n")
				.map((sql) => db.prepare(sql)),
		);
	await migration("");
	const cookie = await seed(mf, "Yuki Mori");
	return { db, mf, cookie, origin, migration };
}

test("installed Worker uses scoped grants for REST and stateless MCP", async (t) => {
	const { db, mf, cookie, origin, migration } = await fixture(t);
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
	assert.equal(
		(
			await rpc("initialize", {
				protocolVersion: "2025-11-25",
				capabilities: {},
				clientInfo: { name: "test", version: "1" },
			})
		).result.protocolVersion,
		"2025-11-25",
	);
	assert.equal((await rpc("tools/list", {})).result.tools.length, 5);
	assert.equal(
		(
			await api("/api/mcp", mcp, {
				jsonrpc: "2.0",
				method: "notifications/initialized",
			})
		).status,
		202,
	);
	const limited = await grant("/api/mcp", "read");
	assert.deepEqual(
		(await rpc("tools/list", {}, limited)).result.tools.map((t) => t.name),
		["search", "fetch"],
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
	assert.equal((await api("/api/v1/articles/" + draft.id, rest)).status, 403);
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
	assert.equal(published.version, 2);
	assert.equal(published.saved, undefined);
	assert.equal(published.starred, undefined);
	await db
		.prepare("UPDATE tp_members SET role='revoked' WHERE role='member'")
		.run();
	assert.equal((await api("/api/v1/publish", peer, input)).status, 401);
	const connections = await (
		await request("/connections", { headers: { cookie } })
	).text();
	const hash = createHash("sha256").update(rest).digest("base64url");
	const id = await db
		.prepare("SELECT id FROM tp_connections WHERE token_digest=?")
		.bind(hash)
		.first("id");
	assert.ok(connections.includes('name="revoke" value="' + id + '"'));
	await form("/connections", { revoke: id }, member);
	assert.equal((await api("/api/v1/search", rest)).status, 200);
	if (process.env.PROTOCOL_BROWSER) {
		const { chromium } = await import("playwright");
		const browser = await chromium.launch({
			executablePath: process.env.PROTOCOL_BROWSER,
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
			await page.goto(origin + "/connections");
			await page.locator('button[value="' + id + '"]').click();
			await page
				.locator('button[value="' + id + '"]')
				.waitFor({ state: "detached" });
		} finally {
			await browser.close();
		}
	} else await form("/connections", { revoke: id });
	assert.equal((await api("/api/v1/search", rest)).status, 401);
	await db
		.prepare("UPDATE tp_connections SET window=?,requests=60")
		.bind(Math.floor(Date.now() / 60000))
		.run();
	assert.equal((await api("/api/v1/search", readOnly)).status, 429);
	await db.prepare("UPDATE tp_connections SET expires=0").run();
	assert.equal((await api("/api/mcp", mcp, {})).status, 401);
	await migration(".down");
});
