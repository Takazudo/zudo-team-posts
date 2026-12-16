import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
	statSync,
	existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(join(tmpdir(), "team consumer "));
const app = join(root, "my-team");
const registry = createServer();
registry.listen(0, "127.0.0.1");
await once(registry, "listening");
const url = "http://127.0.0.1:" + registry.address().port;
const env = {
	...Object.fromEntries(
		Object.entries(process.env).filter(([key]) =>
			/^(https?_proxy|no_proxy|node_extra_ca_certs)$/i.test(key),
		),
	),
	npm_config_fetch_retries: "1",
	PATH: process.env.PATH,
	HOME: root,
	XDG_CACHE_HOME: join(root, "cache"),
	XDG_DATA_HOME: join(root, "data"),
	npm_config_registry: url,
	npm_config_cache: join(root, "npm"),
	npm_config_yes: "true",
	npm_config_audit: "false",
	npm_config_fund: "false",
	npm_config_update_notifier: "false",
	WRANGLER_SEND_METRICS: "false",
	CI: "true",
};
async function run(cmd, args, cwd = root) {
	console.log(
		cmd,
		args.map((x) => (x.startsWith("/") ? "<package>" : x)).join(" "),
	);
	const { stdout } = await promisify(execFile)(cmd, args, {
		cwd,
		env,
		timeout: 240000,
		maxBuffer: 4000000,
	});
	return stdout;
}
const packages = new Map();
const hits = new Set();
registry.on("request", (req, res) => {
	let name;
	try {
		name = decodeURIComponent(req.url.slice(1)).split("?")[0];
	} catch {
		res.writeHead(400).end();
		return;
	}
	const key = name.split("/-/")[0];
	const pack = packages.get(key);
	if (req.method !== "GET") {
		res.writeHead(405).end();
		return;
	}
	if (!pack) {
		if (
			name.toLowerCase().includes("zudo-team-posts") ||
			!/^(@[\w.-]+\/)?[\w.-]+(\/-\/[\w.-]+)?$/.test(name)
		) {
			res.writeHead(404).end();
			return;
		}
		res
			.writeHead(302, {
				location: "https://registry.npmjs.org/" + req.url.slice(1),
			})
			.end();
		return;
	}
	if (name === key + "/-/" + pack.filename) {
		hits.add(key);
		res.end(readFileSync(join(root, pack.filename)));
		return;
	}
	const version = pack.version;
	res.setHeader("content-type", "application/json");
	res.end(
		JSON.stringify({
			name: key,
			"dist-tags": { latest: version },
			versions: {
				[version]: {
					...pack.manifest,
					dist: {
						tarball: url + "/" + key + "/-/" + pack.filename,
						integrity: pack.integrity,
						shasum: pack.shasum,
					},
				},
			},
		}),
	);
});
try {
	for (const dir of ["../", "../../zudo-team-posts/"]) {
		const source = fileURLToPath(new URL(dir, import.meta.url));
		const [pack] = JSON.parse(
			await run("npm", ["pack", source, "--ignore-scripts", "--json"]),
		);
		pack.manifest = JSON.parse(
			await run("tar", ["-xOf", pack.filename, "package/package.json"]),
		);
		assert.doesNotMatch(JSON.stringify(pack.manifest), /workspace:|file:/);
		for (const { path } of pack.files)
			assert.doesNotMatch(
				path,
				/(^|\/)(\.env|\.dev\.vars|\.npmrc|node_modules|\.local|\.git)(\/|$)/,
			);
		console.log(
			pack.integrity,
			pack.files.map((x) => x.path),
		);
		packages.set(pack.name, pack);
	}
	env.npm_config_cache = join(root, "consumer-cache");
	const cli = packages.get("create-zudo-team-posts");
	assert.ok(
		cli.files.find((x) => x.path === "bin/create-zudo-team-posts.js").mode &
			0o111,
	);
	const flags = ["--yes", "--no-install", "--no-git"];
	await run("npm", [
		"create",
		"zudo-team-posts@latest",
		"sub/team-ci",
		"--",
		...flags,
	]);
	await run("pnpm", ["create", "zudo-team-posts", "team-pnpm", ...flags]);
	await run("npx", [
		"--yes",
		"create-zudo-team-posts@" + cli.version,
		"team-exact",
		...flags,
	]);
	for (const dest of ["sub/team-ci", "team-pnpm", "team-exact"]) {
		assert.ok(existsSync(join(root, dest, ".gitignore")));
		for (const path of ["node_modules", ".git"])
			assert.ok(!existsSync(join(root, dest, path)));
	}
	console.log(
		await run("npm", ["create", "zudo-team-posts@latest", "my-team"]),
	);
	assert.equal(hits.size, 2);
	assert.ok(existsSync(join(app, ".git")));
	const lock = JSON.parse(readFileSync(join(app, "package-lock.json")));
	const runtime = "@takazudo/zudo-team-posts";
	assert.equal(
		lock.packages["node_modules/" + runtime].integrity,
		packages.get(runtime).integrity,
	);
	for (const task of [
		"setup:local",
		"setup:local",
		"db:migrate:local",
		"db:migrate:local",
		"routes:check",
		"typecheck",
		"build",
	])
		await run("npm", ["run", task], app);
	assert.equal(statSync(join(app, ".dev.vars")).mode & 0o777, 0o600);
	writeFileSync(
		join(app, "verify.mjs"),
		`
 import {worker,migrate,seed,applyStep} from "./local.mjs";
 import assert from "node:assert/strict";
 const mf=worker(true);
 try{
 const db=await mf.getD1Database("DB");
 const guest=await fetch(new URL("/",await mf.ready));
 assert.equal(guest.status,401);
 assert.match(guest.headers.get("cache-control"),/private, no-store/);
 assert.equal(await guest.text(),"");
 assert.equal((await fetch(new URL("/ready",await mf.ready))).status,204);
 const token=await seed(db,"Test");
 const member=await fetch(new URL("/",await mf.ready),{headers:{Cookie:"preview="+token}});
 assert.equal(member.status,200);
 assert.match(await member.text(),/Welcome, Test/);
 await db.prepare("INSERT INTO preview_sessions VALUES ('fixture','Test',0)").run();
 const fixture=["0002","CREATE TABLE upgrade_probe (id INTEGER PRIMARY KEY)","DROP TABLE upgrade_probe"];
 await applyStep(db,...fixture);
 await applyStep(db,...fixture);
 assert.equal((await db.prepare("SELECT count(*) AS n FROM tp_migrations").first()).n,2);
 await assert.rejects(applyStep(db,"0003","INSERT INTO missing VALUES (1)","DELETE FROM missing"));
 assert.equal(await db.prepare("SELECT id FROM tp_migrations WHERE id='0003'").first(),null);
 await applyStep(db,...fixture,true);
 await migrate(db);
 assert.equal((await db.prepare("SELECT name FROM preview_sessions WHERE token='fixture'").first()).name,"Test");
 await db.prepare("UPDATE tp_migrations SET checksum='tampered'").run();
 await assert.rejects(migrate(db),/checksum/);
 }finally{await mf.dispose()}
 `,
	);
	await run("node", ["verify.mjs"], app);
	console.log("External consumer passed");
} finally {
	registry.close();
	rmSync(root, { recursive: true, force: true });
}
