import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { migrate, seed, post, worker } from "../scripts/local.mjs";
import {
	memberArticles,
	agentArticles,
} from "../packages/zudo-team-posts/dist/server.js";
const mf = await worker();
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const errors = [];
try {
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const url = await mf.ready;
	const admin = await seed(mf, "Yuki Mori");
	async function open(cookie, href, hasTouch = false) {
		const context = await browser.newContext({
			reducedMotion: "reduce",
			hasTouch,
		});
		await context.addCookies([
			{
				name: cookie.split("=")[0],
				value: cookie.slice(cookie.indexOf("=") + 1),
				url: url.href,
				httpOnly: true,
			},
		]);
		const page = await context.newPage();
		page.setDefaultTimeout(5000);
		page.on("pageerror", (e) => {
			errors.push(e.message);
			console.error(e.message);
		});
		page.on("console", (msg) => {
			if (msg.type() === "error") console.log(msg.text().slice(0, 200));
		});
		await page.goto(href);
		await page.waitForSelector(".cm-content");
		await page.evaluate(() => document.fonts.ready);
		return page;
	}
	const endpoint = url.href + "?view=write";
	for (const action of ["client", "snapshot", "assets", "members"]) {
		const denied = await fetch(endpoint + "&action=" + action);
		assert.equal(denied.status, 401);
	}
	const foreign = await fetch(endpoint, {
		method: "POST",
		headers: { Origin: "https://example.invalid", Cookie: admin },
		body: "{}",
	});
	assert.equal(foreign.status, 403);
	const page = await open(admin, endpoint);
	mkdirSync("dist/writing", { recursive: true });
	for (const colorScheme of ["light", "dark"]) {
		await page.emulateMedia({ colorScheme });
		for (const width of [
			1440, 390, 360, 768, 1023, 1024, 1025, 1279, 1280, 1281,
		]) {
			await page.setViewportSize({ width, height: 850 });
			await page.waitForTimeout(75);
			await page.screenshot({
				path: "dist/writing/new-" + colorScheme + "-" + width + ".png",
			});
			assert.equal(
				await page.evaluate(() => document.documentElement.scrollWidth),
				width,
			);
		}
	}
	const shot = (p, name) =>
		p.screenshot({ path: "dist/writing/" + name + ".png" });
	const notice = (p, part) =>
		p.locator("#notice").filter({ hasText: part }).waitFor();
	await page.emulateMedia({ colorScheme: "light" });
	for (const width of [863, 864]) {
		await page.setViewportSize({ width: width + 60, height: 850 });
		await page.locator("#desk").evaluate((e, w) => {
			e.parentElement.style.width = w + "px";
		}, width);
		await page.waitForFunction(
			(w) => document.querySelector("#desk").dataset.split === String(w >= 864),
			width,
		);
		assert.equal((await page.locator("#desk").boundingBox()).width, width);
		await shot(page, "width-" + width);
		if (width === 863) {
			await page.click("#preview");
			await page.click("#zoom");
			await page.waitForSelector("#divider");
			assert.equal(await page.locator("header").evaluate((e) => e.inert), true);
			await shot(page, "maximized");
			await page.click("#zoom");
			await page.waitForSelector("#divider", { state: "hidden" });
			assert.ok(await page.locator("#paper").isVisible());
			await page.click("#write");
		} else {
			const divider = page.locator("#divider");
			await divider.press("ArrowRight");
			assert.equal(await divider.getAttribute("aria-valuenow"), "55");
			await divider.press("Enter");
			assert.equal(await divider.getAttribute("aria-valuenow"), "50");
		}
	}
	await page
		.locator("#desk")
		.evaluate((e) => e.parentElement.style.removeProperty("width"));
	await page.setViewportSize({ width: 1440, height: 850 });
	const body = page.locator(".cm-content");
	await page.fill("#title", "Writing together · 共同編集");
	await body.click();
	await page.keyboard.insertText("A\nbody\nZ");
	await page.click("#zoom");
	await page.click("#vim");
	await body.click();
	await page.keyboard.press("Escape");
	await page.keyboard.type(":w");
	await page.keyboard.press("Enter");
	await notice(page, "Saved v1");
	assert.equal(
		await page.locator("#zoom").getAttribute("aria-label"),
		"Restore editor",
	);
	await shot(page, "vim");
	await page.click("#vim");
	await page.click("#zoom");
	const id = new URL(page.url()).searchParams.get("id");
	assert.ok(id);
	const env = await mf.getBindings();
	const api = memberArticles(
		env,
		new Request(url, {
			method: "POST",
			headers: { origin: url.origin, cookie: admin },
		}),
	);
	assert.equal((await api.read(id, 1)).body, "A\nbody\nZ");
	await body.focus();
	await page.keyboard.press("Control+Home");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("End");
	await page.keyboard.insertText("!");
	await page.context().setOffline(true);
	await page.click("#save");
	await notice(page, "interrupted");
	await page.context().setOffline(false);
	await page.click("#save");
	await notice(page, "Saved v2");
	await page.reload();
	await page.waitForSelector(".cm-content");
	assert.equal((await api.read(id, 2)).body, "A\nbody!\nZ");
	await page.route("**/?view=write&action=upload**", (route) => route.abort(), {
		times: 1,
	});
	await page.click("#assets");
	await page
		.locator("#answers input")
		.setInputFiles("scripts/studio/zudo-team-posts-slack.png");
	await notice(page, "interrupted");
	assert.equal(await page.locator("#paper img").count(), 0);
	await page.click("#assets");
	await page
		.locator("#answers input")
		.setInputFiles("scripts/studio/zudo-team-posts-slack.png");
	await page.locator("#paper img").evaluate((img) => img.decode());
	await page.click("#save");
	await notice(page, "Saved v3");
	assert.match((await api.read(id, 3)).body, /asset:/);
	await db
		.prepare(
			"INSERT INTO tp_notification_policy VALUES(1,'synthetic',1,1,'all',80)",
		)
		.run();
	await page.click("#publish");
	await notice(page, "Published v4");
	await page.fill("#title", "Private follow-up");
	await page.click("#save");
	await notice(page, "Saved v5");
	assert.equal((await api.read(id)).title, "Writing together · 共同編集");
	await page.click("#publish");
	await notice(page, "Published v6");
	assert.equal(
		await db
			.prepare("SELECT count(*) n FROM tp_outbox WHERE post=?")
			.bind(id)
			.first("n"),
		1,
	);
	const touch = await open(admin, page.url(), true);
	await touch.setViewportSize({ width: 390, height: 850 });
	await touch.tap("#preview");
	await touch.tap("#zoom");
	await touch.tap("#zoom");
	assert.ok(await touch.locator("#paper").isVisible());
	await touch.tap("#write");
	await touch.fill("#title", "編集中の原稿");
	await touch.locator("#title").dispatchEvent("compositionstart");
	await touch.tap("#save");
	await touch.locator("#title").dispatchEvent("compositionend");
	assert.equal((await api.history(id)).length, 6);
	touch.once("dialog", (d) => d.accept());
	await touch.reload();
	await touch.getByText("Recover draft", { exact: true }).click();
	assert.equal(await touch.inputValue("#title"), "編集中の原稿");
	await shot(touch, "touch-recovery");
	await touch.context().close();
	await page.click("#fresh");
	assert.equal(await body.innerText().then((s) => s.trim()), "");
	console.log(
		"Passed responsive editor, Vim :w, offline retry, image insertion, draft and explicit publication.",
	);
	await post(mf, { action: "invite", email: "peer@example.test" }, admin);
	const peer = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	await post(mf, { action: "profile", name: "Editor Two" }, peer);
	const owner = await db
		.prepare("SELECT id FROM user WHERE email='admin@example.test'")
		.first("id");
	const agent = agentArticles(env, async () => ({
		member: owner,
		client: "test-writer",
		scopes: ["draft", "read", "publish"],
		expiresAt: Date.now() + 60000,
	}));
	const initial = { body: "A\nbody\nZ", title: "Shared document" };
	const draft = await agent.save(
		{ ...initial, agentName: "Notebook" },
		{ key: "first", expected: 0, publish: false },
	);
	const path = url.href + "?view=write&id=" + draft.id;
	await page.goto(path);
	await page.click("#share");
	await page.getByText("Invite Editor Two").click();
	await notice(page, "Editors updated");
	const second = await open(peer, path);
	await second.fill("#title", "Peer title");
	await second.click("#save");
	await notice(second, "Saved v3");
	await body.focus();
	await page.keyboard.press("Control+Home");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("ArrowRight");
	await page.keyboard.insertText("!");
	await agent.save(
		{ ...initial, body: "X\nA\nbody\nZ\nY", title: "Peer title" },
		{ id: draft.id, key: "agent", expected: 3, publish: false },
	);
	await page.click("#save");
	await page.getByText("Apply to my draft").click();
	assert.equal(await page.inputValue("#title"), "Peer title");
	const lines = () =>
		body
			.locator(".cm-line")
			.allTextContents()
			.then((rows) => rows.join("\n"));
	assert.equal(await lines(), "X\nA\nbo!dy\nZ\nY");
	await page.click("#undo");
	assert.equal(await lines(), "X\nA\nbody\nZ\nY");
	await page.click("#redo");
	assert.equal(await lines(), "X\nA\nbo!dy\nZ\nY");
	await page.fill("#title", "Owner title");
	await page.click("#save");
	await notice(page, "Saved v5");
	await second.fill("#title", "Another title");
	await second.click("#save");
	await second.getByLabel("Resolve title").selectOption("mine");
	await shot(second, "conflict");
	await second.getByText("Apply to my draft").click();
	await second.click("#save");
	await notice(second, "Saved v6");
	const latest = await api.read(draft.id, 6);
	assert.equal(latest.title, "Another title");
	assert.equal(latest.body, "X\nA\nbo!dy\nZ\nY");
	const fresh = await open(admin, path);
	assert.equal(await fresh.inputValue("#title"), "Another title");
	assert.equal(
		await fresh
			.locator(".cm-line")
			.allTextContents()
			.then((rows) => rows.join("\n")),
		latest.body,
	);
	await fresh.context().close();
	await second.fill("#summary", "Unsaved changes");
	await second.route(
		"**/?view=write&action=save**",
		async (route) => {
			await post(
				mf,
				{
					action: "revoked",
					id: await db
						.prepare("SELECT id FROM user WHERE email='peer@example.test'")
						.first("id"),
				},
				admin,
			);
			await route.continue();
		},
		{ times: 1 },
	);
	await second.click("#save");
	await notice(second, "Access lost");
	assert.equal(await second.inputValue("#summary"), "Unsaved changes");
	assert.equal((await api.history(draft.id)).length, 6);
	console.log(
		"Passed two-member and agent edits, stored revisions, conflict recovery, atomic undo/redo and mid-save revocation.",
	);
	assert.deepEqual(errors, []);
} finally {
	await browser.close();
	await mf.dispose();
}
