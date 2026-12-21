// Browser acceptance for Git history on the write and history views.
// GIT_SHOTS=<dir> also writes the captures used for visual review.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { historyFixture } from "./history-fixture.mjs";
import { docEnd } from "./browser-keys.mjs";

const shots = process.env.GIT_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const axeSource = readFileSync(
	createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
	"utf8",
);
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const errors = [];
const findings = [];
const f = await historyFixture({ ARTIFACTS: "fixture", ARTIFACTS_NAMESPACE: "default" });
const off = await historyFixture();
const widths = [
	["desktop", 1440, 900],
	["mobile", 390, 844],
];
const schemes = ["light", "dark"];

async function open(fixture, cookie, path, { width = 1440, height = 900, scheme = "light", locale = "en-US" } = {}) {
	const context = await browser.newContext({
		viewport: { width, height },
		colorScheme: scheme,
		locale,
		reducedMotion: "reduce",
		// Only so the accessibility audit can inject axe; the page's own CSP is tested elsewhere.
		bypassCSP: true,
	});
	if (cookie)
		await context.addCookies([
			{
				name: cookie.split("=")[0],
				value: cookie.slice(cookie.indexOf("=") + 1),
				url: fixture.url.href,
				httpOnly: true,
			},
		]);
	const page = await context.newPage();
	page.setDefaultTimeout(8000);
	page.on("pageerror", (e) => errors.push(e.message));
	const response = await page.goto(new URL(path, fixture.url).href);
	return { page, context, status: response.status() };
}
const historyPath = (fixture, extra = "") => "/?view=history&id=" + fixture.id + extra;
async function audit(page, name) {
	await page.addScriptTag({ content: axeSource });
	const result = await page.evaluate(() =>
		globalThis.axe.run(document, {
			runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
			resultTypes: ["violations"],
		}),
	);
	// Only report findings inside the Git history surfaces this change adds.
	for (const v of result.violations)
		for (const node of v.nodes)
			if (/git-|event-git|history-notices/.test(node.html + node.target.join(" ")))
				findings.push({ name, rule: v.id, target: node.target.join(" ") });
}
async function capture(page, name) {
	if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: false });
}
const intents = (fixture) =>
	fixture.db.prepare("SELECT version,state FROM tp_git_intents WHERE post=? ORDER BY version").bind(fixture.id).all().then((r) => r.results);
const setState = (fixture, state) =>
	fixture.db.prepare("UPDATE tp_git_intents SET state=? WHERE post=?").bind(state, fixture.id).run();

try {
	// 1. Not opted in: the owner is offered Git history; the co-editor sees nothing new.
	for (const [label, width, height] of widths)
		for (const scheme of schemes) {
			// Below 800 px the timeline is its own list screen.
			const path = historyPath(f, width < 800 ? "&list=1" : "");
			const { page, context } = await open(f, f.cookies.admin, path, { width, height, scheme });
			await page.locator(".git-panel").first().waitFor();
			assert.match(await page.locator(".git-panel").innerText(), /Copy the versions you save/);
			await capture(page, `history-off-owner-${label}-${scheme}`);
			await audit(page, `history-off-owner-${label}-${scheme}`);
			await context.close();
		}
	{
		const { page, context } = await open(f, f.cookies.coeditor, historyPath(f));
		assert.equal(await page.locator(".git-panel").count(), 0);
		await context.close();
	}
	// An installation without Artifacts never shows the panel.
	{
		const { page, context } = await open(off, off.cookies.admin, historyPath(off));
		assert.equal(await page.locator(".git-panel").count(), 0);
		await capture(page, "history-disabled-owner-desktop-light");
		await context.close();
	}

	// 2. Keyboard: the owner reaches the opt-in button with Tab and turns it on with Enter.
	{
		const { page, context } = await open(f, f.cookies.admin, historyPath(f));
		const button = page.getByRole("button", { name: "Turn on Git history" });
		let reached = false;
		for (let i = 0; i < 60 && !reached; i++) {
			await page.keyboard.press("Tab");
			reached = await button.evaluate((el) => el === document.activeElement);
		}
		assert.ok(reached, "the opt-in button is in the tab order");
		assert.equal(
			await button.evaluate((el) => getComputedStyle(el).outlineStyle),
			"solid",
			"focus is visible",
		);
		await capture(page, "history-off-owner-focus");
		await page.keyboard.press("Enter");
		await page.waitForURL(/notice=gitOn/);
		assert.match(await page.locator(".history-notice").first().innerText(), /Git history is on/);
		await capture(page, "history-on-notice");
		await context.close();
	}

	// 3. Write view: a Save typed with an IME composition becomes a waiting version.
	{
		const { page, context } = await open(f, f.cookies.admin, "/?view=write&id=" + f.id, { locale: "ja-JP" });
		await page.waitForSelector("#mount .cm-content");
		await page.locator("#mount .cm-content").click();
		await page.keyboard.press(docEnd);
		const cdp = await context.newCDPSession(page);
		await cdp.send("Input.imeSetComposition", { text: "おりめ", selectionStart: 3, selectionEnd: 3 });
		await cdp.send("Input.insertText", { text: "折り目" });
		await page.locator('header [data-sync-status][data-state="synced"]').waitFor({ timeout: 15000 });
		await capture(page, "write-owner-desktop-light-ja");
		await page.click("#save");
		await page.fill("#checkpoint-name", "IME で保存");
		await page.getByRole("button", { name: "Save checkpoint" }).click();
		await page.locator("#checkpoint-name").waitFor({ state: "hidden" });
		const rows = await intents(f);
		assert.equal(rows.length, 1, JSON.stringify(rows));
		assert.equal(rows[0].state, "queued");
		const body = await f.db.prepare("SELECT body FROM tp_versions WHERE post=? AND version=?").bind(f.id, rows[0].version).first("body");
		assert.ok(body.endsWith("折り目"), "the composed text reached the saved version");
		await context.close();
	}

	// 4. Each delivery state for owner and co-editor, at both widths and schemes.
	const states = [
		["pending", "queued", /Waiting for Git history/],
		["kept", "delivered", /In Git history/],
		["failed", "failed", /Git history needs attention/],
		["conflict", "conflict", /Git history needs attention/],
	];
	for (const [name, state, badge] of states) {
		await setState(f, state);
		for (const [label, width, height] of widths)
			for (const scheme of schemes)
				for (const role of ["owner", "coeditor"]) {
					const cookie = role === "owner" ? f.cookies.admin : f.cookies.coeditor;
					const path = historyPath(f, width < 800 ? "&filter=all&list=1" : "&filter=all");
					const { page, context } = await open(f, cookie, path, { width, height, scheme });
					await page.locator(".event-git").first().waitFor();
					assert.match(await page.locator(".event-git").first().innerText(), badge);
					const banner = page.locator(".git-problem");
					if (role === "owner" && (state === "failed" || state === "conflict")) {
						assert.equal(await banner.count(), 1);
						assert.equal(await banner.getAttribute("role"), "alert");
						assert.equal(await banner.getByRole("button", { name: "Try again" }).count(), state === "failed" ? 1 : 0);
					} else assert.equal(await banner.count(), 0);
					if (role === "coeditor" && (state === "failed" || state === "conflict"))
						assert.match(await page.locator(".git-panel").innerText(), /owner can see what to do/);
					await capture(page, `history-${name}-${role}-${label}-${scheme}`);
					await audit(page, `history-${name}-${role}-${label}-${scheme}`);
					await context.close();
				}
	}
	// Paused: the owner can resume; the co-editor only reads the state.
	await f.db.prepare("UPDATE tp_git_repos SET state='paused' WHERE post=?").bind(f.id).run();
	{
		const { page, context } = await open(f, f.cookies.admin, historyPath(f));
		assert.match(await page.locator(".git-panel").innerText(), /paused/);
		await page.getByRole("button", { name: "Resume Git history" }).waitFor();
		await capture(page, "history-paused-owner-desktop-light");
		await context.close();
	}

	// 5. A member who is neither owner nor co-editor never sees the post's history.
	{
		const { page, context, status } = await open(f, f.cookies.reader, historyPath(f));
		assert.equal(await page.locator(".git-panel, .event-git").count(), 0);
		await capture(page, "history-reader-desktop-light");
		findings.push({ name: "reader-status", status });
		await context.close();
		assert.notEqual(status, 200);
	}

	// 6. An empty post: opting in before any version shows no badges.
	{
		const { id } = await f.kit.sync(undefined, {
			revision: 0,
			fields: { title: "", summary: "", topic: "", body: "" },
			key: crypto.randomUUID(),
		});
		const { page, context } = await open(f, f.cookies.admin, "/?view=history&id=" + id);
		await page.getByRole("button", { name: "Turn on Git history" }).click();
		await page.waitForURL(/notice=gitOn/);
		assert.equal(await page.locator(".event-git").count(), 0);
		await capture(page, "history-empty-owner-desktop-light");
		await context.close();
	}
	assert.deepEqual(errors, []);
	const violations = findings.filter((x) => x.rule);
	if (shots) writeFileSync(`${shots}/report.json`, JSON.stringify({ findings }, null, 2));
	assert.deepEqual(violations, [], JSON.stringify(violations, null, 2));
	console.log("git history browser checks passed");
} finally {
	await browser.close();
	await f.mf.dispose();
	await off.mf.dispose();
}
