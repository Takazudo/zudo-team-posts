// Browser acceptance for the copies of the saved versions: the app makes them
// by itself, and Team settings shows how far they are.
// COPIES_SHOTS=<dir> also writes the captures used for visual review.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { historyFixture } from "./history-fixture.mjs";

const shots = process.env.COPIES_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const axeSource = readFileSync(
	createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
	"utf8",
);
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const f = await historyFixture();
const errors = [];

async function open(path, { width = 1440, height = 900, scheme = "light" } = {}) {
	const context = await browser.newContext({
		viewport: { width, height },
		colorScheme: scheme,
		reducedMotion: "reduce",
		// Only so the accessibility audit can inject axe; the page's own CSP is tested elsewhere.
		bypassCSP: true,
	});
	const cookie = f.cookies.admin;
	await context.addCookies([
		{
			name: cookie.split("=")[0],
			value: cookie.slice(cookie.indexOf("=") + 1),
			url: f.url.href,
			httpOnly: true,
		},
	]);
	const page = await context.newPage();
	page.setDefaultTimeout(8000);
	page.on("pageerror", (e) => errors.push(e.message));
	await page.goto(new URL(path, f.url).href);
	return { page, context };
}
/** The box fits its page, passes the audit and is captured, at both widths and in both schemes. */
async function check(name, text) {
	for (const [label, width, height] of [["desktop", 1440, 900], ["mobile", 390, 844]])
		for (const scheme of ["light", "dark"]) {
			const { page, context } = await open("/?view=team", { width, height, scheme });
			const box = page.locator("#copies");
			await box.scrollIntoViewIfNeeded();
			assert.match(await box.innerText(), text);
			assert.ok(
				await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
				"no sideways scrolling",
			);
			assert.equal(
				await page.locator("#copy").evaluate((form) => getComputedStyle(form).display),
				"none",
				"the form without fields takes no room",
			);
			const gaps = await page.evaluate(() =>
				[...document.querySelectorAll("main h2:has(~ .box)")].map((heading) => {
					let box = heading;
					while (!box.matches(".box")) box = box.nextElementSibling;
					return box.getBoundingClientRect().top - heading.getBoundingClientRect().bottom;
				}),
			);
			assert.ok(gaps.length > 1 && Math.max(...gaps) - Math.min(...gaps) < 1, `even gaps: ${gaps}`);
			await page.addScriptTag({ content: axeSource });
			const { violations } = await page.evaluate(() =>
				globalThis.axe.run("#copies", {
					runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
				}),
			);
			assert.deepEqual(violations.map((v) => v.id), [], `${name} ${label} ${scheme}`);
			if (shots) await page.screenshot({ path: `${shots}/${name}-${label}-${scheme}.png` });
			await context.close();
		}
}

try {
	// 1. Opening the page starts the copying, and it ends without anybody doing something.
	const { page, context } = await open("/?view=team");
	const done = /Every saved version is in Git and checked \(5\)/;
	for (let i = 0; i < 40; i++) {
		if (done.test(await page.locator("#copies").innerText())) break;
		await page.waitForTimeout(250);
		await page.reload();
	}
	assert.equal(await page.locator("#copies button").count(), 0);
	await check("done", done);

	// 2. A problem names the post and can be tried again with the keyboard.
	await f.db
		.prepare("UPDATE tp_repositories SET checked=0,problem='account-capacity',retry=9e15")
		.run();
	await f.db.prepare("UPDATE tp_commits SET verified=NULL").run();
	await check("problem", /has no room/);
	await page.reload();
	await page.getByRole("button", { name: "Try again" }).focus();
	await page.keyboard.press("Enter");
	for (let i = 0; i < 40; i++) {
		await page.waitForTimeout(250);
		await page.goto(new URL("/?view=team", f.url).href);
		if (done.test(await page.locator("#copies").innerText())) break;
	}
	assert.match(await page.locator("#copies").innerText(), done);

	// 3. History has nothing to turn on.
	await page.goto(new URL("/?view=history&id=" + f.id, f.url).href);
	await page.locator("main").waitFor();
	assert.doesNotMatch(await page.locator("body").innerText(), /\bGit\b/);
	await context.close();
	assert.deepEqual(errors, []);
	console.log("copies browser checks passed");
} finally {
	await browser.close();
	await f.mf.dispose();
}
