import {
	inventory,
	packPair,
	verifyBytes,
	names,
} from "../../../scripts/release/pack.mjs";
import { migrations } from "../../zudo-team-posts/src/migrations.ts";
import { copyFileSync, cpSync, renameSync, appendFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
	statSync,
	existsSync,
	symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(join(tmpdir(), "team consumer "));
const app = join(root, "my-team");
const candidate = process.argv.includes("--candidate")
	? resolve("dist/candidate")
	: null;
assert.ok(!root.startsWith(process.cwd() + "/"));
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
	pnpm_config_registry: url,
	PNPM_CONFIG_REGISTRY: url,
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
		timeout: 480000,
		maxBuffer: 4000000,
	});
	return stdout;
}
const packages = new Map();
const hits = new Set();
let writes = 0;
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
		writes++;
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
	const pair = candidate
		? JSON.parse(readFileSync(join(candidate, "manifest.json"))).packages
		: packPair(root);
	assert.equal(pair[0].files.length, inventory[0].length);
	for (const path of [
		"dist/google.js",
		"dist/google.d.ts",
		"dist/signin.js",
		"dist/signin.d.ts",
		"dist/invitations.js",
		"dist/invitations.d.ts",
		"dist/migrations.js",
		"dist/migrations.d.ts",
		...migrations.flatMap(({ up, down }) => [
			"migrations/" + up,
			"migrations/" + down,
		]),
		"dist/lifecycle.js",
		"dist/lifecycle.d.ts",
		"dist/history.js",
		"dist/history.d.ts",
		"dist/mail.js",
		"dist/mailview.js",
		"themes.css",
		"team-fonts/OFL.txt",
		"team-fonts/JetBrainsMono-latin.woff2",
		"dist/githistory.js",
		"dist/githistory.d.ts",
		"dist/delivery.js",
		"dist/delivery.d.ts",
		"dist/comments.js",
		"dist/inbox.js",
		"dist/commentmarkup.js",
		"dist/feedview.js",
		"dist/guide.js",
		"dist/notation.js",
		"dist/view.js",
		"dist/highlight.js",
		"dist/shell.js",
		"dist/query.js",
		"dist/search.js",
		"dist/connectionview.js",
		"dist/gate.js",
		"dist/gate.d.ts",
	])
		assert.ok(
			pair[0].files.some((file) => file.path === path),
			path,
		);
	assert.deepEqual(
		pair.map((p) => p.name),
		names,
	);
	for (const pack of pair) {
		if (candidate)
			copyFileSync(join(candidate, pack.filename), join(root, pack.filename));
		verifyBytes(readFileSync(join(root, pack.filename)), pack);
		// The read-only registry must not see even an attempted PUT.
		await run("npm", [
			"publish",
			"./" + pack.filename,
			"--dry-run",
			"--ignore-scripts",
			"--access=public",
			"--registry=" + url,
		]);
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
		assert.ok(!existsSync(join(root, dest, "LICENSE")));
		assert.match(
			readFileSync(join(root, dest, "TEMPLATE-LICENSE.txt"), "utf8"),
			/Copyright \(c\) 2026 Takeshi Takatsudo/,
		);
		const guide = readFileSync(join(root, dest, "README.md"), "utf8");
		assert.match(guide, /It reverses every migration/);
		assert.match(guide, /Never run the full rollback on hosted data/);
		for (const path of ["node_modules", ".git"])
			assert.ok(!existsSync(join(root, dest, path)));
	}
	// pnpm fails an install that leaves a build script undecided.
	const pnpmApp = join(root, "team-pnpm");
	for (const task of [["install"], ["run", "setup:local"], ["run", "build"]])
		await run("pnpm", task, pnpmApp);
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
	assert.equal(
		lock.packages[""].dependencies[runtime],
		packages.get(runtime).version,
	);
	await run("npm", ["ci"], app);
	appendFileSync(
		join(app, "app.css"),
		"\n:root { --brand-test: synthetic; }\n",
	);
	await run(
		"node",
		[
			"--input-type=module",
			"-e",
			`
 import {TeamPanel} from '@takazudo/zudo-team-posts';
 import {handle,handleProtocol} from '@takazudo/zudo-team-posts/server';
 import {routeSource} from '@takazudo/zudo-team-posts/routes';
 import assert from 'node:assert/strict';
 const origin="https://team.example.test";
 // A database with the default sign-in choice.
 const statement={bind:()=>statement,first:async()=>({google:1,password:0,code:1}),all:async()=>({results:[]})};
 const env={BETTER_AUTH_URL:origin,DB:{prepare:()=>statement,batch:async(list)=>list.map(()=>({results:[]}))}};
 for (const enabled of [false,true]) {
   const config=enabled?{...env,GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture"}:env;
   const account=await handle(new Request(origin+"/account"),config,"account");
   assert.equal(account.status,200);
   assert.equal((await account.text()).includes("Sign in with Google"),enabled);
   const cb=await handleProtocol(new Request(origin+"/api/auth/callback/google"),config);
   assert.equal(cb.status,enabled?303:404);
   if(enabled) assert.equal(cb.headers.get("location"),"/account?google=failed");
 }
 if(!TeamPanel({name:"Test"})||typeof handle!=="function"||typeof handleProtocol!=="function"||!routeSource("home").includes("prerender = false"))throw Error("Invalid runtime");
 `,
		],
		app,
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
	// zfb runs "pnpm exec", which must not replace what npm installed.
	assert.ok(!existsSync(join(app, "node_modules/.pnpm")));
	assert.ok(!existsSync(join(app, "pnpm-lock.yaml")));
	const nodeOnly = join(root, "node-only");
	mkdirSync(nodeOnly);
	symlinkSync(process.execPath, join(nodeOnly, "node"));
	await assert.rejects(
		promisify(execFile)(process.execPath, ["local.mjs", "css"], {
			cwd: app,
			env: { ...env, PATH: nodeOnly },
		}),
		/needs pnpm on PATH/,
	);
	assert.match(
		readFileSync(join(app, "public/team.css"), "utf8"),
		/--brand-test: synthetic/,
	);
	for (const path of [
		"favicon.svg",
		"img/social-card.png",
		"team-fonts/JetBrainsMono-latin.woff2",
		"team-fonts/OFL.txt",
	])
		assert.ok(existsSync(join(app, "public", path)), path);
	const secrets = join(app, ".dev.vars");
	assert.equal(statSync(secrets).mode & 0o777, 0o600);
	// A Windows drive in WSL keeps no permissions. The first step already says what to do then.
	chmodSync(secrets, 0o644);
	await assert.rejects(run("npm", ["run", "setup:local"], app), /move it to your home/);
	chmodSync(secrets, 0o600);
	renameSync(secrets, secrets + ".away");
	await assert.rejects(run("node", ["local.mjs", "serve"], app), /Run setup:local first/);
	renameSync(secrets + ".away", secrets);
	// The file can be there before setup: a copy of env.example, or only another setting.
	const kept = readFileSync(secrets, "utf8");
	for (const start of [
		readFileSync(join(app, "env.example"), "utf8"),
		"SITE_PASSWORD=synthetic",
	]) {
		writeFileSync(secrets, start);
		await assert.rejects(run("node", ["local.mjs", "serve"], app), /then run setup:local/);
		await run("npm", ["run", "setup:local"], app);
		const filled = readFileSync(secrets, "utf8");
		assert.ok(filled.startsWith(start.split("\n")[0] + "\n"), start);
		assert.equal(filled.match(/^BETTER_AUTH_SECRET=[a-f0-9]{64}$/gm).length, 1);
		assert.equal(filled.match(/BETTER_AUTH_SECRET/g).length, 1);
	}
	writeFileSync(secrets, kept);
	writeFileSync(
		join(app, "verify.mjs"),
		`
 import {readFileSync} from "node:fs";
 import {worker,migrate} from "./local.mjs";
 import {migrations} from "@takazudo/zudo-team-posts/migrations";
 import assert from "node:assert/strict";
 const mf=await worker();
 try{
 const db=await mf.getD1Database("DB");
 const guest=await fetch(new URL("/",await mf.ready));
 assert.equal(guest.status,401);
 assert.match(guest.headers.get("cache-control"),/private, no-store/);

 assert.equal((await fetch(new URL("/ready",await mf.ready))).status,204);
 const url=await mf.ready;
 const post=(fields,cookie="")=>fetch(new URL("/account",url),{method:"POST",headers:{Origin:url.origin,Cookie:cookie},body:new URLSearchParams(fields),redirect:"manual"});
 const get=(path,cookie="")=>fetch(new URL(path,url),{headers:{Accept:"text/html",Cookie:cookie},redirect:"manual"});
 const redirect=await get("/");
 assert.equal(redirect.status,303);
 assert.match(redirect.headers.get("location"),/^[/]account/);
 assert.equal((await get("/account")).status,200);
 async function login(email,admin=""){
 const count=mf.messages.length;
 assert.equal((await post({action:admin?"invite":"request",email},admin)).status,303);
 assert.equal(mf.messages.length,count+1);
 const message=mf.messages.at(-1);
 assert.equal(message.email,email);
 assert.ok(message.subject&&message.text.includes(message.code)&&message.html.includes(message.code));
 const verify=await post({action:"verify",code:message.code});
 assert.equal(verify.status,303);
 const cookie=verify.headers.get("set-cookie").split(";")[0];
 assert.equal((await post({action:"verify",code:message.code})).status,400);
 return cookie;
 }
 const admin=await login("admin@example.test");
 const count=mf.messages.length;
 assert.equal((await post({action:"invite",email:"blocked@example.invalid"},admin)).status,503);
 assert.equal(mf.messages.length,count);
 const member=await login("member@example.test",admin);
 const listing="/account?section=invitations";
 assert.match(await (await get(listing,admin)).text(),/inv-status accepted/);
 assert.doesNotMatch(await (await get(listing,member)).text(),/inv-status|blocked@example/);
 assert.equal((await post({action:"invite",email:"other@example.test"},member)).status,403);
 assert.equal((await post({action:"profile",name:"Test"},member)).status,303);
 const home=await get("/",member);
 assert.equal(home.status,200);
 assert.match(await home.text(),/Team feed/);
 const account=await get("/account",member);
 assert.equal(account.status,200);
 assert.doesNotMatch(await account.text(),/admin@example.test|Manage members/);
 assert.equal((await get("/account?image=private")).status,303);

 const ids=async()=> (await db.prepare("SELECT id FROM tp_migrations ORDER BY id").all()).results.map(x=>x.id);
 const listed=migrations.map(({id})=>id);
 assert.deepEqual(await ids(),listed);
 const rows=async()=> (await db.prepare("SELECT * FROM tp_migrations ORDER BY id").all()).results;
 const installed=await rows();
 assert.equal(installed[2].checksum,"0a8483571420656b6cc7cf3f2b13f8f59e831e4a23c66168230bd9aefe16b463");
 // Recreate the populated pre-article host using the packaged reverse step.
 await db.prepare("INSERT INTO tp_posts(id,owner,client) SELECT 'fixture',id,'web' FROM tp_members LIMIT 1").run();
 const posts=()=>db.prepare("SELECT COUNT(*) AS n FROM tp_posts").first("n");
 await migrate(db);
 assert.equal(await posts(),1);
 // Reverse the packaged steps after one id, newest first.
 const removeAfter=async(id)=>{for(const step of migrations.filter(x=>x.id>id).reverse()){
 const sql=readFileSync(new URL(import.meta.resolve("@takazudo/zudo-team-posts/migrations/"+step.down)),"utf8");
 await db.batch([...sql.split("\\n-- next\\n").map(sql=>db.prepare(sql)),db.prepare("DELETE FROM tp_migrations WHERE id=?").bind(step.id)]);
 }};
 await removeAfter("0003");
 assert.deepEqual(await rows(),installed.slice(0,3));
 assert.equal((await get("/ready")).status,503);
 await migrate(db);
 assert.deepEqual(await rows(),installed);
 assert.equal(await posts(),1);
 assert.equal((await get("/ready")).status,204);
 await removeAfter("0002");
 assert.deepEqual(await rows(),installed.slice(0,2));
 assert.equal((await get("/ready")).status,503);
 await migrate(db);
 await migrate(db);
 assert.deepEqual(await rows(),installed);
 assert.equal(await posts(),0);
 assert.equal((await get("/ready")).status,204);
 assert.match(await (await get("/",member)).text(),/Team feed/);
 await db.batch([db.prepare("CREATE TABLE upgrade_probe(id INTEGER PRIMARY KEY)"),db.prepare("INSERT INTO tp_migrations VALUES ('probe_v1','fixture')")]);
 await migrate(db);
 assert.deepEqual(await ids(),[...listed,"probe_v1"]);
 assert.equal((await get("/",member)).status,200);
 await assert.rejects(db.batch([db.prepare("INSERT INTO tp_migrations VALUES ('failed_probe','fixture')"),db.prepare("INSERT INTO missing VALUES (1)")]));
 assert.deepEqual(await ids(),[...listed,"probe_v1"]);
 await db.batch([db.prepare("DROP TABLE upgrade_probe"),db.prepare("DELETE FROM tp_migrations WHERE id='probe_v1'")]);
 await migrate(db,true);
 await migrate(db,true);
 assert.deepEqual(await ids(),[]);
 await migrate(db);
 await migrate(db);
 assert.deepEqual(await ids(),listed);
 assert.equal((await get("/",member)).status,303);
 const checksum=(await db.prepare("SELECT checksum FROM tp_migrations WHERE id='0002'").first()).checksum;
 await db.prepare("UPDATE tp_migrations SET checksum='tampered' WHERE id='0002'").run();
 await assert.rejects(migrate(db),/checksum/);
 await db.prepare("UPDATE tp_migrations SET checksum=? WHERE id='0002'").bind(checksum).run();
 await db.batch([db.prepare("CREATE TABLE backup_probe(value TEXT)"),db.prepare("INSERT INTO backup_probe VALUES ('synthetic')")]);
 }finally{await mf.dispose()}
 `,
	);
	await run("node", ["verify.mjs"], app);
	const state = join(app, ".local/state");
	cpSync(state, join(root, "backup"), { recursive: true });
	await run("npm", ["run", "db:rollback:local"], app);
	renameSync(state, join(root, "rolled-back"));
	renameSync(join(root, "backup"), state);
	await run("npm", ["run", "db:migrate:local"], app);
	writeFileSync(
		join(app, "restore.mjs"),
		`
 import {worker} from "./local.mjs";
 const mf=await worker();
 try{
 const db=await mf.getD1Database("DB");
 if((await db.prepare("SELECT count(*) AS n FROM tp_migrations").first("n"))!==${migrations.length})throw Error("restore");
 if((await db.prepare("SELECT value FROM backup_probe").first("value"))!=="synthetic")throw Error("missing restored data");
 await db.prepare("DROP TABLE backup_probe").run();
 }finally{await mf.dispose()}
 `,
	);
	await run("node", ["restore.mjs"], app);
	env.PROTOCOL_GENERATED = "1";
	// Generated workers persist their D1 state in the same installation.
	for (const suite of ["protocol", "public", "publication-v1"]) {
		await run("npm", ["run", "db:rollback:local"], app);
		await run("npm", ["run", "db:migrate:local"], app);
		const test = new URL(`../../../tests/${suite}.test.mjs`, import.meta.url);
		console.log(await run("node", ["--test", fileURLToPath(test)], app));
	}
	if (process.argv.includes("--browser")) {
		await run("npm", ["run", "db:rollback:local"], app);
		await run("npm", ["run", "db:migrate:local"], app);
		const { compareHosts } = await import("./browser.js");
		await compareHosts(app);
	}
	// A 0.1.0-generated host keeps its files and stays open on the new runtime.
	const fixtures = new URL("./fixtures/0.1.0/", import.meta.url);
	const current = Object.fromEntries(
		["cloudflare.config.ts", "local.mjs"].map((file) => [
			file,
			readFileSync(join(app, file), "utf8"),
		]),
	);
	for (const file of Object.keys(current))
		copyFileSync(new URL(file, fixtures), join(app, file));
	for (const task of ["routes:check", "typecheck", "build"])
		await run("npm", ["run", task], app);
	writeFileSync(
		join(app, "upgrade.mjs"),
		`
 import {worker,migrate} from "./local.mjs";
 import assert from "node:assert/strict";
 const mf=await worker();
 try{
 const db=await mf.getD1Database("DB");
 await migrate(db);
 await db.prepare("UPDATE tp_public_site SET enabled=0").run();
 const url=await mf.ready;
 const get=(path,accept="text/html")=>fetch(new URL(path,url),{headers:{Accept:accept},redirect:"manual"});
 assert.equal((await get("/","application/json")).status,401);
 assert.equal((await get("/")).status,303);
 // Its configuration has no Artifacts namespace yet.
 assert.equal((await get("/ready")).status,503);
 assert.equal((await get("/team.css","text/css")).status,200);
 const gate=await get("/__site-gate");
 assert.equal(gate.status,404);
 assert.doesNotMatch(await gate.text(),/Site password/);
 assert.doesNotMatch(await (await get("/account")).text(),/Lock site/);
 }finally{await mf.dispose()}
 `,
	);
	await run("node", ["upgrade.mjs"], app);
	// Opt in to the password gate with the current template files.
	for (const [file, text] of Object.entries(current))
		writeFileSync(join(app, file), text);
	writeFileSync(
		join(app, "cloudflare.config.ts"),
		current["cloudflare.config.ts"].replace(
			'type: "off",',
			'type: "password",',
		),
	);
	await run("npm", ["run", "typecheck"], app);
	await run("npm", ["run", "build"], app);
	writeFileSync(
		join(app, "gate.mjs"),
		`
 import {readFileSync,writeFileSync} from "node:fs";
 import {worker,migrate} from "./local.mjs";
 import assert from "node:assert/strict";
 const config=JSON.parse(readFileSync(".cloudflare/output/v1/workers/default/worker.config.json"));
 assert.equal(config.assets.runWorkerFirst,true);
 assert.deepEqual(Object.keys(config.env).sort(),["ARTIFACTS","ARTIFACTS_NAMESPACE","DB","MEDIA","SITE_ASSETS","SITE_GATE","SITE_GATE_LIMIT","SITE_PASSWORD"]);
 assert.deepEqual(config.env.SITE_PASSWORD,{type:"secret"});
 const vars=readFileSync(".dev.vars","utf8");
 async function check(password){
 const mf=await worker();
 try{
 await migrate(await mf.getD1Database("DB"));
 const url=await mf.ready;
 const get=(path,cookie="",accept="text/html")=>fetch(new URL(path,url),{headers:{Accept:accept,Cookie:cookie},redirect:"manual"});
 const enter=(value)=>fetch(new URL("/__site-gate",url),{method:"POST",headers:{Origin:url.origin},body:new URLSearchParams({password:value,back:"/account"}),redirect:"manual"});
 if(!password){
 assert.equal((await get("/")).status,503);
 assert.equal((await get("/ready")).status,503);
 assert.equal((await enter("")).status,503);
 return;
 }
 const page=await get("/");
 assert.equal(page.status,401);
 assert.match(await page.text(),/Site password/);
 assert.equal((await get("/team.css","","text/css")).status,200);
 assert.equal((await get("/__zfb/routes.json","","application/json")).status,401);
 assert.equal((await get("/ready")).status,204);
 assert.equal((await enter("incorrect password")).status,401);
 const entry=await enter(password);
 assert.equal(entry.status,303);
 assert.equal(entry.headers.get("location"),"/account");
 const cookie=entry.headers.get("set-cookie").split(";")[0];
 assert.equal((await get("/",cookie)).status,303);
 assert.match(await (await get("/account",cookie)).text(),/Lock site/);
 const out=await fetch(new URL("/__site-gate/logout",url),{method:"POST",headers:{Origin:url.origin,Cookie:cookie},redirect:"manual"});
 assert.match(out.headers.get("set-cookie"),/Max-Age=0/);
 }finally{await mf.dispose()}
 }
 await check("");
 writeFileSync(".dev.vars",vars+"SITE_PASSWORD=synthetic local gate passphrase\\n",{mode:0o600});
 await check("synthetic local gate passphrase");
 `,
	);
	const vars = readFileSync(join(app, ".dev.vars"), "utf8");
	await run("node", ["gate.mjs"], app);
	// The gated generated host connects MCP clients through OAuth alone.
	await run("npm", ["run", "db:rollback:local"], app);
	await run("npm", ["run", "db:migrate:local"], app);
	const mcpGate = new URL("../../../tests/mcp-gate.test.mjs", import.meta.url);
	console.log(await run("node", ["--test", fileURLToPath(mcpGate)], app));
	writeFileSync(join(app, ".dev.vars"), vars, { mode: 0o600 });
	// Saved versions are copied to Git, gate off again.
	writeFileSync(
		join(app, "cloudflare.config.ts"),
		current["cloudflare.config.ts"],
	);
	for (const task of ["routes:check", "typecheck", "build"])
		await run("npm", ["run", task], app);
	writeFileSync(
		join(app, "git.mjs"),
		`
 import {worker,migrate} from "./local.mjs";
 import assert from "node:assert/strict";
 const mf=await worker();
 try{
 await migrate(await mf.getD1Database("DB"));
 const url=await mf.ready;
 const get=(path,accept="text/html")=>fetch(new URL(path,url),{headers:{Accept:accept},redirect:"manual"});
 assert.equal((await get("/","application/json")).status,401);
 assert.equal((await get("/ready")).status,204);
 const access=await fetch(new URL("/git?action=access&id=x",url),{method:"POST",headers:{Origin:url.origin,Accept:"application/json"},redirect:"manual"});
 assert.equal(access.status,401);
 const form=(action,values,cookie="")=>fetch(new URL("/account",url),{method:"POST",headers:{Origin:url.origin,Cookie:cookie},body:new URLSearchParams({action,...values}),redirect:"manual"});
 await form("request",{email:"admin@example.test"});
 const cookie=(await form("verify",{code:mf.messages.at(-1).code})).headers.get("set-cookie").split(";")[0];
 await form("profile",{name:"Kit Vale"},cookie);
 const db=await mf.getD1Database("DB");
 const owner=await db.prepare("SELECT id FROM user").first("id");
 await db.batch([
  db.prepare("INSERT INTO tp_posts(id,owner,client) VALUES('p',?,'')").bind(owner),
  db.prepare("INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live) VALUES('p',1,?,'T','S','P','B','[]',0)").bind(owner),
 ]);
 const team=async()=>(await fetch(new URL("/?view=team",url),{headers:{Accept:"text/html",Cookie:cookie}})).text();
 const until=Date.now()+20000;
 while(!/Every saved version is in Git and checked \\(1\\)/.test(await team())){
  if(Date.now()>until)assert.fail("Not copied in time: "+(await team()).match(/[^>]*saved version[^<]*/));
  await new Promise(done=>setTimeout(done,200));
 }
 // A new post, saved as the editor does: the answer comes once its commit is there.
 const write=async(id,data)=>{
  const response=await fetch(new URL("/?view=write&action="+data.action+"&id="+id,url),{method:"POST",headers:{Origin:url.origin,Cookie:cookie,Accept:"application/json","Content-Type":"application/json","X-Team-Posts-Writer":owner},body:JSON.stringify({key:crypto.randomUUID(),...data})});
  const text=await response.text();
  assert.equal(response.status,200,text);
  return JSON.parse(text);
 };
 const {id}=await write("",{action:"sync",revision:0,fields:{title:"T",summary:"",topic:"",body:"B"}});
 assert.equal((await write(id,{action:"checkpoint",head:0,revision:1,name:"First"})).version,1);
 assert.deepEqual(await db.prepare("SELECT verified,length(commit_oid) length FROM tp_commits WHERE post=?").bind(id).first(),{verified:1,length:40});
 }finally{await mf.dispose()}
 `,
	);
	// The checks above left members and posts of their own.
	rmSync(join(app, ".local"), { recursive: true, force: true });
	await run("node", ["git.mjs"], app);
	assert.equal(writes, 0);
	console.log("External consumer passed, zero registry writes");
} finally {
	registry.close();
	rmSync(root, { recursive: true, force: true });
}
