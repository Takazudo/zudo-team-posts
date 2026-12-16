import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import {
	readFileSync,
	writeFileSync,
	appendFileSync,
	lstatSync,
} from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
const root = resolve(".cloudflare/output/v1/workers/default");
import { routeSource } from "@takazudo/zudo-team-posts/routes";
function prepare(action) {
	if (action === "css") {
		appendFileSync("public/team.css", readFileSync("app.css"));
	} else if (action === "routes") {
		for (const [file, key] of [
			["index", "home"],
			["ready", "ready"],
		]) {
			if (readFileSync("pages/" + file + ".tsx", "utf8") !== routeSource(key))
				throw Error(
					"Review route changes for " + file + ".tsx. No files changed.",
				);
		}
	} else if (action === "setup") {
		const old = lstatSync(".dev.vars", { throwIfNoEntry: false });
		if (!old)
			writeFileSync(
				".dev.vars",
				"LOCAL_SECRET=" + randomBytes(32).toString("hex") + "\n",
				{ flag: "wx", mode: 0o600 },
			);
		else if (!old.isFile() || old.mode & 0o077)
			throw Error("Check local file permissions");
		console.log(
			"Local preview only. Run db:migrate:local then dev. Use dev:seed for a temporary synthetic session. Admin enrollment is unavailable in the preview runtime.",
		);
	} else return false;
	return true;
}
export function worker(persist = false) {
	const config = JSON.parse(readFileSync(root + "/worker.config.json"));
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
export async function migrate(db, down = false, id = "0001") {
	if (!/^\d{4}$/.test(id)) throw Error("Invalid migration");
	const sql = (suffix) =>
		readFileSync(
			new URL(
				import.meta.resolve(
					"@takazudo/zudo-team-posts/migrations/" + id + suffix + ".sql",
				),
			),
			"utf8",
		);
	return applyStep(db, id, sql(""), sql(".down"), down);
}
export async function applyStep(db, id, upSQL, downSQL, down = false) {
	const digest = createHash("sha256")
		.update(upSQL)
		.update(downSQL)
		.digest("hex");
	await db
		.prepare(
			"CREATE TABLE IF NOT EXISTS tp_migrations(id TEXT PRIMARY KEY, checksum TEXT NOT NULL)",
		)
		.run();
	const row = await db
		.prepare("SELECT checksum FROM tp_migrations WHERE id=?")
		.bind(id)
		.first();
	if (row && row.checksum !== digest)
		throw Error("Migration checksum mismatch");
	if (Boolean(row) === !down) return;
	await db.batch([
		db.prepare(down ? downSQL : upSQL),
		down
			? db.prepare("DELETE FROM tp_migrations WHERE id=?").bind(id)
			: db.prepare("INSERT INTO tp_migrations VALUES (?,?)").bind(id, digest),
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
if (import.meta.main && !prepare(process.argv[2])) {
	const mf =
		process.argv[2] === "serve"
			? worker(true)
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
