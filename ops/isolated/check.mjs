import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { fixture, validate, firstInstall } from "./target.mjs";
import { migrations } from "../../packages/zudo-team-posts/src/migrations.ts";
import { plan, ledger } from "./ledger.mjs";

const disabled = process.argv[3] === "--fixture-qa";
const google = process.argv[3] === "--fixture-google";
const gated = process.argv[3] === "--fixture-gate";
const gatePassword = randomBytes(18).toString("base64url");
assert.equal(validate(fixture, true).siteGate, "off");
assert.deepEqual(
	Object.entries(
		validate(
			{ ...fixture, siteGate: "password", siteGateLimitNamespace: "1001" },
			true,
		),
	).filter(([key]) => key.startsWith("siteGate")),
	[
		["siteGate", "password"],
		["siteGateLimitNamespace", "1001"],
	],
);
for (const patch of [
	{ siteGate: "password" },
	{ siteGate: "password", siteGateLimitNamespace: "0" },
	{ siteGate: "password", siteGateLimitNamespace: 1001 },
	{ siteGate: "off", siteGateLimitNamespace: "1001" },
	{ siteGate: "on" },
	{ siteGate: true },
	{ siteGate: "password", siteGateLimitNamespace: "1001", SITE_PASSWORD: "x" },
])
	assert.throws(() => validate({ ...fixture, ...patch }, true));
assert.equal(validate(fixture, true).googleSignIn, false);
assert.equal(
	validate({ ...fixture, googleSignIn: false }, true).googleSignIn,
	false,
);
assert.equal(
	validate({ ...fixture, googleSignIn: true }, true).googleSignIn,
	true,
);
assert.throws(() => validate({ ...firstInstall, googleSignIn: true }, true));
for (const value of [
	null,
	1,
	"true",
	["GOOGLE_CLIENT_ID"],
	{ GOOGLE_CLIENT_ID: "fixture" },
])
	assert.throws(() => validate({ ...fixture, googleSignIn: value }, true));
for (const field of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"])
	assert.throws(() =>
		validate({ ...fixture, [field]: "never-in-inventory" }, true),
	);
for (const shape of [fixture, firstInstall]) {
	for (const production of [fixture.production, firstInstall.production])
		validate({ ...shape, production }, true);
	for (const production of [
		undefined,
		null,
		{},
		{ status: null },
		{ status: "absent", app: "other" },
		{ ...fixture.production, status: "absent" },
		{ app: "other" },
	])
		assert.throws(() => validate({ ...shape, production }, true));
	for (const key of Object.keys(fixture.production)) {
		const inventory = { ...fixture.production };
		delete inventory[key];
		assert.throws(() => validate({ ...shape, production: inventory }, true));
		assert.throws(() =>
			validate(
				{
					...shape,
					production: { ...fixture.production, [key]: fixture[key] },
				},
				true,
			),
		);
	}
	for (const key of Object.keys(shape))
		assert.throws(() => validate({ ...shape, [key]: null }, true));
}
for (const patch of [
	{ mailMode: "enabled" },
	{ bootstrap: true },
	{ sender: null },
	{ recipient: null },
	{ sender: fixture.sender, recipient: fixture.recipient },
]) {
	assert.throws(() => validate({ ...firstInstall, ...patch }, true));
}
assert.throws(() => validate({ ...fixture, mailMode: "disabled" }, true));
for (const patch of [
	{ origin: "http://127.0.0.1" },
	{ origin: "https://isolated.example.test/path" },
	{ app: fixture.mail },
	{ bucket: "production" },
	{ artifacts: "production" },
	{ artifacts: fixture.bucket },
	{ database: undefined },
	{ bootstrap: null },
	{ recipient: "" },
	{ production: { ...fixture.production, database: fixture.database } },
])
	assert.throws(() => validate({ ...fixture, ...patch }, true));
assert.throws(() => validate(fixture));

const output = (kind) =>
	resolve(process.argv[2], kind, ".cloudflare/output/v1/workers/default");
function load(kind) {
	const root = output(kind);
	const config = JSON.parse(readFileSync(`${root}/worker.config.json`));
	assert.equal(config.workersDev, false);
	assert.equal(config.previewUrls, false);
	assert.equal(config.triggers, undefined);
	assert.equal(config.name, fixture[kind]);
	return config;
}
const app = load("app"),
	mail = load("mail");
assert.equal(mail.domains, undefined);

assert.deepEqual(app.domains, ["isolated.example.test"]);
assert.deepEqual(app.env, {
	DB: { type: "d1", id: fixture.database },
	MEDIA: { type: "r2", name: fixture.bucket },
	ARTIFACTS: { type: "artifacts", namespace: fixture.artifacts },
	ARTIFACTS_NAMESPACE: { type: "text", value: fixture.artifacts },
	...(disabled ? {} : { MAIL: { type: "worker", worker: mail.name } }),
	...(gated
		? {
				SITE_ASSETS: { type: "assets" },
				SITE_GATE: { type: "text", value: "password" },
				SITE_PASSWORD: { type: "secret" },
				SITE_GATE_LIMIT: {
					type: "rate-limit",
					namespace: "1001",
					simple: { limit: 10, period: 60 },
				},
			}
		: { ASSETS: { type: "assets" } }),
	BETTER_AUTH_URL: { type: "text", value: fixture.origin },
	...(disabled ? {} : { BOOTSTRAP_EMAIL: { type: "secret" } }),
	BETTER_AUTH_SECRET: { type: "secret" },
	...(google
		? {
				GOOGLE_CLIENT_ID: { type: "secret" },
				GOOGLE_CLIENT_SECRET: { type: "secret" },
			}
		: {}),
});
assert.equal(app.assets.runWorkerFirst, gated);
const directory = `${output("app")}/assets`;
assert.deepEqual(readdirSync(directory, { recursive: true }).sort(), [
	"__zfb",
	"__zfb/routes.json",
	"favicon.svg",
	"img",
	"img/social-card.png",
	"team.css",
]);
for (const file of ["__zfb/routes.json", "team.css"])
	assert.doesNotMatch(
		readFileSync(`${directory}/${file}`, "utf8"),
		/example.test|tp_members|BETTER_AUTH_SECRET|preview_sessions/,
	);
const bindings = Object.fromEntries(
	Object.entries(mail.env).map(([k, v]) => [k, v.value]),
);
assert.deepEqual(
	bindings,
	disabled
		? { MAIL_MODE: "disabled" }
		: {
				APP_ORIGIN: fixture.origin,
				FROM: fixture.sender,
				TO: fixture.recipient,
			},
);
const adapter = (await import(`${output("mail")}/bundle/worker.js`)).default;
const calls = [];
const fake = {
	...bindings,
	OUTBOUND: {
		async send(message) {
			calls.push(message);
		},
	},
};
const payload = {
	email: fixture.recipient,
	code: "1".repeat(32),
	origin: fixture.origin,
};
const send = (patch, env) =>
	adapter.fetch(
		new Request("https://mail.internal/code", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ ...payload, ...patch }),
		}),
		env,
	);
assert.equal((await send({}, bindings)).status, 503);
if (disabled) {
	const mailRoot = `${output("mail")}/bundle`;
	const service = new Miniflare(
		convertV4MiniflareOptions({
			host: "127.0.0.1",
			port: 0,
			compatibilityDate: mail.compatibilityDate,
			modulesRoot: mailRoot,
			modules: [{ type: "ESModule", path: `${mailRoot}/worker.js` }],
			bindings,
		}),
	);
	try {
		const response = await service.dispatchFetch("https://mail.internal/code", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
		});
		assert.equal(response.status, 503);
		assert.equal(await response.text(), "");
		assert.equal(response.headers.get("cache-control"), "no-store");
		assert.equal(
			(
				await send(
					{},
					{
						...fake,
						FROM: fixture.sender,
						TO: fixture.recipient,
						APP_ORIGIN: fixture.origin,
					},
				)
			).status,
			503,
		);
		assert.equal(calls.length, 0);
	} finally {
		await service.dispose();
	}
} else {
	for (const bad of [
		{ origin: "https://other.test" },
		{ code: "short" },
		{ email: "other@example.test" },
		{ cc: "other@example.test" },
		{ subject: "Only a subject" },
	])
		assert.equal((await send(bad, fake)).status, 400);
	assert.equal(calls.length, 0);
	const mail = {
		subject: "Invitation",
		text: "Code " + payload.code,
		html: "<p>" + payload.code + "</p>",
	};
	for (const bad of [
		{ subject: "" },
		{ subject: "Two\r\nBcc: other@example.test" },
		{ subject: "x".repeat(201) },
		{ text: "No code" },
		{ html: "" },
		{ html: payload.code + "x".repeat(65536) },
	])
		assert.equal((await send({ ...mail, ...bad }, fake)).status, 400);
	assert.equal(calls.length, 0);
	assert.equal((await send(mail, fake)).status, 204);
	assert.deepEqual(calls.pop(), {
		from: fixture.sender,
		to: fixture.recipient,
		...mail,
	});
	assert.equal((await send({}, fake)).status, 204);
	assert.match(calls.pop().text, /^Enter 1{32} at /);
	let attempts = 0;
	const lost = await send(
		{},
		{
			...bindings,
			OUTBOUND: {
				async send() {
					attempts++;
					throw Error("lost acknowledgement");
				},
			},
		},
	);
	assert.equal(attempts, 1);
	assert.equal(lost.status, 503);
	assert.equal(lost.headers.get("X-Team-Posts-Handoff"), "unknown");
	assert.equal(lost.headers.get("Cache-Control"), "no-store");
	assert.equal(await lost.text(), "");
	const rejected = await send({}, bindings);
	assert.equal(rejected.headers.get("X-Team-Posts-Handoff"), "rejected");
	assert.equal(await rejected.text(), "");
}
const root = `${output("app")}/bundle`;
const client = {
	id: "notes",
	redirect: "https://client.example.test/callback",
	scopes: ["read"],
};
const mf = new Miniflare(
	convertV4MiniflareOptions({
		host: "127.0.0.1",
		port: 0,
		compatibilityDate: app.compatibilityDate,
		compatibilityFlags: app.compatibilityFlags,
		modulesRoot: root,
		modules: Object.keys(app.manifest.modules).map((path) => ({
			type: "ESModule",
			path: `${root}/${path}`,
		})),
		d1Databases: ["DB"],
		r2Buckets: ["MEDIA"],
		artifacts: { ARTIFACTS: { namespace: fixture.artifacts } },
		assets: {
			directory,
			binding: gated ? "SITE_ASSETS" : "ASSETS",
			routerConfig: {
				has_user_worker: true,
				invoke_user_worker_ahead_of_assets: gated,
			},
		},
		...(gated
			? {
					ratelimits: {
						SITE_GATE_LIMIT: {
							namespace_id: "1001",
							simple: { limit: 10, period: 60 },
						},
					},
				}
			: {}),
		bindings: {
			BETTER_AUTH_URL: fixture.origin,
			ARTIFACTS_NAMESPACE: fixture.artifacts,
			...(gated ? { SITE_GATE: "password", SITE_PASSWORD: gatePassword } : {}),
			...(google
				? {
						GOOGLE_CLIENT_ID: "fixture.apps.googleusercontent.com",
						GOOGLE_CLIENT_SECRET: "synthetic-test-only",
					}
				: {}),
			AGENT_CLIENTS: JSON.stringify([client]),
			BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
			...(disabled ? {} : { BOOTSTRAP_EMAIL: fixture.recipient }),
		},
		serviceBindings: disabled
			? {}
			: { MAIL: (request) => adapter.fetch(request, fake) },
	}),
);
try {
	if (gated) {
		const raw = mf.dispatchFetch.bind(mf);
		const html = { headers: { Accept: "text/html" }, redirect: "manual" };
		const page = await raw(`${fixture.origin}/account`, html);
		assert.equal(page.status, 401);
		assert.match(await page.text(), /<h1>Site password<\/h1>/);
		assert.equal((await raw(`${fixture.origin}/team.css`)).status, 200);
		assert.equal(
			(await raw(`${fixture.origin}/__zfb/routes.json`, html)).status,
			401,
		);
		const enter = (password) =>
			raw(`${fixture.origin}/__site-gate`, {
				method: "POST",
				headers: {
					Origin: fixture.origin,
					"Content-Type": "application/x-www-form-urlencoded",
				},
				body: new URLSearchParams({ password, back: "/account" }).toString(),
				redirect: "manual",
			});
		assert.equal((await enter("incorrect password")).status, 401);
		const entry = await enter(gatePassword);
		assert.equal(entry.status, 303);
		assert.equal(entry.headers.get("location"), "/account");
		const pass = entry.headers.get("set-cookie");
		assert.match(
			pass,
			/^__Host-tp-site-gate=v1\.\d{10}\.[\w-]{43}; Path=\/; Max-Age=43200; HttpOnly; SameSite=Lax; Secure$/,
		);
		// Every following check runs as a visitor who already passed the gate.
		const cookie = pass.split(";")[0];
		mf.dispatchFetch = (url, init = {}) => {
			const headers = new Headers(init.headers);
			headers.set(
				"Cookie",
				[headers.get("Cookie"), cookie].filter(Boolean).join("; "),
			);
			return raw(url, { ...init, headers });
		};
	}
	const db = await mf.getD1Database("DB");
	const get = (path, headers = {}) =>
		mf.dispatchFetch(fixture.origin + path, { headers, redirect: "manual" });
	const post = (data) =>
		mf.dispatchFetch(`${fixture.origin}/account`, {
			method: "POST",
			headers: {
				Origin: fixture.origin,
				"Content-Type": "application/x-www-form-urlencoded",
			},
			body: new URLSearchParams(data).toString(),
			redirect: "manual",
		});
	const rows = async () =>
		(await db.prepare("SELECT * FROM tp_migrations ORDER BY id").all()).results;
	const history = async () => plan(await rows());
	const batch = (sql) => db.batch(sql.map((s) => db.prepare(s)));
	assert.equal((await get("/ready")).status, 503);
	await db.prepare(ledger).run();
	await batch((await history()).apply);
	assert.deepEqual((await history()).apply, []);
	const installed = await rows();
	assert.deepEqual(
		installed.map((row) => row.id),
		migrations.map(({ id }) => id),
	);
	assert.equal(
		installed[2].checksum,
		"0a8483571420656b6cc7cf3f2b13f8f59e831e4a23c66168230bd9aefe16b463",
	);
	assert.throws(() => plan([{ id: "0001", checksum: "changed" }]));
	const accountPage = await get("/account");
	assert.equal(accountPage.status, 200);
	assert.equal(
		(await accountPage.text()).includes("Sign in with Google"),
		google,
	);
	const launch = await post({ action: "google", back: "/" });
	assert.equal(launch.status, google ? 303 : 404);
	if (google) {
		const authorization = new URL(launch.headers.get("location"));
		assert.equal(authorization.origin, "https://accounts.google.com");
		assert.equal(
			authorization.searchParams.get("redirect_uri"),
			fixture.origin + "/api/auth/callback/google",
		);
		assert.ok(launch.headers.getSetCookie().length);
	}

	if (disabled) {
		const denial = async (path, status, accept) => {
			const res = await get(path, { accept });
			assert.equal(res.status, status);
			assert.equal(res.headers.get("cache-control"), "private, no-store");
			assert.equal(res.headers.get("set-cookie"), null);
			return res;
		};
		assert.equal(
			await (await denial("/ready", 503, "application/json")).text(),
			"",
		);
		assert.deepEqual(
			await (await denial("/", 401, "application/json")).json(),
			{ error: "unauthorized" },
		);
		assert.equal(
			(await denial("/", 303, "text/html")).headers.get("location"),
			"/account?back=%2F",
		);
		// The page names its own address, for link previews, but nobody's email.
		const account = await denial("/account", 200, "text/html");
		assert.doesNotMatch(
			(await account.text()).replaceAll(fixture.origin, ""),
			/Manage members|example\.test/,
		);
		const result = await post({ action: "request", email: fixture.recipient });
		assert.equal(result.status, 303);
		assert.equal(result.headers.get("location"), "/account?sent=1&back=%2F");
		for (const table of ["tp_codes", "tp_members", "tp_installation"])
			assert.equal(
				await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first("n"),
				0,
			);
		assert.equal(calls.length, 0);
		console.log(
			"First-install QA passed: no mail, no enrollment, guest denied, readiness 503",
		);
	} else {
		assert.equal((await get("/ready")).status, 204);
		assert.equal(calls.length, 0);
		assert.equal((await get("/")).status, 401);
		assert.equal(
			(await post({ action: "request", email: fixture.recipient })).status,
			303,
		);
		assert.equal(calls.length, 1);
		assert.equal(calls[0].to, fixture.recipient);
		assert.equal(calls[0].from, fixture.sender);
		const code = calls[0].text.match(/[a-f0-9]{32}/)[0];
		const login = await post({ action: "verify", code });
		assert.equal(login.status, 303);
		const session = login.headers.get("set-cookie");
		assert.ok(session?.includes("Secure") && session.includes("HttpOnly"));
		const headers = { Cookie: session.split(";")[0] };
		assert.equal((await get("/", headers)).status, 200);
		assert.match(
			await (await get("/account", headers)).text(),
			/Manage members/,
		);
		assert.match(
			await (await get("/account", headers)).text(),
			/href="\/connections"/,
		);
		assert.equal((await get("/connections", headers)).status, 200);
		assert.equal(
			(await get("/.well-known/oauth-authorization-server")).status,
			200,
		);
		assert.equal((await get("/api/v1/search")).status, 401);
		assert.equal((await get("/api/mcp")).status, 405);
		for (const path of ["/api/mcp", "/api/v1"]) {
			const verifier = randomBytes(40).toString("base64url");
			const params = {
				client_id: client.id,
				redirect_uri: client.redirect,
				resource: fixture.origin + path,
			};
			const consent =
				"/oauth/authorize?" +
				new URLSearchParams({
					...params,
					response_type: "code",
					state: "synthetic",
					scope: "read",
					code_challenge: createHash("sha256")
						.update(verifier)
						.digest("base64url"),
					code_challenge_method: "S256",
				});
			const sendForm = (route, data, extra = {}) =>
				mf.dispatchFetch(fixture.origin + route, {
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
						...extra,
					},
					body: new URLSearchParams(data).toString(),
					redirect: "manual",
				});
			const approved = await sendForm(
				consent,
				{ decision: "allow", read: "yes" },
				{ ...headers, Origin: fixture.origin },
			);
			assert.equal(approved.status, 200);
			const link = (await approved.text()).match(/href="(https:[^"]+)"/)[1];
			const code = new URL(link.replaceAll("&amp;", "&")).searchParams.get(
				"code",
			);
			const token = await sendForm("/oauth/token", {
				...params,
				code,
				code_verifier: verifier,
				grant_type: "authorization_code",
			});
			assert.equal(token.status, 200);
			const auth = {
				Authorization: "Bearer " + (await token.json()).access_token,
			};
			if (path === "/api/mcp") {
				const res = await mf.dispatchFetch(params.resource, {
					method: "POST",
					headers: { ...auth, "Content-Type": "application/json" },
					body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
				});
				assert.equal(res.status, 200);
				assert.deepEqual(
					(await res.json()).result.tools.map((t) => t.name),
					["authoring_guide", "search", "fetch"],
				);
			} else
				assert.deepEqual(
					(await (await get(path + "/search", auth)).json()).items,
					[],
				);
		}
		// Upgrade a populated 0003 installation before checking the older article rollback.
		await db
			.prepare(
				"INSERT INTO tp_posts(id,owner,client) SELECT 'fixture',id,'web' FROM tp_members LIMIT 1",
			)
			.run();
		const posts = () =>
			db.prepare("SELECT COUNT(*) AS n FROM tp_posts").first("n");
		const current = await history();
		assert.deepEqual(current.apply, []);
		assert.equal(await posts(), 1);
		const articles = installed.slice(0, 3);
		await batch(current.rollback.slice(0, -plan(articles).rollback.length));
		assert.deepEqual(await rows(), articles);
		assert.equal((await get("/ready")).status, 503);
		await batch((await history()).apply);
		assert.deepEqual(await rows(), installed);
		assert.equal(await posts(), 1);
		assert.equal((await get("/ready")).status, 204);
		const previous = installed.slice(0, 2);
		const priorRollback = plan(previous).rollback;
		assert.deepEqual(
			current.rollback.slice(-priorRollback.length),
			priorRollback,
		);
		await batch(current.rollback.slice(0, -priorRollback.length));
		assert.deepEqual(await rows(), previous);
		assert.equal((await get("/ready")).status, 503);
		await batch((await history()).apply);
		assert.deepEqual(await rows(), installed);
		assert.deepEqual((await history()).apply, []);
		assert.equal(await posts(), 0);
		assert.equal((await get("/ready")).status, 204);
		assert.equal((await get("/", headers)).status, 200);
		await batch((await history()).rollback);
		assert.equal((await get("/ready")).status, 503);
		await batch((await history()).apply);
		assert.equal((await get("/", headers)).status, 401);
		assert.equal((await get("/ready")).status, 204);
		console.log(
			"Isolated fixture passed: private adapter, assets, D1 recovery, readiness, HTTPS enrollment and session reset",
		);
	}
} finally {
	await mf.dispose();
}
