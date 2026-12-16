import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
const root = resolve("examples/local/.cloudflare/output/v1/workers/default");
const config = JSON.parse(readFileSync(root + "/worker.config.json"));
export function worker(persist = false) {
	for (const [key, type] of Object.entries({
		DB: "d1",
		MEDIA: "r2",
		ASSETS: "assets",
	})) {
		if (config.env[key]?.type !== type)
			throw Error("Packaged binding mismatch: " + key);
	}
	const opts = convertV4MiniflareOptions({
		host: "127.0.0.1",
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
			routerConfig: { has_user_worker: true },
			binding: "ASSETS",
		},
	});
	if (persist) opts.resourcePersistencePath = resolve(".local/state");
	return new Miniflare(opts);
}
export async function migrate(db, down = false) {
	const sql = (suffix) =>
		readFileSync(
			"packages/zudo-team-posts/migrations/0001" + suffix + ".sql",
			"utf8",
		);
	const digest = createHash("sha256")
		.update(sql(""))
		.update(sql(".down"))
		.digest("hex");
	await db
		.prepare(
			"CREATE TABLE IF NOT EXISTS tp_migrations(id TEXT PRIMARY KEY, checksum TEXT NOT NULL)",
		)
		.run();
	const row = await db
		.prepare("SELECT checksum FROM tp_migrations WHERE id='0001'")
		.first();
	if (row && row.checksum !== digest)
		throw Error("Migration checksum mismatch");
	if (Boolean(row) === !down) return;
	await db.batch([
		db.prepare(sql(down ? ".down" : "")),
		down
			? db.prepare("DELETE FROM tp_migrations WHERE id='0001'")
			: db.prepare("INSERT INTO tp_migrations VALUES ('0001',?)").bind(digest),
	]);
}
export async function seed(db, name) {
	const token = randomBytes(32).toString("hex");
	await db
		.prepare("INSERT INTO preview_sessions VALUES (?,?,unixepoch()+900)")
		.bind(token, name)
		.run();
	return token;
}
if (import.meta.main) {
	const mf = worker(true);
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
				if (process.argv.includes("--seed"))
					console.log(
						"Temporary local cookie: preview=" + (await seed(db, "Yuki Mori")),
					);
				await new Promise((resolve) => process.once("SIGINT", resolve));
				break;
			default:
				throw Error("Expected up, down or serve");
		}
	} finally {
		await mf.dispose();
	}
}
