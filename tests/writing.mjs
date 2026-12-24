import { placeholderContrast } from "./placeholder.mjs";
import { docEnd, docStart, selectAll, undo } from "./browser-keys.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { migrate, seed, post, worker } from "../scripts/local.mjs";
import {
	memberArticles,
	agentArticles,
} from "../packages/zudo-team-posts/dist/server.js";
import { headScript } from "../packages/zudo-team-posts/dist/theme.js";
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
	// Tests use the shortest sync delay unless a step chooses another.
	async function delay(page, seconds) {
		await page.evaluate((s) => {
			const member = document.querySelector("[data-reader]").dataset.reader;
			const key = "team-posts:" + member + ":editor";
			const value = JSON.parse(localStorage.getItem(key) ?? "{}");
			localStorage.setItem(key, JSON.stringify({ ...value, delay: s }));
		}, seconds);
		await page.reload();
		await page.waitForSelector(".cm-content");
	}
	const synced = (p) =>
		p.waitForSelector('header [data-sync-status][data-state="synced"]', {
			timeout: 8000,
		});
	const syncState = (p) =>
		p.locator("header [data-sync-status]").getAttribute("data-state");
	async function record(p) {
		await p.evaluate(() => {
			window.syncStates = [];
			const node = document.querySelector("header [data-sync-status]");
			new MutationObserver(() => {
				if (window.syncStates.at(-1) !== node.dataset.state)
					window.syncStates.push(node.dataset.state);
			}).observe(node, { attributes: true, attributeFilter: ["data-state"] });
		});
	}
	const endpoint = url.href + "?view=write";
	for (const action of [
		"preference",
		"client",
		"snapshot",
		"assets",
		"members",
		"draft",
		"version",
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
	const env = await mf.getBindings();
	const api = memberArticles(
		env,
		new Request(url, {
			method: "POST",
			headers: { origin: url.origin, cookie: admin },
		}),
	);
	const draftRow = (post) =>
		db
			.prepare("SELECT revision,base,title,body FROM tp_drafts WHERE post=?")
			.bind(post)
			.first();
	const idOf = (p) => new URL(p.url()).searchParams.get("id");

	// Personal settings: the General Vim toggle and the Editor tab share one store.
	await page.goto(url.href);
	await page.getByRole("banner").getByRole("link", { name: "New post" }).click();
	assert.equal(page.url(), endpoint);
	await page.waitForSelector(".cm-content");
	const viewer = await page
		.locator("[data-reader]")
		.getAttribute("data-reader");
	const account = await page.context().newPage();
	account.setDefaultTimeout(5000);
	await account.goto(url.href + "?view=search");
	await account.evaluate(
		(m) => localStorage.setItem("team-posts:" + m + ":vim", "on"),
		viewer,
	);
	const response = await account.goto(url.href + "account");
	const themeHash =
		"sha256-" + createHash("sha256").update(headScript).digest("base64");
	const toggle = account.getByRole("checkbox", { name: "Vim mode" });
	await toggle.waitFor();
	const hashes = await account
		.locator("script[src]")
		.evaluateAll((all) => all.map((s) => s.integrity));
	const allowed = response
		.headers()
		["content-security-policy"].match(/script-src ([^;]+)/)[1]
		.split(" ");
	for (const hash of [themeHash, ...hashes])
		assert.ok(allowed.includes("'" + hash + "'"), hash);
	assert.ok(
		allowed.every((source) => /^'sha256-[\w+/]+=*'$/.test(source)),
		"only hashed scripts run on the account page",
	);
	assert.equal(await toggle.getAttribute("data-vim-member"), viewer);
	assert.equal(await toggle.isChecked(), true, "legacy Vim key migrated");
	assert.equal(
		await account.evaluate(
			(m) => localStorage.getItem("team-posts:" + m + ":vim"),
			viewer,
		),
		null,
	);
	await page.locator("#position").filter({ hasText: "normal" }).waitFor();
	await toggle.uncheck();
	await page.waitForFunction(
		() => !document.querySelector("#position").textContent.includes("normal"),
	);
	await shot(account, "account-general");
	await account.locator("main").getByRole("link", { name: "Editor" }).click();
	await account.waitForURL("**/?view=settings&section=editor");
	await account.waitForSelector("[data-sample] .cm-content");
	await shot(account, "settings-page");
	await account.getByRole("link", { name: "General" }).click();
	await account
		.getByRole("navigation", { name: "Team", exact: true })
		.getByRole("link", { name: "Team settings" })
		.click();
	await account.waitForURL("**/?view=team");
	await account.getByRole("banner").getByRole("link", { name: "New post" }).click();
	await account.waitForSelector(".cm-content");
	await account.close();

	// Container width decides split or tabs; the tabs preference always uses tabs.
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
			await page.click("#zoom");
			await page.waitForSelector("#divider", { state: "hidden" });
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
	// The scrolling body is one explicit Tab stop and scrolls from the keyboard.
	await page.setViewportSize({ width: 360, height: 850 });
	const content = page.locator("#mount .cm-content");
	assert.equal(await content.getAttribute("tabindex"), "0");
	assert.equal(await page.locator('#mount [tabindex="0"]').count(), 1);
	await content.click();
	await page.keyboard.insertText("line\n".repeat(80));
	await page.keyboard.press(docStart);
	await page.waitForFunction(
		() => document.querySelector("#mount .cm-scroller").scrollTop < 40,
	);
	await page.keyboard.press("Shift+Tab");
	assert.equal(await content.evaluate((e) => e === document.activeElement), false);
	await page.keyboard.press("Tab");
	assert.equal(await content.evaluate((e) => e === document.activeElement), true);
	await page.keyboard.press("PageDown");
	await page.waitForFunction(
		() => document.querySelector("#mount .cm-scroller").scrollTop > 100,
	);
	await page.keyboard.press(selectAll);
	await page.keyboard.press("Delete");
	assert.equal((await content.innerText()).trim(), "");
	await page.setViewportSize({ width: 1440, height: 850 });

	// A new post: local recovery first, then the server draft, then a stable URL.
	await delay(page, 30);
	await record(page);
	const body = page.locator("#mount .cm-content");
	await page.fill("#title", "Writing together · 共同編集");
	await body.click();
	await page.keyboard.insertText("A\nbody\nZ");
	assert.equal(await syncState(page), "saving");
	await page
		.locator('header [data-sync-status][data-state="local"]')
		.waitFor();
	assert.match(page.url(), /[?&]draft=new-[0-9a-f-]{36}$/);
	await shot(page, "saved-locally");
	await page.reload();
	await page.waitForSelector(".cm-content");
	assert.equal(await page.inputValue("#title"), "Writing together · 共同編集");
	assert.equal(await body.innerText(), "A\nbody\nZ");
	await page.locator("#notice").filter({ hasText: "Recovered" }).waitFor();
	await record(page);
	await page.click("header [data-sync-status]");
	await page.selectOption("#sync-delay", "1");
	await page.getByRole("button", { name: "Sync now" }).click();
	await synced(page);
	await page.keyboard.press("Escape");
	const id = idOf(page);
	assert.ok(id);
	assert.deepEqual(
		await page.evaluate(() => window.syncStates.slice(-2)),
		["syncing", "synced"],
	);
	assert.equal((await draftRow(id)).body, "A\nbody\nZ");
	assert.equal(
		await page.evaluate(
			() =>
				Object.keys(localStorage).filter(
					(k) => k.startsWith("team-posts:recovery:") && k.includes(":article:"),
				).length,
		),
		0,
		"acknowledged edits leave no recovery copy",
	);
	await page.reload();
	await page.waitForSelector(".cm-content");
	await record(page);
	await body.click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText("!");
	await page.locator('header [data-sync-status][data-state="saving"]').waitFor({ state: "attached" });
	await synced(page);
	assert.deepEqual(await page.evaluate(() => window.syncStates), [
		"saving",
		"local",
		"syncing",
		"synced",
	].filter((_, i, all) => i < all.length));

	// Checkpoints by button, keyboard shortcut and Vim :w. Autosaves stay grouped.
	await page.click("#save");
	await page.fill("#checkpoint-name", "First outline");
	await page.fill("#checkpoint-notes", "Private reasoning for co-editors");
	await shot(page, "checkpoint-dialog");
	await page.focus("#checkpoint-name");
	await page.keyboard.press("Enter");
	await notice(page, "Checkpoint saved · First outline · v1");
	await body.click();
	await page.keyboard.insertText("?");
	await synced(page);
	await page.keyboard.press("Control+s");
	await page.fill("#checkpoint-name", "Shortcut");
	await page.getByRole("button", { name: "Save checkpoint" }).click();
	await notice(page, "· v2");
	await page.click("#editor-settings");
	await page.check("#pref-vim");
	await page.click("#back-to-editor");
	await body.click();
	await page.keyboard.press("Escape");
	await page.keyboard.type("A!");
	await page.keyboard.press("Escape");
	await page.keyboard.type(":w");
	await page.keyboard.press("Enter");
	await page.locator("#checkpoint-name").waitFor();
	await page.fill("#checkpoint-name", "From Vim");
	await page.keyboard.press("Enter");
	await notice(page, "· v3");
	await page.click("#editor-settings");
	await page.uncheck("#pref-vim");
	await page.click("#back-to-editor");
	const checkpoints = await db
		.prepare(
			"SELECT c.name,c.notes FROM tp_checkpoints c JOIN tp_versions v ON v.seq=c.revision WHERE v.post=? ORDER BY v.version",
		)
		.bind(id)
		.all();
	assert.deepEqual(
		checkpoints.results.map((r) => r.name),
		["First outline", "Shortcut", "From Vim"],
	);
	assert.equal(checkpoints.results[0].notes, "Private reasoning for co-editors");
	assert.ok(
		(await db.prepare("SELECT count(*) n FROM tp_saves WHERE post=?").bind(id).first("n")) <= 5,
		"autosaves are grouped, not one per keystroke",
	);

	// Publish, Update only when the content differs, Move to draft and republish.
	await db
		.prepare(
			"INSERT INTO tp_notification_policy VALUES(1,'synthetic',1,1,'all',80)",
		)
		.run();
	const outbox = (postID) =>
		db
			.prepare("SELECT count(*) n FROM tp_outbox WHERE post=?")
			.bind(postID)
			.first("n");
	await page.click("#publish");
	await page.getByText("Uses the latest checkpoint").waitFor();
	await shot(page, "publish-dialog");
	await page.getByRole("button", { name: "Publish post" }).click();
	await notice(page, "Published to team");
	assert.equal(await page.locator("#publish").textContent(), "Update");
	assert.ok(await page.locator("#publish").isDisabled());
	assert.ok(await page.locator("#pending-edits").isHidden());
	assert.equal((await api.read(id)).title, "Writing together · 共同編集");
	assert.equal(await outbox(id), 1);
	await page.fill("#summary", "A new summary");
	assert.ok(await page.locator("#pending-edits").isVisible());
	assert.ok(await page.locator("#publish").isEnabled());
	await page.fill("#summary", "");
	assert.ok(await page.locator("#publish").isDisabled(), "equal again");
	await page.fill("#topic", "Design");
	await synced(page);
	await shot(page, "unpublished-changes");
	assert.equal(
		await page.locator("#pending-edits").getAttribute("href"),
		"/?view=history&id=" + id + "&compare=published",
	);
	await page.click("#publish");
	await page.getByText("This will also create one checkpoint").waitFor();
	await page.getByRole("button", { name: "Update post" }).click();
	await notice(page, "Updated for team");
	assert.equal((await api.read(id)).topic, "Design");
	await page.click("#state");
	await shot(page, "status-menu");
	await page.getByRole("menuitemradio", { name: /Draft/ }).click();
	await page.getByText("This removes the post from the team feed").waitFor();
	await page.getByRole("button", { name: "Move to draft" }).click();
	await notice(page, "Moved to draft");
	assert.equal(await page.locator("#state").getAttribute("data-status"), "draft");
	await assert.rejects(api.read(id), (e) => e.code === "unavailable");
	const reading = await fetch(url.href + "?view=post&id=" + id, {
		headers: { cookie: admin },
	});
	assert.equal(reading.status, 404);
	await page.click("#publish");
	await page.getByRole("button", { name: "Publish post" }).click();
	await notice(page, "Published to team");
	assert.equal(idOf(page), id);
	assert.equal(await outbox(id), 1, "republication sends no second summary");

	// My posts counts and filters.
	const second = await open(admin, endpoint);
	await delay(second, 1);
	await second.fill("#title", "Private only");
	await synced(second);
	await second.goto(url.href + "?view=drafts");
	const count = (name) =>
		second
			.locator(".post-tabs a", { hasText: name })
			.locator("span")
			.textContent();
	assert.deepEqual(
		[await count("All"), await count("Drafts"), await count("Published")],
		["2", "1", "1"],
	);
	await shot(second, "my-posts");
	await second.locator(".post-tabs a", { hasText: "Drafts" }).click();
	await second
		.locator('.post-tabs a[aria-current="page"]', { hasText: "Drafts" })
		.waitFor();
	assert.deepEqual(
		await second.locator(".managed-title a").allTextContents(),
		["Private only"],
	);
	await second.locator(".post-tabs a", { hasText: "Published" }).click();
	await second
		.locator('.post-tabs a[aria-current="page"]', { hasText: "Published" })
		.waitFor();
	assert.deepEqual(
		await second.locator(".managed-title a").allTextContents(),
		["Writing together · 共同編集"],
	);
	await second.context().close();

	// Offline edits stay local until the connection returns; lost acknowledgements replay.
	await record(page);
	await page.context().setOffline(true);
	await body.click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText("\noffline line");
	await page
		.locator('header [data-sync-status][data-state="offline"]')
		.waitFor({ timeout: 8000 });
	await shot(page, "offline");
	await page.context().setOffline(false);
	await synced(page);
	assert.match((await draftRow(id)).body, /offline line$/);
	const before = (await draftRow(id)).revision;
	await page.route(
		"**/?view=write&action=sync**",
		async (route) => {
			const committed = await route.fetch();
			assert.equal(committed.status(), 200);
			await route.abort();
		},
		{ times: 1 },
	);
	await page.keyboard.insertText(" after");
	await page
		.locator('header [data-sync-status][data-state="error"]')
		.waitFor({ timeout: 8000 });
	await synced(page);
	assert.equal((await draftRow(id)).revision, before + 1, "one write for a replay");

	// IME composition holds the server write until composition ends.
	await body.click();
	await body.dispatchEvent("compositionstart");
	await page.keyboard.insertText("変換");
	await page.waitForTimeout(2500);
	assert.doesNotMatch((await draftRow(id)).body, /変換/);
	await page.keyboard.press("Control+s");
	assert.equal(await page.locator("#choices[open]").count(), 0);
	await body.dispatchEvent("compositionend");
	await synced(page);
	assert.match((await draftRow(id)).body, /変換/);

	// Two tabs on one post merge non-overlapping edits; overlapping titles ask.
	const tab = await page.context().newPage();
	tab.setDefaultTimeout(8000);
	await tab.goto(page.url());
	await tab.waitForSelector(".cm-content");
	await tab.locator("#mount .cm-content").click();
	await tab.keyboard.press(docStart);
	await tab.keyboard.insertText("Top. ");
	await synced(tab);
	await body.click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText(" bottom");
	await synced(page);
	const merged = (await draftRow(id)).body;
	assert.match(merged, /^Top\. A/);
	assert.match(merged, / bottom$/);
	assert.equal(await page.locator("#mount .cm-content").innerText(), merged);
	await tab.fill("#title", "Tab title");
	await synced(tab);
	await page.fill("#title", "Page title");
	await page.getByLabel("Resolve title").waitFor();
	await shot(page, "conflict");
	await page.getByLabel("Resolve title").selectOption("mine");
	await page.getByText("Apply to my draft").click();
	await synced(page);
	assert.equal((await draftRow(id)).title, "Page title");
	await tab.close();

	// A version recorded elsewhere while the draft has edits is merged before a checkpoint.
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
	const shared = await agent.save(
		{ body: "A\nbody\nZ", title: "Shared document", agentName: "Notebook" },
		{ key: "first", expected: 0, publish: false },
	);
	const path = url.href + "?view=write&id=" + shared.id;
	await page.goto(path);
	await page.waitForSelector(".cm-content");
	await page.click("#share");
	await page.getByText("Invite Editor Two").click();
	await notice(page, "Editors updated");
	const peerPage = await open(peer, path);
	await delay(peerPage, 1);
	assert.equal(await peerPage.locator('a[href="/?view=team"]').count(), 0);
	await body.click();
	await page.keyboard.press(docStart);
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("End");
	await page.keyboard.insertText("!");
	await synced(page);
	await agent.save(
		{ body: "X\nA\nbody\nZ", title: "Agent title" },
		{ id: shared.id, key: "agent", expected: 1, publish: false },
	);
	await page.click("#save");
	await page.fill("#checkpoint-name", "After agent");
	await page.getByRole("button", { name: "Save checkpoint" }).click();
	await page.getByText("The draft changed").first().waitFor();
	await synced(page);
	assert.equal(await page.inputValue("#title"), "Agent title");
	assert.equal(await body.innerText(), "X\nA\nbody!\nZ");
	await page.getByRole("button", { name: "Save checkpoint" }).click();
	await notice(page, "Checkpoint saved · After agent");
	await page.click("#undo");
	await page.waitForFunction(() =>
		document.querySelector("#mount .cm-content").innerText.includes("body\nZ"),
	);
	await page.click("#redo");

	// A draft whose base was never a version merges from blank text, not version 0.
	const lone = await open(admin, endpoint);
	await delay(lone, 1);
	await lone.fill("#title", "Lone draft");
	await synced(lone);
	const loneId = idOf(lone);
	await lone.click("#save");
	await lone.fill("#checkpoint-name", "First");
	await lone.getByRole("button", { name: "Save checkpoint" }).click();
	await notice(lone, "Checkpoint saved · First");
	await db
		.prepare("UPDATE tp_drafts SET base=0 WHERE post=?")
		.bind(loneId)
		.run();
	await lone.reload();
	await lone.waitForSelector(".cm-content");
	for (let i = 0; (await draftRow(loneId)).base !== 1; i++) {
		assert.ok(i < 80, "the draft rebased onto version 1");
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	await synced(lone);
	assert.equal(await lone.inputValue("#title"), "Lone draft");
	await lone.context().close();

	// A co-editor revoked mid-session keeps their edits on the device.
	await peerPage.reload();
	await peerPage.waitForSelector(".cm-content");
	await peerPage.fill("#summary", "Unsynced peer summary");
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
	await peerPage
		.locator('header [data-sync-status][data-state="error"]')
		.waitFor({ timeout: 8000 });
	assert.match(
		await peerPage.locator("header [data-sync-status]").getAttribute("title"),
		/Access lost/,
	);
	assert.equal(await peerPage.inputValue("#summary"), "Unsynced peer summary");
	assert.ok(
		await peerPage.evaluate(() =>
			Object.keys(localStorage).some((k) => k.startsWith("team-posts:recovery:")),
		),
	);
	await peerPage.context().close();

	// Preferences: gear from expanded mode, then back with draft, cursor, undo and mode.
	await page.click("#zoom");
	await body.click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText(" undoable");
	const cursor = await page.evaluate(() => getSelection().anchorOffset);
	await page.click("#editor-settings");
	await page.waitForURL("**/?view=settings&section=editor&from=" + shared.id);
	await page.waitForSelector("[data-sample] .cm-content");
	assert.ok(await page.locator(".writer").isHidden());
	await page.selectOption("#pref-size", "20");
	await page.selectOption("#pref-family", "serif");
	await page.selectOption("#pref-spacing", "spacious");
	await page.uncheck("#pref-numbers");
	await page.uncheck("#pref-bar");
	await page.selectOption("#pref-layout", "tabs");
	await page.locator("[data-sample] .cm-content").click();
	await page.keyboard.insertText("sample only");
	await shot(page, "editor-settings");
	assert.equal(
		await page
			.locator("[data-sample] .cm-content")
			.evaluate((e) => getComputedStyle(e).fontSize),
		"20px",
	);
	const other = await page.context().newPage();
	await other.goto(path);
	await other.waitForSelector(".cm-content");
	assert.equal(
		await other.locator("#mount .cm-content").evaluate((e) => getComputedStyle(e).fontSize),
		"20px",
	);
	await page.selectOption("#pref-size", "18");
	await other.waitForFunction(
		() => getComputedStyle(document.querySelector("#mount .cm-content")).fontSize === "18px",
	);
	await other.close();
	await page.click("#back-to-editor");
	await page.waitForURL(path);
	assert.ok(await page.locator("#desk.maximized").isVisible());
	assert.equal(await page.evaluate(() => getSelection().anchorOffset), cursor);
	assert.equal(await page.locator("#desk").getAttribute("data-split"), "false");
	assert.equal(await page.locator("#mount .cm-lineNumbers").count(), 0);
	assert.ok(await page.locator("#position").isHidden());
	const desk = await page.locator("#desk").boundingBox();
	assert.deepEqual([desk.x, desk.y, desk.width, desk.height], [0, 0, 1440, 850]);
	await shot(page, "back-to-editor");
	await page.keyboard.press(undo);
	await page.waitForFunction(
		() => !document.querySelector("#mount .cm-content").innerText.includes("undoable"),
	);
	await page.goForward();
	await page.waitForSelector("#editor-settings-panel:not([hidden])");
	page.once("dialog", (d) => d.accept());
	await page.getByRole("button", { name: "Reset editor settings" }).click();
	assert.equal(await page.inputValue("#pref-size"), "16");
	assert.ok(await page.isChecked("#pref-numbers"));
	await page.getByRole("button", { name: "Undo" }).click();
	assert.equal(await page.inputValue("#pref-size"), "18");
	assert.equal(await page.inputValue("#pref-layout"), "tabs");
	await page.goto(path);
	await page.waitForSelector(".cm-content");
	await page.evaluate(() =>
		localStorage.removeItem(
			"team-posts:" +
				document.querySelector("[data-reader]").dataset.reader +
				":editor",
		),
	);
	await delay(page, 1);

	// Escape leaves expanded mode only when no dialog is open.
	await page.click("#zoom");
	await page.click("#quick");
	await page.locator("#checkpoint-name").waitFor();
	await page.keyboard.press("Escape");
	assert.ok(await page.locator("#desk.maximized").isVisible());
	await page.keyboard.press("Escape");
	await page.waitForSelector("#desk:not(.maximized)");
	assert.equal(await page.evaluate(() => document.activeElement.id), "zoom");

	// Images and the article preview.
	await page.route("**/?view=write&action=upload**", (route) => route.abort(), {
		times: 1,
	});
	await page.click("#assets");
	await page
		.locator("#answers input")
		.setInputFiles("scripts/studio/zudo-team-posts-slack.png");
	await notice(page, "interrupted");
	await page.click("#assets");
	await page
		.locator("#answers input")
		.setInputFiles("scripts/studio/zudo-team-posts-slack.png");
	await page.locator("#paper img").evaluate((img) => img.decode());
	await synced(page);
	assert.match((await draftRow(shared.id)).body, /asset:/);
	await shot(page, "private-media");
	await body.click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText(
		'\n## Using `tools`\n<Tabs>\n<TabItem label="First">A</TabItem>\n<TabItem label="Second" default>Run `pnpm`</TabItem>\n</Tabs>',
	);
	const heading = page.locator("#mount .zudo-md-heading").first();
	await heading.waitFor();
	assert.equal(await page.locator("#paper h2 code").textContent(), "tools");
	assert.equal(
		await page.getByRole("tabpanel").locator("code").textContent(),
		"pnpm",
	);
	await page.getByRole("tab", { name: "Second" }).press("Home");
	assert.equal(await page.getByRole("tabpanel").innerText(), "A");
	await shot(page, "preview-tabs");
	const lastLine = () =>
		page.locator("#mount .cm-line").last().evaluate((el) => el.textContent);
	await body.click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText("\n\nfold");
	for (const _ of "fold") await page.keyboard.press("Shift+ArrowLeft");
	await page.click("#bold");
	assert.equal(await lastLine(), "**fold**");
	await page.click("#italic");
	assert.equal(await lastLine(), "***fold***");
	assert.equal(await page.locator("#paper strong").last().textContent(), "fold");
	await page.click("#list");
	assert.equal(await lastLine(), "- ***fold***");
	await page.locator("#paper li").last().waitFor();
	assert.equal(
		await page.locator("#notation").getAttribute("href"),
		"https://zudo-team-posts.zudolab.dev/notation.html",
	);
	for (let i = 0; i < 4; i++) await page.click("#undo");
	assert.equal(await lastLine(), "</Tabs>");

	// Phone layout with Write and Preview tabs.
	const touch = await open(admin, path, true);
	await touch.setViewportSize({ width: 390, height: 850 });
	await touch.tap("#preview");
	assert.ok(await touch.locator(".format").isHidden());
	await shot(touch, "narrow-preview");
	await touch.tap("#write");
	assert.ok(await touch.locator(".format").isVisible());
	assert.equal(
		await touch.evaluate(() => document.documentElement.scrollWidth),
		390,
	);
	await shot(touch, "narrow-write");
	await touch.context().close();
	console.log(
		"Passed autosave states, recovery, checkpoints, publication lifecycle, My posts, offline and lost acknowledgements, IME, two tabs, external versions, revocation, preferences and expanded mode.",
	);
	assert.deepEqual(errors, []);
} finally {
	await browser.close();
	await mf.dispose();
}
