import { placeholderContrast } from "./placeholder.mjs";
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
	for (const action of [
		"preference",
		"client",
		"snapshot",
		"assets",
		"members",
	]) {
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
			if (width === 1440 || width === 360) {
				const names = ["Post title", "Topic", "Summary"];
				const toggle = page.locator(".new-collection:visible").first();
				if (width === 1440) {
					await toggle.click();
					names.push("Search posts", "Collection name");
				}
				for (const name of names) {
					const field = page.locator(
						`[aria-label="${name}"][placeholder]:visible`,
					);
					assert.ok(await field.getAttribute("placeholder"));
					const ratio = await field.evaluate(placeholderContrast);
					assert.ok(
						ratio >= 4.5,
						`${name} ${colorScheme} ${width}: ${ratio}:1`,
					);
				}
				if (width === 1440) await toggle.click();
			}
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
	await page.goto(url.href);
	await page.getByRole("link", { name: "New post" }).click();
	assert.equal(page.url(), endpoint);
	await page.waitForSelector(".cm-content");
	const account = await page.context().newPage();
	account.setDefaultTimeout(5000);
	const response = await account.goto(url.href + "account");
	const toggle = account.getByRole("checkbox", { name: "Vim mode" });
	await toggle.waitFor();
	const hash = await account.locator("script").getAttribute("integrity");
	assert.ok(
		response
			.headers()
			["content-security-policy"].endsWith("script-src '" + hash + "'"),
	);
	const viewer = await page
		.locator("[data-reader]")
		.getAttribute("data-reader");
	const key = "team-posts:" + viewer + ":vim";
	assert.equal(await toggle.getAttribute("data-vim-member"), viewer);
	await account.evaluate(() =>
		localStorage.setItem("team-posts:other:vim", "on"),
	);
	await toggle.check();
	await page.waitForSelector('#vim[aria-pressed="true"]');
	assert.equal(
		await account.evaluate((k) => localStorage.getItem(k), key),
		"on",
	);
	await shot(account, "account-vim");
	await page.click("#vim");
	await account.waitForFunction(
		() => !document.querySelector("[data-vim-member]").checked,
	);
	assert.equal(
		await account.evaluate((k) => localStorage.getItem(k), key),
		"off",
	);
	assert.equal(
		await account.evaluate(() => localStorage.getItem("team-posts:other:vim")),
		"on",
	);
	await account.reload();
	assert.equal(await toggle.isChecked(), false);
	// The account link and writer rail both reach admin-only settings.
	await account.getByRole("link", { name: "Team settings" }).click();
	await account.waitForURL("**/?view=team");
	await account.getByRole("link", { name: "New post" }).click();
	await account.waitForSelector(".cm-content");
	await account.getByRole("link", { name: "Team settings" }).click();
	await account.waitForURL("**/?view=team");
	await account
		.getByRole("link", { name: "Configure Slack notifications" })
		.waitFor();
	await account.close();
	assert.equal(await page.locator(".cm-editor").count(), 1);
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
			assert.equal(
				await page.evaluate(() => document.activeElement.id),
				"paper",
			);
			await page.keyboard.press("Shift+Escape");
			assert.ok(await page.locator("#desk.maximized").isVisible());
			assert.equal(await page.locator("header").evaluate((e) => e.inert), true);
			await shot(page, "maximized");
			await page.click("#zoom");
			await page.waitForSelector("#divider", { state: "hidden" });
			assert.ok(await page.locator("#paper").isVisible());
			await page.click("#write");
			assert.ok(
				await page
					.locator(".cm-content")
					.evaluate((el) => el === document.activeElement),
			);
			await page.click("#zoom");
			await page.keyboard.press("Escape");
			await page.waitForSelector("#desk:not(.maximized)");
			await shot(page, "escape-restore");
			assert.equal(
				await page.evaluate(() => document.activeElement.id),
				"zoom",
			);
		} else {
			const divider = page.locator("#divider");
			await divider.press("ArrowRight");
			assert.equal(await divider.getAttribute("aria-valuenow"), "55");
			await shot(page, "divider-55");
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
	const canceled = page.waitForEvent("dialog").then(async (d) => {
		await d.dismiss();
		return d.type();
	});
	await page.click("header .new-post");
	assert.equal(await canceled, "confirm");
	assert.equal(await page.inputValue("#title"), "Writing together · 共同編集");
	await shot(page, "dirty-navigation");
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
	await shot(page, "private-media");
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
	await page.goto(url.href + "?view=post&id=" + encodeURIComponent(id));
	const edit = page.getByRole("link", { name: "Edit", exact: true });
	assert.equal(
		await edit.getAttribute("href"),
		"/?view=write&id=" + encodeURIComponent(id),
	);
	await edit.click();
	await page.waitForSelector(".cm-content");
	// Dismissing recovery does not give an existing post ownership of a
	// deferred blank draft, even after an in-place New post transition.
	const cross = await open(admin, endpoint);
	const blankKey = "team-posts:" + viewer + ":pending:";
	const blankCopies = () =>
		cross.evaluate(
			(root) =>
				Object.keys(sessionStorage)
					.filter((k) => k === root || k.startsWith(root + ":"))
					.map((k) => sessionStorage.getItem(k))
					.sort(),
			blankKey,
		);
	await cross.fill("#title", "Deferred blank");
	await cross.locator(".cm-content").click();
	await cross.keyboard.insertText("Original text");
	const original = await blankCopies();
	assert.equal(original.length, 1);
	cross.once("dialog", (d) => d.accept());
	await cross.reload();
	await cross.waitForSelector("#choices[open]");
	await cross.keyboard.press("Escape");
	await cross.goto(url.href + "?view=post&id=" + encodeURIComponent(id));
	await cross.getByRole("link", { name: "Edit", exact: true }).click();
	await cross.waitForSelector(".cm-content");
	assert.deepEqual(await blankCopies(), original);
	await cross.click("header .new-post");
	assert.equal(cross.url(), endpoint);
	const switched = await blankCopies();
	await cross.reload();
	await cross.waitForSelector(".cm-content");
	const reloaded = await blankCopies();
	console.log(
		"Deferred blank copies before switch, after New post and after reload",
		original.length,
		switched.length,
		reloaded.length,
	);
	assert.deepEqual(switched, original);
	assert.deepEqual(reloaded, original);
	await cross.waitForSelector("#choices[open]");
	await cross.keyboard.press("Escape");
	await cross.fill("#title", "Another blank");
	assert.equal((await blankCopies()).length, 2);
	await cross.click("#save");
	await notice(cross, "Saved v1");
	assert.deepEqual(await blankCopies(), original);
	const anotherID = new URL(cross.url()).searchParams.get("id");
	assert.ok(anotherID && anotherID !== id);
	await cross.fill("#summary", "Deferred existing post");
	cross.once("dialog", (d) => d.accept());
	await cross.reload();
	await cross.waitForSelector("#choices[open]");
	await cross.keyboard.press("Escape");
	await cross.click("header .new-post");
	await cross.reload();
	await cross.getByText("Recover draft", { exact: true }).click();
	assert.equal(await cross.inputValue("#title"), "Deferred blank");
	assert.equal(await cross.locator(".cm-content").innerText(), "Original text");
	await cross.click("#save");
	await notice(cross, "Saved v1");
	assert.equal((await blankCopies()).length, 0);
	await cross.goto(endpoint + "&id=" + encodeURIComponent(anotherID));
	await cross.getByText("Recover draft", { exact: true }).click();
	assert.equal(await cross.inputValue("#summary"), "Deferred existing post");
	await cross.context().close();
	const touch = await open(admin, page.url(), true);
	await touch.setViewportSize({ width: 390, height: 850 });
	await touch.tap("#preview");
	assert.ok(await touch.locator(".format").isHidden());
	await shot(touch, "narrow-preview");
	await touch.tap("#zoom");
	await touch.tap("#zoom");
	assert.ok(await touch.locator("#paper").isVisible());
	await touch.tap("#write");
	assert.ok(await touch.locator(".format").isVisible());
	await touch.fill("#title", "編集中の原稿");
	// Portable composition event regression only. Device IME checks are separate.
	async function syntheticComposition(page) {
		for (const selector of ["#title", "#summary", ".cm-content"]) {
			const target = page.locator(selector);
			await target.focus();
			await target.dispatchEvent("compositionstart");
			await page.tap("#zoom");
			await page.setViewportSize({ width: 900, height: 850 });
			await page.keyboard.press("Escape");
			assert.ok(await page.locator("#desk.maximized").isVisible());
			await page.click("#quick");
			await page.setViewportSize({ width: 390, height: 850 });
			await page.tap("#zoom");
			await page.tap("#save");
			await target.dispatchEvent("compositionend");
		}
	}
	await syntheticComposition(touch);
	assert.equal((await api.history(id)).length, 6);
	touch.once("dialog", (d) => d.accept());
	await touch.reload();
	await touch.waitForSelector("#choices[open]");
	await touch.keyboard.press("Escape");
	await touch.fill("#title", "Later independent changes");
	touch.once("dialog", (d) => d.accept());
	await touch.reload();
	await touch.waitForSelector("#choices[open]");
	assert.equal(
		await touch.getByText("Recover draft", { exact: true }).count(),
		2,
	);
	await touch.getByRole("button", { name: "Cancel" }).click();
	await touch.reload();
	await touch.waitForSelector("#choices[open]");
	await touch.getByText("Recover draft", { exact: true }).first().click();
	assert.equal(await touch.inputValue("#title"), "編集中の原稿");
	await shot(touch, "touch-recovery");
	await touch.context().close();
	await page.click("#fresh");
	assert.equal(await body.innerText().then((s) => s.trim()), "");
	console.log(
		"Passed responsive editor, Vim :w, offline retry, image insertion, draft and explicit publication.",
	);
	// Distinguish an offline publication from a committed request with a lost response.
	const outbox = (postID) =>
		db
			.prepare("SELECT count(*) n FROM tp_outbox WHERE post=?")
			.bind(postID)
			.first("n");
	const publication = await open(admin, endpoint);
	await publication.setViewportSize({ width: 1440, height: 850 });
	await publication.fill("#title", "Earlier unpublished title");
	await publication.locator(".cm-content").click();
	await publication.keyboard.insertText(
		'## Using `tools`\n<Tabs>\n<TabItem label="First">A</TabItem>\n<TabItem label="Second" default>Run `pnpm`</TabItem>\n</Tabs>',
	);
	const heading = publication.locator("#mount .zudo-md-heading").first();
	await heading.waitFor();
	assert.ok(
		await heading.evaluate(
			(node) =>
				Number(getComputedStyle(node).fontWeight) >= 600 &&
				getComputedStyle(node).color !==
					getComputedStyle(node.closest(".cm-line")).color,
		),
	);
	assert.equal(
		await publication.locator("#paper h2 code").textContent(),
		"tools",
	);
	assert.equal(
		await publication.getByRole("tabpanel").locator("code").textContent(),
		"pnpm",
	);
	await publication.getByRole("tab", { name: "Second" }).press("Home");
	assert.equal(await publication.getByRole("tabpanel").textContent(), "A");
	await shot(publication, "preview-tabs");
	await publication.context().setOffline(true);
	await publication.click("#publish");
	await notice(publication, "interrupted");
	await publication.fill("#title", "Current private copy");
	await publication.context().setOffline(false);
	await publication.click("#save");
	await publication.waitForSelector("#choices[open]");
	assert.equal(
		await publication
			.getByText("Publish current text", { exact: true })
			.count(),
		0,
	);
	await shot(publication, "interrupted-publication");
	await publication.getByText("Save current draft", { exact: true }).click();
	await notice(publication, "Saved v1");
	const privateID = new URL(publication.url()).searchParams.get("id");
	assert.equal((await api.read(privateID, 1)).title, "Current private copy");
	assert.equal(await outbox(privateID), 0);
	await assert.rejects(api.read(privateID), (e) => e.code === "unavailable");
	await publication.route(
		"**/?view=write&action=save**",
		async (route) => {
			const committed = await route.fetch();
			assert.equal(committed.status(), 200);
			await route.abort();
		},
		{ times: 1 },
	);
	await publication.click("#publish");
	await notice(publication, "interrupted");
	await publication.fill("#title", "Newer private copy");
	await publication.click("#save");
	await publication.getByText("Save current draft", { exact: true }).click();
	await notice(publication, "Saved v3");
	assert.equal((await api.read(privateID)).title, "Current private copy");
	assert.equal((await api.read(privateID, 3)).title, "Newer private copy");
	assert.equal((await api.history(privateID)).length, 3);
	assert.equal(await outbox(privateID), 1);
	await publication.context().setOffline(true);
	await publication.click("#publish");
	await notice(publication, "interrupted");
	await publication.fill("#title", "Only this title should update");
	await publication.context().setOffline(false);
	await publication.click("#publish");
	await publication
		.getByText("Update with current text", { exact: true })
		.click();
	await notice(publication, "Published v4");
	assert.equal(
		(await api.read(privateID)).title,
		"Only this title should update",
	);
	assert.equal((await api.history(privateID)).length, 4);
	assert.equal(await outbox(privateID), 1);
	await publication.context().close();
	console.log(
		"Passed canceled recovery, tab defaults, interrupted publication and one publication event.",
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
	assert.equal(await second.locator('a[href="/?view=team"]').count(), 0);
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
