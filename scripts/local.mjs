import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
const root = resolve("examples/local/.cloudflare/output/v1/workers/default");
import { createServer } from "node:net";
async function unusedPort() {
	const listener = createServer();
	await new Promise((done) => listener.listen(0, "127.0.0.1", done));
	const port = listener.address().port;
	await new Promise((done) => listener.close(done));
	return port;
}
export async function worker(
	persist = false,
	mailStatus = () => 204,
	clients = [],
	googleFixture,
	gate,
	// Test-only plain bindings, e.g. ARTIFACTS_NAMESPACE for the Git history panel.
	extra = {},
) {
	const config = JSON.parse(readFileSync(root + "/worker.config.json"));
	if (
		Object.keys(config.env).some(
			(key) => !["DB", "MEDIA", "ASSETS"].includes(key),
		)
	)
		throw Error("Unexpected local fixture binding");
	const messages = [],
		blocked = [];
	const secret = randomBytes(32).toString("hex");

	for (const [key, type] of Object.entries({
		DB: "d1",
		MEDIA: "r2",
		ASSETS: "assets",
	})) {
		if (config.env[key]?.type !== type)
			throw Error("Packaged binding mismatch: " + key);
	}
	for (let attempt = 0; attempt < 8; attempt++) {
		const port = await unusedPort();
		const opts = convertV4MiniflareOptions({
			host: "127.0.0.1",
			port,
			// Local runs never reach the network: only a test's simulated provider may answer.
			outboundService:
				googleFixture?.fetch ??
				(async (request) => {
					blocked.push(new URL(request.url).host);
					throw Error("Local fixture blocks outbound requests");
				}),
			bindings: {
				...(googleFixture?.id ? { GOOGLE_CLIENT_ID: googleFixture.id } : {}),
				...(googleFixture?.secret
					? { GOOGLE_CLIENT_SECRET: googleFixture.secret }
					: {}),
				BETTER_AUTH_URL: "http://127.0.0.1:" + port,
				BETTER_AUTH_SECRET: secret,
				BOOTSTRAP_EMAIL: "admin@example.test",
				AGENT_CLIENTS: JSON.stringify(clients),
				...extra,
				// The packaged bundle is identical; only the gated bindings differ.
				...(gate
					? {
							SITE_GATE: gate.type ?? "password",
							...(gate.password === undefined
								? {}
								: { SITE_PASSWORD: gate.password }),
						}
					: {}),
			},
			...(gate?.limit === false
				? {}
				: gate
					? {
							ratelimits: {
								SITE_GATE_LIMIT: {
									namespace_id: "1001",
									simple: { limit: gate.limit ?? 10, period: 60 },
								},
							},
						}
					: {}),
			serviceBindings: {
				MAIL: async (request) => {
					const message = await request.json();
					if (
						message.origin !== "http://127.0.0.1:" + port ||
						!message.email.endsWith("@example.test") ||
						// The mail Worker contract: a ready-made mail that holds the code.
						!["subject", "text", "html"].every(
							(key) => typeof message[key] === "string" && message[key],
						) ||
						!message.text.includes(message.code) ||
						!message.html.includes(message.code)
					)
						return new Response(null, { status: 400 });
					messages.push(message);
					if (persist)
						console.log("Local code for", message.email, message.code);
					const reply = await mailStatus(message);
					return reply instanceof Response
						? reply
						: new Response(null, { status: reply });
				},
			},
			compatibilityDate: config.compatibilityDate,
			compatibilityFlags: config.compatibilityFlags,
			modulesRoot: root + "/bundle",
			modules: Object.keys(config.manifest.modules).map((path) => ({
				type: "ESModule",
				path: root + "/bundle/" + path,
			})),
			d1Databases: ["DB"],
			r2Buckets: ["MEDIA"],
			assets: {
				directory: root + "/assets",
				routerConfig: gate
					? {
							has_user_worker: true,
							invoke_user_worker_ahead_of_assets: true,
						}
					: { has_user_worker: true },
				binding: gate && !gate.assetsBinding ? "SITE_ASSETS" : "ASSETS",
			},
		});
		if (persist) opts.resourcePersistencePath = resolve(".local/state");
		const mf = Object.assign(new Miniflare(opts), { messages, blocked });
		try {
			await mf.ready;
			return mf;
		} catch (error) {
			await mf.dispose();
			if (error?.code !== "ERR_ADDRESS_IN_USE" || attempt === 7) throw error;
		}
	}
	throw Error("Local fixture could not bind a loopback port");
}
export async function migrate(db, down = false, until = "0013") {
	const ids = ["0001", "0002", "0003", "0005", "0006", "0007", "0008", "0009", "0010", "0011", "0012", "0013"].filter((id) => id <= until);
	const statements = [];
	await db
		.prepare(
			"CREATE TABLE IF NOT EXISTS tp_migrations(id TEXT PRIMARY KEY, checksum TEXT NOT NULL)",
		)
		.run();
	for (const id of down ? ids.reverse() : ids) {
		const sql = (suffix) =>
			readFileSync(
				"packages/zudo-team-posts/migrations/" + id + suffix + ".sql",
				"utf8",
			);
		const digest = createHash("sha256")
			.update(sql(""))
			.update(sql(".down"))
			.digest("hex");
		const row = await db
			.prepare("SELECT checksum FROM tp_migrations WHERE id=?")
			.bind(id)
			.first();
		if (row && row.checksum !== digest)
			throw Error("Migration checksum mismatch");
		if (Boolean(row) === !down) continue;
		statements.push(
			...sql(down ? ".down" : "")
				.split("\n-- next\n")
				.map((s) => db.prepare(s)),
			down
				? db.prepare("DELETE FROM tp_migrations WHERE id=?").bind(id)
				: db.prepare("INSERT INTO tp_migrations VALUES (?,?)").bind(id, digest),
		);
	}
	if (statements.length) await db.batch(statements);
}
export async function post(mf, values, cookie = "") {
	const url = new URL(await mf.ready);
	if (url.protocol !== "http:" || url.hostname !== "127.0.0.1")
		throw Error("Local fixture requires loopback");
	return fetch(new URL("/account", url), {
		method: "POST",
		headers: { Origin: url.origin, Cookie: cookie },
		body: new URLSearchParams(values),
		redirect: "manual",
	});
}
export async function seed(mf, name) {
	await post(mf, { action: "request", email: "admin@example.test" });
	const result = await post(mf, {
		action: "verify",
		code: mf.messages.at(-1).code,
	});
	if (result.status !== 303)
		throw Error("Verification failed " + result.status);
	const cookie = result.headers.get("set-cookie").split(";")[0];
	const profile = await post(mf, { action: "profile", name }, cookie);
	if (profile.status !== 303) throw Error("Profile failed " + profile.status);
	return cookie;
}
if (import.meta.main) {
	const mf = await worker(true);
	try {
		const db = await mf.getD1Database("DB");
		switch (process.argv[2]) {
			case "up":
				await migrate(db);
				break;
			case "down":
				await migrate(db, true);
				break;
			case "serve":
				console.log("Local preview", String(await mf.ready));
				await new Promise((resolve) => process.once("SIGINT", resolve));
				break;
			default:
				throw Error("Expected up, down or serve");
		}
	} finally {
		await mf.dispose();
	}
}
