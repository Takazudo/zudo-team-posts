import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const catalog = createServer((req, res) => {
	if (req.url === "/authenticated-home.html") {
		res.setHeader("content-type", "text/html");
		res.end(
			'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/team.css"><title>Authenticated home</title><body><main class="flex"><p>Team Posts</p><h1>Welcome, Yuki Mori</h1><nav aria-label="Team"><a href="/account">Your account</a></nav></main></body></html>',
		);
		return;
	}
	if (
		![
			"/team.css",
			"/session-panel-Member.html",
			"/session-panel-Long.html",
		].includes(req.url)
	) {
		res.writeHead(404).end();
		return;
	}
	res.setHeader(
		"content-type",
		req.url.endsWith(".css") ? "text/css" : "text/html",
	);
	res.end(readFileSync(resolve("dist/catalog", req.url.slice(1))));
});
await new Promise((done) => catalog.listen(0, "127.0.0.1", done));
const base = "http://127.0.0.1:" + catalog.address().port;
import assert from "node:assert/strict";
import { worker, migrate, seed } from "../scripts/local.mjs";
const mf = await worker(false, ({ email }) =>
	email === "paused@example.test" ? 503 : 204,
);
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
try {
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const url = String(await mf.ready);
	const token = await seed(mf, "Yuki Mori");
	const context = await browser.newContext({
		javaScriptEnabled: false,
		reducedMotion: "reduce",
	});
	await context.addCookies([
		{
			name: token.split("=")[0],
			value: token.slice(token.indexOf("=") + 1),
			url,
			httpOnly: true,
		},
	]);
	const actual = await context.newPage();
	const story = await context.newPage();
	await actual.goto(url);
	await story.goto(base + "/authenticated-home.html");
	mkdirSync("dist/evidence", { recursive: true });
	for (const colorScheme of ["light", "dark"]) {
		for (const width of [
			360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281, 1440,
		]) {
			const tag = colorScheme + "-" + width;
			for (const page of [actual, story]) {
				await page.setViewportSize({ width, height: 800 });
				await page.emulateMedia({ colorScheme });
				assert.equal(
					await page.locator("h1").innerText(),
					"Welcome, Yuki Mori",
				);
				const layout = await page
					.locator("main")
					.evaluate((el) => [
						getComputedStyle(el).display,
						document.documentElement.scrollWidth,
						el.getBoundingClientRect().bottom,
						getComputedStyle(el).backgroundColor,
					]);
				assert.equal(layout[0], "flex");
				assert.equal(layout[1], width);
				assert.ok(layout[2] < 800);
				assert.equal(
					layout[3],
					colorScheme === "dark" ? "rgb(36, 41, 49)" : "rgb(255, 255, 255)",
				);
			}
			const capture = (page, kind) =>
				page.screenshot({ path: "dist/evidence/" + tag + "-" + kind + ".png" });
			assert.ok(
				(await capture(actual, "worker")).equals(await capture(story, "story")),
				tag,
			);
			for (const page of [actual, story]) {
				await page.keyboard.press("Tab");
				assert.equal(
					await page.locator('a[href="/account"]:focus-visible').count(),
					1,
				);
				assert.equal(
					await page.getByText("Private team · Local preview").count(),
					0,
				);
			}
			assert.ok(
				(await capture(actual, "worker-focused")).equals(
					await capture(story, "story-focused"),
				),
				tag + " focus",
			);
			for (const page of [actual, story]) await page.reload();
			console.log(tag, "matched");
		}
	}
	const guest = await browser.newContext({
		javaScriptEnabled: false,
		reducedMotion: "reduce",
	});
	const signIn = await guest.newPage();
	await signIn.goto(url);
	assert.equal(await signIn.locator("h1").innerText(), "Sign in");
	await actual.keyboard.press("Tab");
	await actual.keyboard.press("Enter");
	await actual.waitForURL(new URL("/account", url).href);
	await story.goto(base + "/session-panel-Member.html");
	await story.keyboard.press("Tab");
	await story.keyboard.press("Enter");
	assert.ok(await story.getByText("Private team · Local preview").isVisible());
	await story.locator("summary").click();
	assert.equal(await story.locator("details[open]").count(), 0);
	const captureAccount = async (page, kind) => {
		for (const colorScheme of ["light", "dark"])
			for (const width of [
				360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281, 1440,
			]) {
				await page.setViewportSize({ width, height: 800 });
				await page.emulateMedia({ colorScheme });
				const layout = await page
					.locator("main")
					.evaluate((el) => [
						document.documentElement.scrollWidth,
						getComputedStyle(el).backgroundColor,
						Array.from(
							el.querySelectorAll("button,input:not([type=hidden])"),
						).every((node) => node.getBoundingClientRect().right <= innerWidth),
					]);
				assert.deepEqual(layout, [
					width,
					colorScheme === "dark" ? "rgb(36, 41, 49)" : "rgb(255, 255, 255)",
					true,
				]);
				await page.screenshot({
					path:
						"dist/evidence/" + kind + "-" + colorScheme + "-" + width + ".png",
					fullPage: true,
				});
			}
	};
	await captureAccount(signIn, "signin");
	await captureAccount(actual, "admin");
	const feedback = async (page, kind, text) => {
		const alert = page.getByRole("alert");
		await alert.waitFor();
		await page.waitForSelector("#feedback:focus");
		assert.match(await alert.innerText(), text);
		await page.screenshot({
			path: "dist/evidence/" + kind + ".png",
			fullPage: true,
		});
	};
	await signIn
		.getByLabel("Sign-in or invitation code")
		.fill("invalid-synthetic-code");
	await signIn.getByText("Continue").click();
	await feedback(signIn, "invalid-code", /Request a new sign-in code/);
	assert.equal(
		await signIn.getByLabel("Sign-in or invitation code").inputValue(),
		"",
	);
	await signIn.keyboard.press("Tab");
	await signIn.keyboard.press("Enter");
	await signIn.waitForSelector("#code:focus");
	await actual.getByText("Make member").click();
	await feedback(actual, "last-admin", /Make another member an administrator/);
	const before = mf.messages.length;
	for (const [kind, pattern] of [
		["invite-failed", /could not be confirmed/],
		["invite-suppressed", /No new invitation/],
	]) {
		await actual.getByLabel("Email").fill("paused@example.test");
		await actual.getByText("Invite member").click();
		await feedback(actual, kind, pattern);
		assert.equal(mf.messages.length, before + 1);
		assert.equal(await actual.getByLabel("Email").inputValue(), "");
	}
	await actual.getByLabel("Email").fill("reader@example.test");
	await actual.getByText("Invite member").click();
	assert.equal(mf.messages.at(-1).email, "reader@example.test");
	assert.match(
		await actual.getByRole("status").innerText(),
		/accepted the invitation/,
	);
	await signIn
		.getByLabel("Sign-in or invitation code")
		.fill(mf.messages.at(-1).code);
	await signIn.keyboard.press("Enter");
	await signIn.waitForURL(url);
	await signIn.getByText("Your account").click();
	assert.equal(await signIn.getByText("Manage members").count(), 0);
	await signIn.getByLabel("Display name").fill("読者");
	await signIn.getByLabel("Introduction").fill("Synthetic introduction");
	await signIn.getByLabel("Profile image").selectOption("pine");
	await signIn.getByText("Save profile").click();
	await signIn.reload();
	assert.equal(await signIn.getByLabel("Display name").inputValue(), "読者");
	assert.equal(
		await signIn.getByLabel("Introduction").inputValue(),
		"Synthetic introduction",
	);
	const image = await signIn.locator("img").getAttribute("src");
	await captureAccount(signIn, "member");
	await actual.reload();
	await actual
		.locator("form")
		.filter({ hasText: "reader@example.test" })
		.getByText("Revoke access")
		.click();
	assert.equal((await signIn.goto(new URL(image, url).href)).status(), 200);
	assert.equal(await signIn.locator("h1").innerText(), "Sign in");
	console.log("Account forms and two-context revocation passed");
	await story.goto(base + "/session-panel-Long.html");
	await story.setViewportSize({ width: 360, height: 800 });
	assert.equal(
		await story.evaluate(() => document.documentElement.scrollWidth),
		360,
	);
} finally {
	catalog.close();
	await browser.close();
	await mf.dispose();
}
