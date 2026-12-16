import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { fixture, validate } from "./target.mjs";
import { plan, ledger } from "./ledger.mjs";

for (const patch of [
	{ origin: "http://127.0.0.1" },
	{ origin: "https://isolated.example.test/path" },
	{ app: fixture.mail },
	{ bucket: "production" },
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
assert.deepEqual(Object.keys(mail.env).sort(), ["APP_ORIGIN", "FROM", "TO"]);
assert.deepEqual(app.domains, ["isolated.example.test"]);
assert.deepEqual(app.env, {
	DB: { type: "d1", id: fixture.database },
	MEDIA: { type: "r2", name: fixture.bucket },
	MAIL: { type: "worker", worker: mail.name },
	ASSETS: { type: "assets" },
	BETTER_AUTH_URL: { type: "text", value: fixture.origin },
	BOOTSTRAP_EMAIL: { type: "secret" },
	BETTER_AUTH_SECRET: { type: "secret" },
});
const directory = `${output("app")}/assets`;
assert.deepEqual(readdirSync(directory, { recursive: true }).sort(), [
	"__zfb",
	"__zfb/routes.json",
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
assert.deepEqual(bindings, {
	APP_ORIGIN: fixture.origin,
	FROM: fixture.sender,
	TO: fixture.recipient,
});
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
for (const bad of [
	{ origin: "https://other.test" },
	{ code: "short" },
	{ email: "other@example.test" },
	{ cc: "other@example.test" },
])
	assert.equal((await send(bad, fake)).status, 400);
assert.equal(calls.length, 0);
assert.equal(
	(
		await send(
			{},
			{
				...bindings,
				OUTBOUND: {
					send() {
						throw Error("offline");
					},
				},
			},
		)
	).status,
	503,
);

const root = `${output("app")}/bundle`;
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
		assets: {
			directory,
			binding: "ASSETS",
			routerConfig: { has_user_worker: true },
		},
		bindings: {
			BETTER_AUTH_URL: fixture.origin,
			BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
			BOOTSTRAP_EMAIL: fixture.recipient,
		},
		serviceBindings: { MAIL: (request) => adapter.fetch(request, fake) },
	}),
);
try {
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
	const history = async () =>
		plan(
			(await db.prepare("SELECT * FROM tp_migrations ORDER BY id").all())
				.results,
		);
	const batch = (sql) => db.batch(sql.map((s) => db.prepare(s)));
	assert.equal((await get("/ready")).status, 503);
	await db.prepare(ledger).run();
	await batch((await history()).apply);
	assert.deepEqual((await history()).apply, []);
	assert.throws(() => plan([{ id: "0001", checksum: "changed" }]));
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
	assert.match(await (await get("/account", headers)).text(), /Manage members/);
	await batch((await history()).rollback);
	assert.equal((await get("/ready")).status, 503);
	await batch((await history()).apply);
	assert.equal((await get("/", headers)).status, 401);
	assert.equal((await get("/ready")).status, 204);
	console.log(
		"Isolated fixture passed: private adapter, assets, D1 recovery, readiness, HTTPS enrollment and session reset",
	);
} finally {
	await mf.dispose();
}
