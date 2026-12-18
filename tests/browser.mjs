import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { StudioMark } from "../packages/zudo-team-posts/dist/index.js";
import { typeAsset } from "../packages/zudo-team-posts/dist/reader.js";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
const catalog = createServer(async (req, res) => {
	if (req.url === "/?view=typography" || req.url === "/?view=font") {
		const asset = typeAsset(req.url.slice(7));
		res.setHeader("content-type", asset.headers.get("content-type"));
		res.end(Buffer.from(await asset.arrayBuffer()));
		return;
	}
	if (req.url === "/authenticated-home.html") {
		res.setHeader("content-type", "text/html");
		res.end(
			'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/team.css"><link rel="stylesheet" href="/?view=typography"><title>Authenticated home</title><body><div class="tp account"><header><span class="line">' +
				renderToString(StudioMark()) +
				'Team Posts</span></header><main class="flex"><h1>Welcome, Yuki Mori</h1><nav aria-label="Team"><a href="/account">Your account</a> · <a href="/?view=feed">Team feed</a> · <a href="/?view=write">New post</a></nav></main></div></body></html>',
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
import { exerciseReading } from "./reading.mjs";
import { worker, migrate, seed } from "../scripts/local.mjs";
const mf = await worker(false, ({ email }) => {
	if (email === "blocked@example.test")
		return new Response(null, {
			status: 400,
			headers: { "X-Team-Posts-Handoff": "rejected" },
		});
	return email === "paused@example.test" ? 503 : 204;
});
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
						getComputedStyle(el.closest(".tp")).backgroundColor,
					]);
				assert.equal(layout[0], "flex");
				assert.equal(layout[1], width);
				assert.ok(layout[2] < 800);
				assert.equal(
					layout[3],
					colorScheme === "dark" ? "rgb(25, 29, 39)" : "rgb(255, 255, 255)",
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
	await exerciseReading(mf, context, token);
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
						getComputedStyle(el.closest(".tp")).backgroundColor,
						Array.from(
							el.querySelectorAll("button,input:not([type=hidden])"),
						).every((node) => node.getBoundingClientRect().right <= innerWidth),
					]);
				assert.deepEqual(layout, [
					width,
					colorScheme === "dark" ? "rgb(25, 29, 39)" : "rgb(255, 255, 255)",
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
	for (const [kind, label, field] of [
		["profile", "Edit profile", "Display name"],
		["invite", "Invite member", "Email address"],
	]) {
		const opener = actual.getByRole("button", { name: label });
		for (const colorScheme of ["light", "dark"])
			for (const width of [360, 390, 768, 1440]) {
				await actual.setViewportSize({ width, height: 800 });
				await actual.emulateMedia({ colorScheme });
				await opener.focus();
				await actual.keyboard.press("Enter");
				const dialog = actual.getByRole("dialog");
				await dialog.waitFor();
				if (kind === "invite") {
					assert.equal(
						await dialog
							.getByLabel(field)
							.evaluate((el) => getComputedStyle(el, "::placeholder").color),
						colorScheme === "dark" ? "rgb(190, 199, 215)" : "rgb(89, 98, 114)",
					);
				}
				assert.ok(
					await dialog
						.getByLabel(field)
						.evaluate((el) => el === document.activeElement),
				);
				assert.ok(
					await dialog.evaluate(
						(el) =>
							el.scrollWidth === el.clientWidth &&
							el.offsetWidth === Math.round(Math.min(460, innerWidth * 0.94)),
					),
				);
				await actual.screenshot({
					path:
						"dist/evidence/" + kind + "-" + colorScheme + "-" + width + ".png",
				});
				if (colorScheme === "dark") await dialog.getByText("Cancel").click();
				else await actual.keyboard.press("Escape");
				await dialog.waitFor({ state: "hidden" });
				assert.ok(await opener.evaluate((el) => el === document.activeElement));
			}
	}
	const before = mf.messages.length;
	for (const [kind, pattern] of [
		["invite-failed", /could not be confirmed/],
		["invite-suppressed", /No new invitation/],
	]) {
		await actual.getByRole("button", { name: "Invite member" }).click();
		await actual.getByLabel("Email address").fill("paused@example.test");
		await actual.getByText("Send invitation").click();
		await feedback(actual, kind, pattern);
		assert.equal(mf.messages.length, before + 1);
		assert.equal(await actual.getByLabel("Email").inputValue(), "");
	}
	await actual.getByRole("button", { name: "Invite member" }).click();
	await actual.getByLabel("Email address").fill("blocked@example.test");
	await actual.getByText("Send invitation").click();
	await feedback(
		actual,
		"invite-rejected",
		/rejected the invitation before sending/,
	);
	assert.ok(!(await actual.content()).includes("blocked@example.test"));
	await actual.getByRole("button", { name: "Invite member" }).click();
	await actual.getByLabel("Email address").fill("reader@example.test");
	await actual.getByText("Send invitation").click();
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
	await signIn.getByRole("button", { name: "Edit profile" }).click();
	await signIn.getByLabel("Display name").fill("   ");
	await signIn.getByText("Save changes").click();
	await feedback(signIn, "invalid-profile", /Enter a display name/);
	await signIn.getByRole("link", { name: "Review form" }).click();
	await signIn.waitForSelector("#profile:focus");
	await signIn.getByRole("button", { name: "Edit profile" }).click();
	await signIn.getByLabel("Display name").fill("読者");
	await signIn.getByLabel("Introduction").fill("Synthetic introduction");
	await signIn.getByLabel("Profile image").selectOption("pine");
	await signIn.getByText("Save changes").click();
	await signIn.reload();
	assert.equal(await signIn.getByLabel("Display name").inputValue(), "読者");
	assert.equal(
		await signIn.getByLabel("Introduction").inputValue(),
		"Synthetic introduction",
	);
	await signIn.getByRole("button", { name: "Edit profile" }).click();
	assert.equal(await signIn.getByLabel("Profile image").inputValue(), "pine");
	await signIn.getByLabel("Display name").fill("Unsaved change");
	await signIn.getByText("Cancel").click();
	await signIn.reload();
	assert.equal(await signIn.getByLabel("Display name").inputValue(), "読者");
	const image = await signIn
		.locator("#profile > .portrait img")
		.getAttribute("src");
	await captureAccount(signIn, "member");
	// Native dialogs and ordinary POSTs must work in this JavaScript-disabled context.
	assert.equal(actual.url(), url + "account?section=invitations#members");
	// The same fragment navigation would keep the pre-redemption document.
	await actual.reload();
	await actual.locator(".inv-status.accepted").first().waitFor();
	await actual
		.locator(".inv-item")
		.filter({ hasText: "blocked@example.test" })
		.getByText("Mail handoff failed")
		.waitFor();
	const unconfirmed = actual
		.locator(".inv-item")
		.filter({ hasText: "paused@example.test" });
	await unconfirmed.getByText("Mail handoff unconfirmed").waitFor();
	await unconfirmed.locator(".inv-status.pending").waitFor();
	assert.equal(await unconfirmed.getByText("Mail handoff failed").count(), 0);
	const cancel = unconfirmed.getByRole("button", {
		name: /Cancel invitation for/,
	});
	await cancel.focus();
	await actual.keyboard.press("Enter");
	const confirm = actual.getByRole("dialog");
	await confirm.waitFor();
	await actual.keyboard.press("Tab");
	assert.ok(
		await confirm.evaluate((el) => el.contains(document.activeElement)),
	);
	await actual.keyboard.press("Escape");
	assert.ok(await cancel.evaluate((el) => el === document.activeElement));
	await cancel.click();
	await confirm.getByRole("button", { name: "Cancel invitation" }).click();
	await actual.locator(".inv-status.cancelled").waitFor();
	await actual.locator('select[name="status"]').selectOption("cancelled");
	await actual.getByRole("button", { name: "Filter" }).click();
	await actual.waitForURL(/status=cancelled/);
	assert.equal(await actual.locator(".inv-item").count(), 1);
	await actual.getByRole("link", { name: "Members", exact: true }).click();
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
