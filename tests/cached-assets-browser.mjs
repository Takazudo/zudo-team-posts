// A browser keeps the scripts, fonts and stylesheets, and still gets a new
// build at once. One address stands in front of an old and a new build.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { migrate, output, seed, worker } from "../scripts/local.mjs";
import { paths } from "../packages/zudo-team-posts/dist/writerbundle.js";

const copy = mkdtempSync(join(tmpdir(), "team-posts-build-"));
cpSync(output, copy, { recursive: true });
const bundle = join(copy, "bundle/_zfb_inner.mjs");
const version = paths.navigation.split("v=")[1];
const source = readFileSync(bundle, "utf8");
assert.ok(source.includes(version));
writeFileSync(bundle, source.replaceAll(version, "0123456789abcdef"));
const sheet = join(copy, "assets/team.css");
writeFileSync(sheet, readFileSync(sheet, "utf8") + "\nbody{outline:3px solid red}");

const builds = [];
for (const root of [output, copy]) {
	const mf = await worker(
		false,
		undefined,
		undefined,
		undefined,
		undefined,
		{},
		root,
	);
	await migrate(await mf.getD1Database("DB"));
	const cookie = await seed(mf, "Yuki Mori");
	builds.push({ mf, cookie, origin: new URL(await mf.ready).origin });
}
let build = builds[0],
	asked = [];
const front = createServer(async (req, res) => {
	asked.push(req.url);
	const response = await fetch(build.origin + req.url, {
		headers: { Accept: req.headers.accept ?? "*/*", Cookie: build.cookie },
		redirect: "manual",
	});
	for (const [name, value] of response.headers)
		if (!/^(content-(encoding|length)|transfer-encoding|connection)$/.test(name))
			res.setHeader(name, value);
	res.writeHead(response.status);
	res.end(Buffer.from(await response.arrayBuffer()));
});
await new Promise((done) => front.listen(0, "127.0.0.1", done));
const base = "http://127.0.0.1:" + front.address().port;
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const fixed = (address) =>
	/view=(font|typography|stylesheet|navigation)|asset=|action=(client|preference)|team\.css/.test(
		address,
	);
try {
	const page = await browser.newPage();
	const problems = [];
	page.on("console", (message) => {
		if (message.type() === "error") problems.push(message.text());
	});
	const visit = async (path) => {
		asked = [];
		await page.goto(base + path, { waitUntil: "networkidle" });
		return asked.filter(fixed).sort();
	};
	const pages = ["/", "/account", "/?view=write"];
	const first = [];
	for (const path of pages) first.push(...(await visit(path)));
	for (const name of ["font", "inbox", "navigation", "search", "typography"])
		assert.ok(first.includes(paths[name]), name);
	assert.ok(first.includes(paths.preference) && first.includes(paths.writer));
	assert.equal(new Set(first).size, first.length, "each file is loaded once");
	for (const path of pages) assert.deepEqual(await visit(path), [], path);

	build = builds[1];
	const updated = await visit("/");
	assert.equal(updated.length, 2, updated.join(" "));
	assert.ok(updated.some((address) => address.endsWith("v=0123456789abcdef")));
	assert.equal(
		await page.evaluate(() => getComputedStyle(document.body).outlineWidth),
		"3px",
	);
	assert.deepEqual(await visit("/"), []);
	assert.deepEqual(problems, []);

	// A page from the old build still gets its files, but does not keep them.
	for (const address of [paths.navigation, "/?view=navigation"]) {
		const response = await fetch(base + address);
		assert.equal(response.status, 200);
		assert.equal(response.headers.get("cache-control"), "private, no-store");
	}
} finally {
	await browser.close();
	front.close();
	await Promise.all(builds.map(({ mf }) => mf.dispose()));
	rmSync(copy, { recursive: true });
}
