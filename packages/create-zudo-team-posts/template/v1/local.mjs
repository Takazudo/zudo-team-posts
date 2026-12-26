import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import {
	readFileSync,
	writeFileSync,
	appendFileSync,
	cpSync,
	lstatSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
const root = resolve(".cloudflare/output/v1/workers/default");
import { migrations } from "@takazudo/zudo-team-posts/migrations";
import {
	gitRouteSource,
	protocolSource,
	routeSource,
} from "@takazudo/zudo-team-posts/routes";
/** Whether .dev.vars exists. Fails when others can read the secrets in it. */
function secretsFile() {
	const info = lstatSync(".dev.vars", { throwIfNoEntry: false });
	if (info && !info.isFile()) throw Error(".dev.vars is not a regular file.");
	if (info && info.mode & 0o077)
		throw Error(
			"Other users of this computer can read .dev.vars, which holds secrets. Run chmod 600 .dev.vars. If that changes nothing, the project is on a drive without Linux permissions, such as a Windows drive in WSL: move it to your home directory.",
		);
	return Boolean(info);
}
function prepare(action) {
	if (action === "css") {
		try {
			execFileSync("pnpm", ["--version"], { stdio: "ignore" });
		} catch {
			throw Error(
				"The build needs pnpm on PATH, also in npm projects. Run npm install -g pnpm, then build again.",
			);
		}
		appendFileSync("public/team.css", readFileSync("app.css"));
		// The heading and text fonts of the theme packs, which team.css names.
		cpSync(
			"node_modules/@takazudo/zudo-team-posts/team-fonts",
			"public/team-fonts",
			{ recursive: true },
		);
	} else if (action === "routes") {
		if (readFileSync("protocol.tsx", "utf8") !== protocolSource)
			throw Error("Review protocol.tsx before upgrading");
		for (const [file, key] of [
			["index", "home"],
			["ready", "ready"],
			["account", "account"],
		]) {
			if (readFileSync("pages/" + file + ".tsx", "utf8") !== routeSource(key))
				throw Error(
					"Review route changes for " + file + ".tsx. No files changed.",
				);
		}
		if (readFileSync("pages/git.tsx", "utf8") !== gitRouteSource)
			throw Error("Review route changes for git.tsx. No files changed.");
	} else if (action === "setup") {
		if (!secretsFile()) {
			writeFileSync(".dev.vars", "", { flag: "wx", mode: 0o600 });
			secretsFile();
		}
		const vars = readFileSync(".dev.vars", "utf8");
		const line = /^BETTER_AUTH_SECRET=(.*)$/m;
		// A copy of env.example has the name without a value.
		if (!line.exec(vars)?.[1].trim()) {
			const secret =
				"BETTER_AUTH_SECRET=" + randomBytes(32).toString("hex");
			writeFileSync(
				".dev.vars",
				line.test(vars)
					? vars.replace(line, secret)
					: vars.replace(/([^\n])$/, "$1\n") + secret + "\n",
			);
		}
		console.log(
			"Local preview only. Run db:migrate:local then dev. Visit /account and use admin@example.test with the local terminal code.",
		);
	} else return false;
	return true;
}
import { createServer } from "node:net";
async function unusedPort() {
	const listener = createServer();
	await new Promise((done) => listener.listen(0, "127.0.0.1", done));
	const port = listener.address().port;
	await new Promise((done) => listener.close(done));
	return port;
}
export async function worker(displayCodes = false, clients) {
	const config = JSON.parse(readFileSync(root + "/worker.config.json"));
	const gate = config.env.SITE_GATE?.value === "password";
	const assets = gate ? "SITE_ASSETS" : "ASSETS";
	const expected = gate
		? {
				DB: "d1",
				MEDIA: "r2",
				ARTIFACTS: "artifacts",
				ARTIFACTS_NAMESPACE: "text",
				SITE_ASSETS: "assets",
				SITE_GATE: "text",
				SITE_PASSWORD: "secret",
				SITE_GATE_LIMIT: "rate-limit",
			}
		: {
				DB: "d1",
				MEDIA: "r2",
				ARTIFACTS: "artifacts",
				ARTIFACTS_NAMESPACE: "text",
				ASSETS: "assets",
			};
	if (Object.keys(config.env).some((key) => !Object.hasOwn(expected, key)))
		throw Error("Unexpected local fixture binding");
	if (!secretsFile()) throw Error("Run setup:local first");
	const vars = readFileSync(".dev.vars", "utf8");
	const secret = /^BETTER_AUTH_SECRET=([a-f0-9]{64})$/m.exec(vars)?.[1];
	// Without a local SITE_PASSWORD line the gated preview stays closed.
	const sitePassword = /^SITE_PASSWORD=(.+)$/m.exec(vars)?.[1];
	if (!secret)
		throw Error(
			"BETTER_AUTH_SECRET in .dev.vars is missing or is not 64 hexadecimal digits. Delete its line, then run setup:local.",
		);

	const messages = [];

	for (const [key, type] of Object.entries(expected)) {
		if (config.env[key]?.type !== type)
			throw Error("Packaged binding mismatch: " + key);
	}
	for (let attempt = 0; attempt < 8; attempt++) {
		const port = await unusedPort();
		const opts = convertV4MiniflareOptions({
			host: "127.0.0.1",
			port,
			bindings: {
				BETTER_AUTH_URL: "http://127.0.0.1:" + port,
				BETTER_AUTH_SECRET: secret,
				BOOTSTRAP_EMAIL: "admin@example.test",
				ARTIFACTS_NAMESPACE: config.env.ARTIFACTS_NAMESPACE.value,
				...(gate
					? {
							SITE_GATE: "password",
							...(sitePassword ? { SITE_PASSWORD: sitePassword } : {}),
						}
					: {}),
				AGENT_CLIENTS: clients
					? JSON.stringify(clients)
					: (/^AGENT_CLIENTS=(.+)$/m.exec(
							readFileSync(".dev.vars", "utf8"),
						)?.[1] ?? "[]"),
			},
			serviceBindings: {
				MAIL: async (request) => {
					const message = await request.json();
					if (
						message.origin !== "http://127.0.0.1:" + port ||
						!message.email.endsWith("@example.test") ||
						!["subject", "text", "html"].every(
							(key) => typeof message[key] === "string" && message[key],
						)
					)
						return new Response(null, { status: 400 });
					messages.push(message);
					if (displayCodes)
						console.log("Local code for", message.email, message.code);
					return new Response(null, { status: 204 });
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
			// Repositories in .local/state, made by the Git on this computer.
			artifacts: {
				ARTIFACTS: { namespace: config.env.ARTIFACTS.namespace },
			},
			...(gate
				? {
						ratelimits: {
							SITE_GATE_LIMIT: {
								namespace_id: config.env.SITE_GATE_LIMIT.namespace,
								simple: config.env.SITE_GATE_LIMIT.simple,
							},
						},
					}
				: {}),
			assets: {
				directory: root + "/assets",
				routerConfig: {
					has_user_worker: true,
					invoke_user_worker_ahead_of_assets: config.assets.runWorkerFirst,
				},
				binding: assets,
			},
		});
		opts.resourcePersistencePath = resolve(".local/state");
		const mf = Object.assign(new Miniflare(opts), { messages });
		try {
			await mf.ready;
			return mf;
		} catch (error) {
			// Fails with the same error when the start failed.
			await mf.dispose().catch(() => {});
			if (error?.code !== "ERR_ADDRESS_IN_USE" || attempt === 7) throw error;
		}
	}
	throw Error("Local fixture could not bind a loopback port");
}
// The runtime package lists its migrations, so an upgrade needs no edit here.
export async function migrate(db, down = false) {
	const statements = [];
	await db
		.prepare(
			"CREATE TABLE IF NOT EXISTS tp_migrations(id TEXT PRIMARY KEY, checksum TEXT NOT NULL)",
		)
		.run();
	for (const step of down ? migrations.toReversed() : migrations) {
		const { id, checksum } = step;
		const [up, undo] = [step.up, step.down].map((file) =>
			readFileSync(
				new URL(
					import.meta.resolve("@takazudo/zudo-team-posts/migrations/" + file),
				),
				"utf8",
			),
		);
		if (createHash("sha256").update(up).update(undo).digest("hex") !== checksum)
			throw Error("Migration file mismatch: " + id);
		const row = await db
			.prepare("SELECT checksum FROM tp_migrations WHERE id=?")
			.bind(id)
			.first();
		if (row && row.checksum !== checksum)
			throw Error("Migration checksum mismatch");
		if (Boolean(row) === !down) continue;
		statements.push(
			...(down ? undo : up)
				.split("\n-- next\n")
				.map((s) => db.prepare(s)),
			down
				? db.prepare("DELETE FROM tp_migrations WHERE id=?").bind(id)
				: db
						.prepare("INSERT INTO tp_migrations VALUES (?,?)")
						.bind(id, checksum),
		);
	}
	if (statements.length) await db.batch(statements);
}
if (import.meta.main && !prepare(process.argv[2])) {
	const mf =
		process.argv[2] === "serve"
			? await worker(true)
			: new Miniflare({
					...convertV4MiniflareOptions({
						host: "127.0.0.1",
						modules: true,
						script:
							"export default {fetch(){return new Response(null,{status:404})}}",
						d1Databases: ["DB"],
					}),
					resourcePersistencePath: resolve(".local/state"),
				});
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
