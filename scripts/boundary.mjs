import { execFileSync } from "node:child_process";
import {
	readFileSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const read = (path) => readFileSync(path, "utf8");
const allowed = new Map([
	["packages/zudo-team-posts", "@takazudo/zudo-team-posts"],
	["packages/create-zudo-team-posts", "create-zudo-team-posts"],
]);
for (const path of execFileSync(
	"git",
	["ls-files", "-co", "--exclude-standard"],
	{ encoding: "utf8" },
)
	.split("\n")
	.filter((x) => /(^|\/)package\.json$/.test(x))) {
	const pkg = JSON.parse(read(path));
	if (pkg.private !== true)
		assert.equal(pkg.name, allowed.get(path.slice(0, -13)) ?? null, path);
}
const assets = "examples/local/.cloudflare/output/v1/workers/default/assets/";
const files = readdirSync(assets, { recursive: true, withFileTypes: true })
	.filter((f) => f.isFile())
	.map((f) => join(f.parentPath, f.name).slice(assets.length))
	.sort();
const fonts = readdirSync("packages/zudo-team-posts/team-fonts")
	.map((name) => "team-fonts/" + name)
	.sort();
assert.deepEqual(files, [
	"__zfb/routes.json",
	"favicon.svg",
	"img/social-card.png",
	...fonts,
	"team.css",
]);
for (const file of fonts)
	assert.ok(
		readFileSync(assets + file).equals(
			readFileSync("packages/zudo-team-posts/" + file),
		),
		file,
	);
for (const file of ["__zfb/routes.json", "team.css"])
	assert.doesNotMatch(
		read(assets + file),
		/Yuki Mori|preview_sessions|tp_members|BETTER_AUTH_SECRET|Synthetic secret|data:|@import|url\((?!"?\/team-fonts\/)/i,
	);
// The stylesheet names every font that ships, and no other file.
assert.deepEqual(
	[
		...new Set(
			[...read(assets + "team.css").matchAll(/url\("?\/([^")]+)/g)].map(
				(match) => match[1],
			),
		),
	].sort(),
	fonts.filter((file) => file.endsWith(".woff2")),
);
assert.match(read(assets + "favicon.svg"), /prefers-color-scheme: dark/);
assert.doesNotMatch(
	read(assets + "favicon.svg"),
	/https?:\/\/(?!www\.w3\.org\/2000\/svg)|data:/i,
);
const socialCard = readFileSync(assets + "img/social-card.png");
assert.equal(socialCard.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
assert.equal(socialCard.readUInt32BE(16), 1200);
assert.equal(socialCard.readUInt32BE(20), 630);
assert.ok(
	JSON.parse(read(assets + "__zfb/routes.json")).routes.every(
		(r) => r.prerender === false,
	),
);
assert.match(read(assets + "team.css"), /\.flex\s*\{\s*display:\s*flex/);
const cwd = mkdtempSync(join(tmpdir(), "posts-consumer-"));
try {
	const run = (cmd, args) =>
		execFileSync(cmd, args, { cwd, encoding: "utf8", timeout: 120000 });
	const [pack] = JSON.parse(
		run("npm", [
			"pack",
			resolve("packages/zudo-team-posts"),
			"--ignore-scripts",
			"--json",
		]),
	);
	for (const { path } of pack.files)
		assert.match(
			path,
			/^(dist\/[a-z]+(\.d\.ts|\.js)|(panel|themes)\.css|team-fonts\/(OFL\.txt|[A-Za-z0-9-]+\.woff2)|package\.json|migrations\/\d+(\.down)?\.sql|README\.md|CHANGELOG\.md|LICENSE|NOTICE\.txt)$/,
		);
	writeFileSync(join(cwd, "package.json"), '{"private":true,"type":"module"}');
	run("npm", [
		"install",
		"--no-audit",
		"--no-fund",
		"--ignore-scripts",
		"./" + pack.filename,
		"@takazudo/zfb@10.1.0",
	]);
	const pkg = "node_modules/@takazudo/zudo-team-posts/";
	run("node_modules/.bin/zfb", [
		"css",
		"--input",
		pkg + "panel.css",
		"--source",
		pkg + "dist/index.js",
		"--output",
		"team.css",
		"--no-default-highlight-styles",
	]);
	assert.equal(read(join(cwd, "team.css")), read(assets + "team.css"));
	run("node", [
		"--input-type=module",
		"-e",
		`
 import {TeamPanel} from '@takazudo/zudo-team-posts'
 import {handleProtocol,handle,documentHtml,withMember} from '@takazudo/zudo-team-posts/server'
 import {routeSource} from '@takazudo/zudo-team-posts/routes'
 import {accessSync} from 'node:fs'
 for(const path of ['panel.css','migrations/0001.sql','migrations/0001.down.sql','migrations/0002.sql','migrations/0002.down.sql','migrations/0003.sql','migrations/0003.down.sql','migrations/0005.sql','migrations/0005.down.sql','migrations/0006.sql','migrations/0006.down.sql','migrations/0007.sql','migrations/0007.down.sql','migrations/0008.sql','migrations/0008.down.sql','migrations/0009.sql','migrations/0009.down.sql','migrations/0010.sql','migrations/0010.down.sql','migrations/0011.sql','migrations/0011.down.sql','migrations/0012.sql','migrations/0012.down.sql','migrations/0013.sql','migrations/0013.down.sql'])accessSync(new URL(import.meta.resolve('@takazudo/zudo-team-posts/'+path)))
 if(typeof handleProtocol!=="function"||!routeSource("account").includes('"account"') || (await withMember(new Request("https://example.test"),{BETTER_AUTH_URL:"https://example.test"},"member",async()=>new Response("private"))).status!==401)throw Error("Guard contract")
 if(!TeamPanel({name:'Local'})||!documentHtml('Local').includes('Welcome, Local')||!routeSource('home').includes('prerender = false')||(await handle(new Request('http://127.0.0.1'),{BETTER_AUTH_URL:"http://127.0.0.1",DB:{prepare:()=>({first:async()=>null})}},'home')).status!==401)throw Error('Consumer contract')
 `,
	]);
	console.log("Verified external consumer and assets", pack.integrity);
} finally {
	rmSync(cwd, { recursive: true, force: true });
}
