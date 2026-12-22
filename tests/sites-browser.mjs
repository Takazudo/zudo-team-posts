// Opens the packaged documentation and styleguide sites, or the live ones:
//   node tests/sites-browser.mjs
//   node tests/sites-browser.mjs --live <commit>
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { chromium } from "playwright";
import { filesOf, sites } from "../scripts/sites.mjs";

const live = process.argv[2] === "--live";
const commit = process.argv[3];
if (live) assert.match(commit ?? "", /^[0-9a-f]{40}$/, "Expected commit");
const evidence = "dist/evidence/sites" + (live ? "-live" : "");
mkdirSync(evidence, { recursive: true });

const pages = {
	docs: ["/", "/setup", "/cloudflare", "/article-contract", "/history"],
	styleguide: [
		"/",
		"/studio-Long",
		"/studio-Feed",
		"/studio-Article",
		"/session-panel-Long",
	],
};
// Cloudflare adds its Web Analytics beacon to the live pages for the whole zone.
const analytics = (url) =>
	live &&
	(url.startsWith("https://static.cloudflareinsights.com/beacon.min.js") ||
		new URL(url).pathname === "/cdn-cgi/rum");
const opened = [];
const workers = [];
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});

async function origin(name) {
	if (live) return sites[name].origin;
	const mf = new Miniflare(
		convertV4MiniflareOptions({
			host: "127.0.0.1",
			compatibilityDate: "2026-06-01",
			modules: true,
			script: "export default {}",
			assets: {
				directory: resolve(
					"dist/sites",
					name,
					".cloudflare/output/v1/workers/default/assets",
				),
				assetConfig: {
					html_handling: "auto-trailing-slash",
					not_found_handling: "404-page",
				},
			},
		}),
	);
	workers.push(mf);
	return new URL(await mf.ready).origin;
}

// Locations switch to a new version one by one, so one answer from it is not
// enough: a later request can still reach the previous version.
async function release(base) {
	const needed = live ? 6 : 1;
	let version;
	for (let attempt = 1, streak = 0; streak < needed; attempt++) {
		try {
			const response = await fetch(base + "/version.json");
			assert.equal(response.status, 200);
			version = await response.json();
			if (live) assert.equal(version.commit, commit);
			streak++;
		} catch (error) {
			if (!live || attempt >= 40) throw error;
			streak = 0;
		}
		if (streak < needed) await new Promise((done) => setTimeout(done, 5_000));
	}
	return version;
}

async function visit(name, base) {
	const version = await release(base);
	assert.equal(version.site, name);
	const packaged = filesOf(join("dist/sites", name, "assets"));
	for (const file of packaged.filter((file) => file !== "_headers")) {
		const response = await fetch(base + "/" + file);
		assert.equal(response.status, 200, `${name}: /${file}`);
		assert.equal(response.headers.get("x-content-type-options"), "nosniff");
		await response.arrayBuffer();
	}
	for (const path of ["/missing", "/posts/1", "/ops/isolated/README.md"]) {
		const response = await fetch(base + path);
		assert.equal(response.status, 404, `${name}: ${path}`);
		assert.match(await response.text(), /not found/i);
	}
	for (const width of [1440, 390])
		for (const colorScheme of ["light", "dark"]) {
			const context = await browser.newContext({
				viewport: { width, height: 900 },
				colorScheme,
				locale: "en-US",
				deviceScaleFactor: 2,
			});
			const page = await context.newPage();
			const problems = [];
			page.on("pageerror", (error) => problems.push(error.message));
			const report = (url, note = "") => {
				if (!analytics(url)) problems.push(note + url);
			};
			page.on("requestfailed", (request) => report(request.url(), "failed "));
			page.on("response", (response) => {
				if (response.status() >= 400) report(response.url());
			});
			page.on("request", (request) => {
				if (/^https?:/.test(request.url()) && !request.url().startsWith(base))
					report(request.url(), "external ");
			});
			for (const path of pages[name]) {
				const label = `${name}${path} ${width} ${colorScheme}`;
				const response = await page.goto(base + path, {
					waitUntil: "networkidle",
				});
				assert.equal(response.status(), 200, label);
				await page.evaluate(() => document.fonts.ready);
				const state = await page.evaluate(() => {
					const paint = document.createElement("canvas").getContext("2d");
					const probe = document.querySelector(".tp") ?? document.body;
					paint.fillStyle = "Canvas";
					paint.fillStyle = getComputedStyle(probe).color;
					paint.fillRect(0, 0, 1, 1);
					const [r, g, b] = paint.getImageData(0, 0, 1, 1).data;
					return {
						lightInk: r + g + b > 382,
						styled:
							/Inter|system-ui/.test(getComputedStyle(probe).fontFamily) &&
							[...document.styleSheets].every(
								(sheet) => sheet.cssRules.length > 0,
							),
						images: [...document.images]
							.filter((image) => image.complete && !image.naturalWidth)
							.map((image) => image.src),
						overflow:
							document.documentElement.scrollWidth -
							document.documentElement.clientWidth,
					};
				});
				assert.ok(state.styled, label);
				assert.deepEqual(state.images, [], label);
				assert.ok(state.overflow <= 0, `${label}: overflow ${state.overflow}`);
				assert.equal(state.lightInk, colorScheme === "dark", label);
				const slug = path.slice(1) || "index";
				await page.screenshot({
					path: `${evidence}/${name}-${slug}-${width}-${colorScheme}.png`,
				});
				opened.push({ url: base + path, width, colorScheme, status: 200 });
			}
			assert.deepEqual(problems, []);
			await page.goto(base + "/");
			await page.locator("li a").first().click();
			await page.waitForLoadState();
			assert.notEqual(new URL(page.url()).pathname, "/");
			await page.goto(base + "/missing");
			assert.ok(
				await page.evaluate(() =>
					getComputedStyle(document.body).fontFamily.includes("Inter"),
				),
				`${name}: unstyled 404 page`,
			);
			await page.screenshot({
				path: `${evidence}/${name}-404-${width}-${colorScheme}.png`,
			});
			await page.locator("main a").click();
			await page.waitForURL(base + "/");
			await context.close();
		}
}

try {
	await Promise.all(
		Object.keys(pages).map(async (name) => visit(name, await origin(name))),
	);
	writeFileSync(
		evidence + "/report.json",
		JSON.stringify({ commit: commit ?? null, opened }, null, "\t") + "\n",
	);
	console.log(`Opened ${opened.length} views without a failure`);
} finally {
	await browser.close();
	await Promise.all(workers.map((mf) => mf.dispose()));
}
