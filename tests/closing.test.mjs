import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { erasedTables } from "../packages/zudo-team-posts/dist/closing.js";
import { gitHistoryRoute } from "../packages/zudo-team-posts/dist/delivery.js";
import { protocolPaths } from "../packages/zudo-team-posts/dist/routes.js";
import {
	handle,
	handleProtocol,
	siteGate,
} from "../packages/zudo-team-posts/dist/server.js";
import { agentClients, studioPals } from "../scripts/fixtures/studio-pals.mjs";
import { migrate, post, worker } from "../scripts/local.mjs";

const token = "t".repeat(72);
const day = 86400;
const sha = (text) => createHash("sha256").update(text).digest("base64url");

async function setup(t) {
	const mf = await worker(false, undefined, agentClients);
	t.after(() => mf.dispose());
	const pals = await studioPals(mf);
	const { cookies, ids, posts } = pals;
	const db = await mf.getD1Database("DB");
	const env = await mf.getBindings();
	const url = await mf.ready;
	const run = (sql, ...values) =>
		db
			.prepare(sql)
			.bind(...values)
			.run();
	const value = (sql) => db.prepare(sql).first("n");
	await run(
		`INSERT INTO tp_connections(id,member,client,redirect,resource,scopes,challenge,token_digest,expires)
 VALUES('c1',?,'notes','https://client.example.test/callback',?,'read draft publish','x',?,9999999999999)`,
		ids.member,
		url.origin + "/api/v1",
		sha(token),
	);
	const ask = (path, { cookie, agent, method = "GET", body } = {}) =>
		fetch(new URL(path, url), {
			method,
			redirect: "manual",
			headers: {
				Accept: "text/html",
				...(method === "GET" ? {} : { Origin: url.origin }),
				...(cookie ? { Cookie: cookie } : {}),
				...(agent ? { Authorization: "Bearer " + token } : {}),
				...(typeof body === "string"
					? { "Content-Type": "application/json" }
					: {}),
			},
			...(body ? { body } : {}),
		});
	const close = (cookie = cookies.admin, site = "127.0.0.1") =>
		post(mf, { action: "close", site }, cookie);
	const signIn = async (email) => {
		await run("UPDATE tp_codes SET expires=expires-120 WHERE email=?", email);
		await post(mf, { action: "request", email });
		const response = await post(mf, {
			action: "verify",
			code: mf.messages.at(-1).code,
		});
		assert.equal(response.status, 303);
		return response.headers.get("set-cookie").split(";")[0];
	};
	/** The clock of the closed team, moved on by this many seconds. */
	const later = (seconds) =>
		run("UPDATE tp_closure SET closed=closed-?1,erases=erases-?1", seconds);
	return { ...pals, mf, db, env, url, run, value, ask, close, signIn, later, posts };
}
/** Every address, the pages of the app among them. */
const addresses = ({ posts, image, ids, collection }) => [
	"/",
	...[
		"feed",
		"starred",
		"drafts",
		"assets",
		"notifications",
		"settings",
		"team",
		"public",
		"sign-in",
		"slack",
		"write",
		"search",
		"write&id=" + posts.harbour,
		"post&id=" + posts.harbour,
		"history&id=" + posts.harbour,
		"profile&id=" + ids.admin,
		"collection&id=" + collection,
		"media&id=" + image,
	].map((view) => "/?view=" + view),
	"/account",
	"/account?section=invitations",
	"/account?image=" + ids.admin,
	"/account?mail=en",
	...protocolPaths.map((path) =>
		path
			.replace("[slug]", posts.harbour)
			.replace("[id]", posts.harbour)
			.replace("[asset]", image),
	),
	"/somewhere-else",
];

test("every route goes through the same entrance", () => {
	const src = new URL("../packages/zudo-team-posts/src/", import.meta.url);
	const callers = readdirSync(src).filter((file) =>
		/(?<!function )\bsiteGate\(/.test(readFileSync(new URL(file, src), "utf8")),
	);
	assert.deepEqual(callers, ["closing.tsx"]);
});

test("a closed team is closed on every route, and reopens as it was", async (t) => {
	const s = await setup(t);
	const { ask, cookies, ids } = s;
	const list = addresses(s);
	const answers = async (options) =>
		Object.fromEntries(
			await Promise.all(
				list.map(async (path) => {
					const response = await ask(path, options);
					return [
						path,
						{
							status: response.status,
							location: response.headers.get("location"),
							// A page about a problem has its own reference.
							text: (await response.text()).replace(/\b[0-9a-f]{8}\b/g, ""),
						},
					];
				}),
			),
		);
	const visitor = await answers();
	assert.equal(visitor["/public"].status, 200);
	await s.run("UPDATE tp_public_site SET enabled=0");
	const privately = await answers();
	assert.equal(privately["/public"].status, 404);
	await s.run("UPDATE tp_public_site SET enabled=1");
	const search = { agent: true };
	assert.equal((await ask("/api/v1/search", search)).status, 200);

	assert.equal((await s.close(cookies.member)).status, 403);
	const mistyped = await s.close(cookies.admin, "example.test");
	assert.equal(mistyped.status, 400);
	assert.match(await mistyped.text(), /href="\/\?view=team#delete-team"[^>]*>\s*Review form/);
	assert.equal(await s.value("SELECT count(*) n FROM tp_closure"), 0);
	const members = await (await ask("/?view=team", { cookie: cookies.admin })).text();
	assert.match(members, /3 members, 6 posts and drafts, 1 image and 1 connected app\./);
	assert.match(members, /id="delete-team"/);
	const pending = s.mf.messages.find(({ email }) => email === "aki@example.test");

	const clicks = await Promise.all([s.close(), s.close()]);
	assert.deepEqual(clicks.map(({ status }) => status), [303, 303], "a second click");
	assert.equal(await s.value("SELECT count(*) n FROM tp_audit WHERE event='closed'"), 1);

	assert.deepEqual(await answers(), privately, "visitors find a private team");
	assert.deepEqual(await answers({ cookie: cookies.member }), privately);
	assert.equal((await ask("/api/v1/search", search)).status, 401);
	assert.equal(
		(await ask("/api/v1/publish", { ...search, method: "POST", body: "{}" })).status,
		401,
	);
	assert.equal((await ask("/api/mcp", { ...search, method: "POST", body: "{}" })).status, 401);
	assert.equal((await post(s.mf, { action: "verify", code: pending.code })).status, 400);
	assert.equal((await ask("/oauth/authorize", { method: "POST" })).status, 403);
	assert.equal((await ask("/ready")).status, 204);

	const member = await s.signIn("mina@example.test");
	const admin = await s.signIn("admin@example.test");
	for (const [cookie, expected, never] of [
		[member, /Ask your administrator/, /Kit Vale|Reopen|members,/],
		[
			admin,
			/Kit Vale deleted it on[\s\S]*3 members, 6 posts and drafts, 1 image and 1 connected app\.[\s\S]*Reopen the team/,
			/A fold through/,
		],
	])
		for (const [path, { status, text }] of Object.entries(await answers({ cookie }))) {
			assert.equal(status, 200, path);
			assert.match(text, /<title>This team is closed · /, path);
			assert.match(text, expected, path);
			assert.doesNotMatch(text, never, path);
		}
	// Not a page: pictures, scripts, reading by address.
	const media = await fetch(new URL("/?view=media&id=" + s.image, s.url), {
		headers: { Cookie: admin, Accept: "image/*" },
	});
	assert.equal(media.status, 403);
	assert.equal((await ask("/?view=stylesheet", { cookie: member })).status, 200);
	assert.equal((await ask("/team-fonts/none.woff2", { cookie: member })).status, 404);
	const hosted = async (path, headers) =>
		(
			await siteGate(
				new Request(new URL(path, s.url), { headers }),
				s.env,
				async () => new Response("a page of the host"),
			)
		).status;
	assert.equal(await hosted("/custom", { Cookie: admin }), 403);
	assert.equal(await hosted("/?view=font", { Cookie: admin }), 403);
	assert.equal(await hosted("/custom"), 404);

	// Requests that found the team open just before it was closed.
	const late = {
		...s.env,
		DB: new Proxy(s.env.DB, {
			get: (db, key) =>
				key === "prepare"
					? (sql) =>
							sql.startsWith("SELECT actor,closed")
								? { first: async () => null }
								: db.prepare(sql)
					: db[key].bind(db),
		}),
	};
	const lately = (path, run, cookie, values, third) =>
		run(
			new Request(new URL(path, s.url), {
				method: "POST",
				headers: { Origin: s.url.origin, Cookie: cookie },
				body: new URLSearchParams(values),
			}),
			late,
			third,
		);
	const generation = await s.value("SELECT generation n FROM tp_public_site");
	const enabled = await lately("/?view=public", handle, admin, {
		action: "enable",
		ack: "yes",
		generation,
	}, "home");
	assert.equal(enabled.status, 409);
	const [client] = agentClients;
	const consent = await lately(
		"/oauth/authorize?" +
			new URLSearchParams({
				response_type: "code",
				client_id: client.id,
				redirect_uri: client.redirect,
				resource: s.url.origin + "/api/mcp",
				scope: "read",
				state: "state",
				code_challenge: "a".repeat(43),
				code_challenge_method: "S256",
			}),
		handleProtocol,
		member,
		{ decision: "allow", read: "yes" },
		agentClients,
	);
	assert.equal(consent.status, 200);
	assert.equal(await s.value("SELECT count(*) n FROM tp_connections"), 0);
	const git = await gitHistoryRoute(
		new Request(new URL("/git?action=export&version=1&id=" + s.posts.harbour, s.url), {
			headers: { Cookie: admin },
		}),
		s.env,
	);
	assert.equal(git.status, 403);

	const rows = async () =>
		Object.fromEntries(
			await Promise.all(
				["tp_posts", "tp_versions", "tp_drafts", "tp_comments", "tp_members", "tp_stars", "tp_invitations", "tp_sign_in"].map(
					async (table) => [
						table,
						(await s.db.prepare("SELECT * FROM " + table).all()).results,
					],
				),
			),
		);
	const before = await rows();
	for (const path of ["/", "/?view=write&id=" + s.posts.harbour, "/?view=public", "/account", "/connections"])
		for (const [action, cookie] of [
			["star", member],
			["leave", member],
			["profile", member],
			["reopen", member],
			["invite", admin],
			["disable", admin],
			["revoked", admin],
		]) {
			const response = await ask(path, {
				cookie,
				method: "POST",
				body: new URLSearchParams({
					action,
					id: action === "leave" ? ids.member : s.posts.tide,
					name: "New name",
					email: "mina@example.test",
					posts: "delete",
				}),
			});
			assert.ok([303, 403].includes(response.status), path + " " + action);
		}
	assert.deepEqual(await rows(), before);
	assert.equal(await s.value("SELECT enabled n FROM tp_ai_identity"), 1);
	const long = await fetch(new URL("/account", s.url), {
		method: "POST",
		headers: {
			Cookie: member,
			Origin: s.url.origin,
			"Content-Type": "application/x-www-form-urlencoded",
		},
		body: new Blob(["x".repeat(16385)]).stream(),
		duplex: "half",
	});
	assert.equal(long.status, 413);
	assert.equal(await s.value("SELECT count(*) n FROM tp_closure"), 1);
	assert.equal((await post(s.mf, { action: "reopen" })).status, 401);

	// The last day is a whole day, wherever in the day the team was closed.
	const left = await s.value("SELECT erases-unixepoch() n FROM tp_closure");
	assert.ok(left > 7 * day && left <= 8 * day);
	await s.later(left - 5);
	const opened = await post(s.mf, { action: "reopen" }, admin);
	assert.equal(opened.headers.get("location"), "/account?reopened=1");
	const again = await post(s.mf, { action: "reopen" }, admin);
	assert.equal(again.headers.get("location"), "/account?reopened=1");
	assert.match(
		await (await ask("/account?reopened=1", { cookie: admin })).text(),
		/The team is open again\./,
	);
	assert.deepEqual(await rows(), before);
	assert.equal(await s.value("SELECT enabled n FROM tp_ai_identity"), 1);
	assert.equal((await answers())["/public"].status, 200);
	assert.equal((await ask("/api/v1/search", search)).status, 401, "apps connect again");
	assert.equal((await post(s.mf, { action: "verify", code: pending.code })).status, 303);
});

test("a private team reopens as a private one", async (t) => {
	const s = await setup(t);
	await s.run("UPDATE tp_public_site SET enabled=0");
	await s.close();
	await post(s.mf, { action: "reopen" }, s.cookies.admin);
	assert.equal((await s.ask("/public")).status, 404);
	assert.equal((await s.ask("/", { cookie: s.cookies.admin })).status, 200);
});

const contents = async (db) => {
	const names = (
		await db
			.prepare(
				"SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
			)
			.all()
	).results.map(({ name }) => name);
	return Object.fromEntries(
		await Promise.all(
			names.map(async (name) => [
				name,
				(await db.prepare("SELECT * FROM " + name).all()).results,
			]),
		),
	);
};

test("after the last day everything is erased and a new team can start", async (t) => {
	const s = await setup(t);
	const { db, env, ask } = s;
	const fresh = await worker(false, undefined, agentClients);
	t.after(() => fresh.dispose());
	const empty = await fresh.getD1Database("DB");
	await migrate(empty);

	await s.run("INSERT INTO tp_git_repos(post,repository_key,opted_by) VALUES(?,?,?)", s.posts.tide, "tp-" + "2".repeat(32), s.ids.member);
	await s.run("UPDATE tp_sign_in SET password=1");
	await s.run("INSERT INTO tp_sign_in_attempts VALUES('k',1)");
	await env.MEDIA.put("elsewhere/kept", "not ours");
	await env.MEDIA.put("articles/orphan", "left by an interrupted upload");
	const tables = Object.keys(await contents(db));
	const stay = ["tp_closure", "tp_git_settings", "tp_migrations", "tp_public_site", "tp_sign_in", "tp_trash"];
	assert.deepEqual([...erasedTables, ...stay].sort(), tables);

	await s.close();
	const admin = s.cookies.admin;
	await s.later((await s.value("SELECT erases-unixepoch() n FROM tp_closure")) + 1);
	// Too late to reopen, and interrupted between the database and the pictures.
	const broken = Object.create(env.MEDIA, {
		delete: {
			value: async () => {
				throw Error("unavailable");
			},
		},
		list: { value: (options) => env.MEDIA.list(options) },
	});
	const log = t.mock.method(console, "error", () => {});
	const reopen = await handle(
		new Request(new URL("/account", s.url), {
			method: "POST",
			headers: { Origin: s.url.origin, Cookie: admin },
			body: new URLSearchParams({ action: "reopen" }),
		}),
		{ ...env, MEDIA: broken },
		"account",
	);
	assert.equal(reopen.status, 503);
	assert.ok(log.mock.callCount());
	assert.equal(await s.value("SELECT count(*) n FROM tp_posts"), 0);
	assert.equal(await s.value("SELECT count(*) n FROM tp_closure"), 1);
	assert.ok((await env.MEDIA.list({ prefix: "articles/" })).objects.length);

	// Several visits at once finish it.
	const visits = await Promise.all(
		["/", "/public", "/ready", "/account"].map((path) => ask(path, { cookie: admin })),
	);
	assert.deepEqual(visits.map(({ status }) => status), [303, 404, 204, 200]);
	assert.match(await visits[3].text(), /<h1>Sign in<\/h1>/);
	assert.deepEqual(
		(await env.MEDIA.list()).objects.map(({ key }) => key),
		["elsewhere/kept"],
	);
	const after = await contents(db);
	const start = await contents(empty);
	const salt = after.tp_git_settings[0].salt;
	assert.notEqual(salt, start.tp_git_settings[0].salt);
	start.tp_git_settings[0].salt = salt;
	assert.ok(after.tp_trash.some(({ name }) => name === "tp-" + "2".repeat(32) + "/0"));
	start.tp_trash = after.tp_trash;
	assert.deepEqual(after, start, "the same as a new installation");

	// Without BOOTSTRAP_EMAIL nobody gets in.
	const { BOOTSTRAP_EMAIL: _, ...demo } = env;
	const call = (path, route, body) =>
		handle(
			new Request(new URL(path, s.url), {
				method: body ? "POST" : "GET",
				headers: { Accept: "text/html", Origin: s.url.origin },
				...(body ? { body: new URLSearchParams(body) } : {}),
			}),
			demo,
			route,
		);
	const sent = s.mf.messages.length;
	assert.equal((await call("/ready", "ready")).status, 503);
	assert.equal((await call("/account", "account")).status, 200);
	await call("/account", "account", { action: "request", email: "admin@example.test" });
	assert.equal(s.mf.messages.length, sent);

	await post(s.mf, { action: "request", email: "admin@example.test" });
	const first = await post(s.mf, { action: "verify", code: s.mf.messages.at(-1).code });
	assert.equal(first.status, 303);
	const cookie = first.headers.get("set-cookie").split(";")[0];
	assert.equal((await ask("/?view=team", { cookie })).status, 200);
	assert.equal((await ask("/ready")).status, 204);
});
