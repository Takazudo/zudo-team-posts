import { placeholderContrast } from "./placeholder.mjs";
import { docEnd, docStart, selectAll, undo } from "./browser-keys.mjs";
import { slowLine } from "./slow-line.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { migrate, seed, post, worker } from "../scripts/local.mjs";
import {
	memberArticles,
	memberLifecycle,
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
	await db.prepare("INSERT INTO tp_ai_identity VALUES(1,1,1)").run();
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
		p.waitForSelector('#backup[data-state="synced"]', {
			timeout: 8000,
		});
	const syncState = (p) =>
		p.locator("#backup").getAttribute("data-state");
	async function record(p) {
		await p.evaluate(() => {
			window.syncStates = [];
			const node = document.querySelector("#backup");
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
	const message = (p, part) =>
		p.locator("#messages .toast").filter({ hasText: part }).waitFor();
	const off = (locator) => locator.getAttribute("aria-disabled").then((v) => v === "true");
	const menu = async (p, item) => {
		await p.click("#more");
		await p.click(`[data-command=${item}]`);
	};
	const env = await mf.getBindings();
	const api = memberArticles(
		env,
		new Request(url, {
			method: "POST",
			headers: { origin: url.origin, cookie: admin },
		}),
	);
	const draftRow = (post, member = null) =>
		db
			.prepare(
				"SELECT revision,base,title,summary,topic,body FROM tp_drafts WHERE post=?1 AND member=coalesce(?2,member)",
			)
			.bind(post, member)
			.first();
	const idOf = (p) => new URL(p.url()).searchParams.get("id");

	// Your account: the General Vim toggle and the Editor tab share one store.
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
			// With Alt the browser goes back or forward.
			await divider.press("Alt+ArrowRight");
			assert.equal(await divider.getAttribute("aria-valuenow"), "50");
			// The text beside it doesn't get selected.
			await divider.dblclick({ position: { x: 5, y: 60 } });
			assert.equal(await page.evaluate(() => getSelection().toString()), "");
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
		.locator('#backup[data-state="local"]')
		.waitFor();
	assert.match(page.url(), /[?&]draft=new-[0-9a-f-]{36}$/);
	await shot(page, "saved-locally");
	await page.reload();
	await page.waitForSelector(".cm-content");
	assert.equal(await page.inputValue("#title"), "Writing together · 共同編集");
	assert.equal(await body.innerText(), "A\nbody\nZ");
	await page.locator("#notice").filter({ hasText: "Recovered" }).waitFor();
	await record(page);
	await page.click("#backup");
	await page.selectOption("#sync-delay", "1");
	await page.getByRole("button", { name: "Back up now" }).click();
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
	await page.locator('#backup[data-state="saving"]').waitFor({ state: "attached" });
	await synced(page);
	assert.deepEqual(await page.evaluate(() => window.syncStates), [
		"saving",
		"local",
		"syncing",
		"synced",
	].filter((_, i, all) => i < all.length));

	// One press saves: by button, keyboard shortcut and Vim :w. A comment is optional.
	assert.ok(await off(page.locator("#publish")), "save first");
	const saveSize = await page.locator("#save").boundingBox();
	await page.click("#save");
	await message(page, "Saved as version 1");
	assert.deepEqual(await page.locator("#save").boundingBox(), saveSize);
	assert.ok(await off(page.locator("#save")));
	assert.ok(!(await off(page.locator("#publish"))));
	assert.equal(await page.locator("#choices[open]").count(), 0, "no dialog");
	await shot(page, "saved");
	await page.getByRole("button", { name: "Add comment" }).click();
	await page.fill("#comment-form input", "First outline");
	await shot(page, "comment");
	await page.keyboard.press("Enter");
	await message(page, "Comment added");
	assert.equal(
		await db.prepare("SELECT count(*) n FROM tp_saves WHERE post=?").bind(id).first("n"),
		0,
		"the autosaves are gone once they are saved",
	);
	await body.click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText("?");
	await page.keyboard.press("Control+s");
	await message(page, "Saved as version 2");
	await page.keyboard.insertText("+");
	await menu(page, "comment");
	await page.fill("#comment-form input", "Shortcut");
	await page.keyboard.press("Enter");
	await message(page, "Saved as version 3");
	await page.click("#editor-settings");
	await page.check("#pref-vim");
	await page.click("#back-to-editor");
	await body.click();
	await page.keyboard.press("Escape");
	await page.keyboard.type("A!");
	await page.keyboard.press("Escape");
	await page.keyboard.type(":w");
	await page.keyboard.press("Enter");
	await message(page, "Saved as version 4");
	await page.click("#editor-settings");
	await page.uncheck("#pref-vim");
	await page.click("#back-to-editor");
	const names = await db
		.prepare(
			"SELECT c.name FROM tp_versions v LEFT JOIN tp_checkpoints c ON v.seq=c.revision WHERE v.post=? ORDER BY v.version",
		)
		.bind(id)
		.all();
	assert.deepEqual(
		names.results.map((r) => r.name ?? ""),
		["First outline", "", "Shortcut", ""],
	);

	// A slow save turns inside its button, and typing goes on.
	const places = () =>
		page
			.locator(".writer .actions, .writer .actions :is(button,a):visible, #meta, #desk, #title")
			.evaluateAll((all) =>
				all.map((e) => {
					const { x, y, width, height } = e.getBoundingClientRect();
					return [e.id, x, y, width, height].join();
				}),
			);
	let release;
	const hold = (action = "checkpoint") => {
		const held = new Promise((resolve) => (release = resolve));
		return page.route(
			`**/?view=write&action=${action}**`,
			async (route) => {
				await held;
				await route.continue();
			},
			{ times: 1 },
		);
	};
	const row = async () =>
		new Set(
			await page
				.locator(".writer #more, .writer #save, .writer #publish")
				.evaluateAll((all) => all.map((e) => {
					const { y, height } = e.getBoundingClientRect();
					return Math.round(y + height / 2);
				})),
		).size;
	/** Leaving asks first, and the page stays. */
	const asks = async () => {
		const asked = page.waitForEvent("dialog").then(async (question) => {
			await question.dismiss();
			return question.type();
		});
		await page.getByRole("link", { name: "Back to my posts" }).click();
		assert.equal(await asked, "confirm");
	};
	await hold();
	await body.click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText(" slow");
	const placed = [];
	for (const width of [390, 1440]) {
		await page.setViewportSize({ width, height: 850 });
		placed.push(await places());
		await shot(page, "row-" + width);
		assert.equal(
			await row(),
			1,
			"one row at " + width + ": " + (await places()).join(" "),
		);
	}
	await page.keyboard.press("Control+s");
	await page.locator('#save[aria-busy="true"]').waitFor();
	for (const [i, width] of [390, 1440].entries()) {
		await page.setViewportSize({ width, height: 850 });
		assert.deepEqual(await places(), placed[i], "nothing moves while saving at " + width);
		await shot(page, "saving-" + width);
	}
	await asks();
	await body.click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText(" typed");
	release();
	await message(page, "Saved as version 5");
	assert.ok(!(await off(page.locator("#save"))), "what was typed meanwhile is still unsaved");
	await synced(page);
	assert.match((await draftRow(id)).body, / slow typed$/);
	assert.match(
		await db.prepare("SELECT body FROM tp_versions WHERE post=? AND version=5").bind(id).first("body"),
		/ slow$/,
	);

	// A lost answer: the same request finds the version that it made.
	await page.route("**/?view=write&action=checkpoint**", async (route) => {
		assert.equal((await route.fetch()).status(), 200);
		await route.abort();
	}, { times: 1 });
	await page.keyboard.press("Control+s");
	await message(page, "Saved as version 6");
	assert.equal(
		await db.prepare("SELECT max(version) n FROM tp_versions WHERE post=?").bind(id).first("n"),
		6,
	);

	// Discard, and the way back.
	const kept = await body.innerText();
	await page.keyboard.insertText(" mistake");
	await synced(page);
	await menu(page, "discard");
	await message(page, "Autosaved changes discarded");
	assert.equal(await body.innerText(), kept);
	assert.ok(await off(page.locator("#save")));
	await page.getByRole("button", { name: "Undo", exact: true }).last().click();
	assert.equal(await body.innerText(), kept + " mistake");
	await synced(page);
	await page.reload();
	await message(page, "Your unsaved changes are back");
	assert.equal(await body.innerText(), kept + " mistake");
	await page.getByRole("button", { name: "Discard", exact: true }).click();
	await message(page, "Autosaved changes discarded");
	await synced(page);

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
	await hold("publish");
	await page.click("#publish");
	await asks();
	release();
	await message(page, "Post published");
	assert.equal(await page.locator("#publish").textContent(), "Update");
	assert.ok(await off(page.locator("#publish")));
	assert.ok(await page.locator("#pending-edits").isHidden());
	assert.equal((await api.read(id)).title, "Writing together · 共同編集");
	assert.equal(await outbox(id), 1);
	await page.fill("#summary", "A new summary");
	assert.ok(await page.locator("#pending-edits").isVisible());
	assert.equal(await page.locator("#pending-edits").textContent(), "Unsaved changes");
	assert.ok(await off(page.locator("#publish")), "save first");
	await page.fill("#summary", "");
	assert.ok(await page.locator("#pending-edits").isHidden(), "equal again");
	await page.fill("#topic", "Design");
	await synced(page);
	await shot(page, "unsaved-changes");
	assert.equal(
		await page.locator("#pending-edits").getAttribute("href"),
		"/?view=history&id=" + id + "&mode=changes",
	);
	await page.locator("#publish").click({ force: true });
	assert.equal((await api.read(id)).topic, "", "nothing unsaved is published");
	await page.click("#save");
	await message(page, "Your team still sees version 6 until you update.");
	assert.equal(await page.locator("#pending-edits").textContent(), "Not updated yet");
	assert.equal(
		await page.locator("#pending-edits").getAttribute("href"),
		"/?view=history&id=" + id + "&compare=published",
	);
	await shot(page, "not-updated");
	await page.click("#publish");
	await message(page, "Post updated");
	assert.equal((await api.read(id)).topic, "Design");
	await page.click("#state");
	await page.getByRole("menu", { name: "Post status" }).waitFor();
	await shot(page, "status-menu");
	await page.getByRole("menuitemradio", { name: /Draft/ }).click();
	await page.getByText("This removes the post from the team feed").waitFor();
	await page.route(
		"**/?view=write&action=withdraw**",
		(route) => route.fulfill({ status: 409, json: { code: "stale", message: "stale" } }),
		{ times: 1 },
	);
	await page.getByRole("button", { name: "Move to draft" }).click();
	await page
		.locator("dialog[open] [role=alert]")
		.filter({ hasText: "Somebody else changed this post meanwhile." })
		.waitFor();
	await page.getByRole("button", { name: "Move to draft" }).click();
	await notice(page, "Moved to draft");
	assert.equal(await page.locator("#state").getAttribute("data-status"), "draft");
	await assert.rejects(api.read(id), (e) => e.code === "unavailable");
	const reading = await fetch(url.href + "?view=post&id=" + id, {
		headers: { cookie: admin },
	});
	assert.equal(reading.status, 404);
	// A Publish that only seemed to fail isn't taken for the next one, after "Move to draft".
	await page.evaluate(() => {
		const { setTimeout } = window;
		window.patience = () => Object.assign(window, { setTimeout });
		window.setTimeout = (run, wait) => setTimeout(run, wait / 100);
	});
	const unheard = async (route) => {
		if (route.request().url().includes("action=publish")) await route.fetch();
		await route.fulfill({ status: 500 });
	};
	await page.route("**/?view=write&action=**", unheard);
	await page.click("#publish");
	await message(page, "Not confirmed yet");
	await page.unroute("**/?view=write&action=**", unheard);
	await page.evaluate(() => patience());
	await page.click("#share");
	await page.locator("dialog[open] h2", { hasText: "Co-editors" }).waitFor();
	await page.keyboard.press("Escape");
	await page.click("#state");
	await page.getByRole("menuitemradio", { name: /Draft/ }).click();
	await page.getByRole("button", { name: "Move to draft" }).click();
	await notice(page, "Moved to draft");
	await page.click("#publish");
	await message(page, "Post published");
	assert.ok(await api.read(id));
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
		.locator('#backup[data-state="offline"]')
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
		.locator('#backup[data-state="error"]')
		.waitFor({ timeout: 8000 });
	await synced(page);
	assert.equal((await draftRow(id)).revision, before + 1, "one write for a replay");

	// IME composition holds the server write until composition ends.
	await body.click();
	await body.dispatchEvent("compositionstart");
	await page.keyboard.insertText("変換");
	await page.waitForTimeout(2500);
	assert.doesNotMatch((await draftRow(id)).body, /変換/);
	// So does a Save.
	const inVersion = () =>
		db.prepare("SELECT body FROM tp_versions WHERE post=? ORDER BY version DESC").bind(id).first("body");
	await page.keyboard.press("Control+s");
	await page.locator('#save[aria-busy="true"]').waitFor();
	assert.equal(await page.locator("#choices[open]").count(), 0);
	assert.doesNotMatch(await inVersion(), /変換/);
	await body.dispatchEvent("compositionend");
	await message(page, "Saved as version");
	assert.match(await inVersion(), /変換/);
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
	await page.getByText("Use this text").click();
	await synced(page);
	assert.equal((await draftRow(id)).title, "Page title");
	// The same question brings the editor back when the settings are in front.
	await tab.reload();
	await tab.waitForSelector(".cm-content");
	await tab.fill("#title", "Tab again");
	await synced(tab);
	/** The answer to a backup arrives when the settings are in front. */
	async function behindSettings(change) {
		const front = Promise.withResolvers();
		await page.route(
			"**/?view=write&action=sync**",
			async (route) => {
				await front.promise;
				await route.continue();
			},
			{ times: 1 },
		);
		await change();
		await page.click("#editor-settings");
		await page.waitForSelector("#editor-settings-panel:not([hidden])");
		front.resolve();
	}
	await behindSettings(() => page.fill("#title", "Page again"));
	await page.getByLabel("Resolve title").waitFor();
	await page.waitForURL("**/?view=write&id=" + id);
	assert.ok(await page.evaluate(() => document.querySelector("#choices").contains(document.activeElement)));
	// It comes again until it is answered: neither text replaces the other unasked.
	const cancel = () => page.getByRole("button", { name: "Cancel" }).click();
	await page.reload();
	await page.getByLabel("Resolve title").waitFor();
	await cancel();
	await page.reload();
	await page.getByLabel("Resolve title").waitFor();
	await cancel();
	await page.context().setOffline(true);
	await page.click("#save");
	await message(page, "Couldn’t save");
	await message(page, "Your changes are kept on this device.");
	await page.context().setOffline(false);
	await page.click("#save");
	await page.getByLabel("Resolve title").waitFor();
	assert.equal((await draftRow(id)).title, "Tab again");
	// Forward leads back to the settings, and they can be used.
	await page.goForward();
	await page.waitForSelector("#editor-settings-panel:not([hidden])");
	await page.click("#back-to-editor");
	await page.click("#backup");
	await page.getByRole("button", { name: "Back up now" }).click();
	await page.getByLabel("Resolve title").selectOption("mine");
	await page.getByText("Use this text").click();
	await synced(page);
	assert.equal((await draftRow(id)).title, "Page again");
	// Giving up the changes asks it first.
	await tab.reload();
	await tab.waitForSelector(".cm-content");
	await tab.fill("#title", "Tab at last");
	await synced(tab);
	await page.fill("#title", "Page at last");
	await page.getByLabel("Resolve title").waitFor();
	await cancel();
	await menu(page, "discard");
	await page.getByLabel("Resolve title").selectOption("remote");
	await page.getByText("Use this text").click();
	await synced(page);
	assert.equal(await page.inputValue("#title"), "Tab at last");
	await menu(page, "discard");
	await message(page, "Autosaved changes discarded");
	await synced(page);
	assert.doesNotMatch((await draftRow(id)).title, /at last/);
	// Text that gets shorter behind the settings leaves the cursor in it.
	await body.click();
	await page.keyboard.press(docEnd);
	await tab.reload();
	await tab.waitForSelector(".cm-content");
	await tab.locator("#mount .cm-content").click();
	await tab.keyboard.press(docEnd);
	for (let i = 0; i < 4; i++) await tab.keyboard.press("Backspace");
	await synced(tab);
	const shorter = (await draftRow(id)).body;
	await behindSettings(() => page.fill("#summary", "Written on the page"));
	await page.waitForSelector('#backup[data-state="synced"]', { state: "attached" });
	await page.click("#back-to-editor");
	await page.keyboard.type("!");
	assert.equal(await body.innerText(), shorter + "!");
	await tab.close();

	// Phone keyboards add a blank after a word they suggest. It is no part of a topic or title.
	const topicField = page.locator("#topic");
	await topicField.fill("Design ");
	await synced(page);
	assert.equal((await draftRow(id)).topic, "Design");
	await topicField.press("End");
	await page.keyboard.type("Review ");
	await synced(page);
	assert.equal((await draftRow(id)).topic, "Design Review");
	assert.equal(await topicField.inputValue(), "Design Review ");
	await page.fill("#title", " \u3000");
	await synced(page);
	assert.equal((await draftRow(id)).title, "");
	await page.fill("#title", "Page title");
	await synced(page);

	// A version recorded elsewhere while the draft has edits is combined with it by a save.
	await post(mf, { action: "invite", email: "peer@example.test" }, admin);
	const peer = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	await post(mf, { action: "profile", name: "Editor Two" }, peer);
	// A new post can be shared as soon as something is written, before its first backup.
	const fresh = await open(peer, endpoint);
	await fresh.click("#share");
	await notice(fresh, "Write something first.");
	await fresh.fill("#title", "Written together");
	await fresh.click("#share");
	await fresh.locator("dialog[open] h2", { hasText: "Co-editors" }).waitFor();
	await fresh.context().close();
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
		{ body: "A\nbody\nZ", title: "Shared document", topic: "Notes ", agentName: "Notebook" },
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
	await message(page, "Combined with version 2. ");
	await message(page, "Saved as version 3");
	assert.equal(await page.inputValue("#title"), "Agent title");
	assert.equal(await body.innerText(), "X\nA\nbody!\nZ");
	await page.click("#undo");
	await page.waitForFunction(() =>
		document.querySelector("#mount .cm-content").innerText.includes("body\nZ"),
	);
	await page.click("#redo");

	// Both changed the same line: the member chooses, and then it is saved.
	await page.fill("#title", "Mine");
	await synced(page);
	await agent.save(
		{ body: "X\nA\nbody!\nZ", title: "Theirs", topic: "Review" },
		{ id: shared.id, key: "agent-2", expected: 3, publish: false },
	);
	await page.click("#save");
	await page.getByLabel("Resolve title").selectOption("mine");
	await page.getByText("Use this text").click();
	await message(page, "Saved as version 5");
	assert.equal(await page.inputValue("#title"), "Mine");
	assert.equal(await page.inputValue("#topic"), "Review");

	// An older page on which nothing was typed yet takes the newer version in, too. The blank at the
	// end of its topic was saved with version 1: it is no edit to ask about.
	const peerBody = peerPage.locator("#mount .cm-content");
	assert.equal(await peerBody.innerText(), "A\nbody\nZ");
	await peerBody.click();
	await peerPage.keyboard.press(docEnd);
	await peerPage.keyboard.insertText("?");
	await peerPage.click("#save");
	await message(peerPage, "Combined with version 5. ");
	await message(peerPage, "Saved as version 6");
	assert.equal(await peerBody.innerText(), "X\nA\nbody!\nZ?");
	assert.equal(await peerPage.inputValue("#title"), "Mine");
	assert.equal(await peerPage.inputValue("#topic"), "Review");

	// A new post that was never saved can go away completely.
	const lone = await open(admin, endpoint);
	await delay(lone, 1);
	// What somebody types before the script has come stays, and typing goes on in the same field.
	const early = async (title, topic) => {
		const { promise: comes, resolve: come } = Promise.withResolvers();
		await lone.route(
			"**/*action=client*",
			async (route) => {
				await comes;
				await route.continue();
			},
			{ times: 1 },
		);
		await lone.goto(endpoint, { waitUntil: "commit" });
		await lone.fill("#title", title);
		await lone.click("#topic");
		await lone.keyboard.type(topic);
		come();
	};
	const backedUp = async () => {
		await synced(lone);
		const { title, topic } = await draftRow(idOf(lone));
		return [title, topic];
	};
	await early("Typed early", "Des");
	await lone.waitForSelector(".cm-content");
	await lone.keyboard.type("ign");
	assert.deepEqual(await backedUp(), ["Typed early", "Design"]);
	// Also when the page asks first about a post that is only on this device.
	await lone.goto(endpoint);
	await lone.context().setOffline(true);
	await lone.fill("#title", "Unfinished");
	await lone.waitForURL(/draft=new-/);
	await lone.goto("about:blank");
	await lone.context().setOffline(false);
	await early("Lone draft", "Review");
	await lone
		.getByRole("dialog", { name: "Recover unfinished post?" })
		.getByRole("button", { name: "Discard" })
		.click();
	await lone.waitForURL(/[?&]id=/);
	assert.deepEqual(await backedUp(), ["Lone draft", "Review"]);
	const loneId = idOf(lone);
	assert.ok(await lone.locator("[data-command=delete]").isHidden());
	// Not even what was typed just before stays in the browser.
	const copies = (id) =>
		lone.evaluate((part) => Object.keys(localStorage).filter((name) => name.includes(part)), id);
	await lone.fill("#title", "Lone draft, changed");
	await menu(lone, "discard");
	await lone.getByRole("button", { name: "Delete draft" }).click();
	await lone.waitForURL("**/?view=drafts");
	assert.equal(await draftRow(loneId), null);
	assert.deepEqual(await copies(loneId), []);

	// A saved one goes for its author, but not for a co-editor.
	assert.equal(await peerPage.locator("[data-command=delete]").count(), 0);
	await lone.goto(url.href + "?view=write");
	await lone.waitForSelector(".cm-content");
	await lone.fill("#title", "Saved once");
	await lone.click("#save");
	await message(lone, "Saved as version 1");
	const savedId = idOf(lone);
	await lone.fill("#title", "Typed since then");
	await menu(lone, "delete");
	const question = lone.getByRole("dialog");
	await question.getByRole("heading", { name: "Delete this draft?" }).waitFor();
	const keep = question.getByRole("button", { name: "Cancel" });
	await keep.and(lone.locator(":focus")).waitFor();
	// If that fails, the dialog says so and stays, and the text is still backed up.
	await lone.route("**/*action=delete*", (route) => route.abort(), { times: 1 });
	await question.getByRole("button", { name: "Delete the draft" }).click();
	await question.getByText("Connection interrupted.").waitFor();
	await synced(lone);
	assert.equal((await draftRow(savedId)).title, "Typed since then");
	await keep.click();
	await lone.fill("#title", "Typed at the end");
	await menu(lone, "delete");
	await question.getByRole("button", { name: "Delete the draft" }).click();
	await lone.waitForURL("**/?view=drafts");
	assert.equal(await db.prepare("SELECT 1 FROM tp_posts WHERE id=?").bind(savedId).first(), null);
	assert.deepEqual(await copies(savedId), []);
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
		.locator('#backup[data-state="error"]')
		.waitFor({ timeout: 8000 });
	assert.match(
		await peerPage.locator("#backup").getAttribute("title"),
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
	// With the version of the co-editor in the text, no question comes in between.
	await page.reload();
	await page.waitForSelector(".cm-content");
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
	// "Undo" doesn't take back what was changed after the reset, here next to the text.
	page.once("dialog", (d) => d.accept());
	await page.getByRole("button", { name: "Reset editor settings" }).click();
	const offered = page.locator("[data-pref-undo]");
	assert.ok(await offered.isVisible());
	await page.click("#back-to-editor");
	await page.click("#focus-sync");
	await page.selectOption("#sync-delay", "30");
	await page.goForward();
	await page.waitForSelector("#editor-settings-panel:not([hidden])");
	assert.equal(await page.inputValue("#pref-delay"), "30");
	assert.ok(await offered.isHidden());
	// "Back" leads to the text also after a reload of the settings.
	await page.reload();
	await page.waitForSelector("#editor-settings-page");
	await page.goBack();
	await page.waitForSelector("#mount .cm-content");
	await page.goForward();
	await page.waitForSelector("#editor-settings-panel:not([hidden])");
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
	await body.click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText(" expanded");
	await page.click("#quick");
	await message(page, "Saved as version");
	await shot(page, "saved-maximized");
	// The autosave panel works there, too.
	await page.click("#focus-sync");
	await page.locator("#sync-delay:focus").waitFor();
	await page.selectOption("#sync-delay", "30");
	await page.keyboard.press("Escape");
	await page.locator("#sync-panel").waitFor({ state: "hidden" });
	await page.keyboard.press(docEnd);
	await body.click();
	await page.keyboard.insertText(" by hand");
	await page.click("#focus-sync");
	await shot(page, "autosave-maximized");
	await page.click("#sync-now");
	await synced(page);
	await page.selectOption("#sync-delay", "1");
	await page.keyboard.press("Escape");
	// A reload brings the expanded editor back with the text that only this device has.
	const cut = (route) => route.abort();
	await page.route("**/*action=sync*", cut);
	await body.click();
	await page.keyboard.insertText(" reloaded");
	await page.reload();
	await page.waitForSelector("#desk.maximized");
	await page.unroute("**/*action=sync*", cut);
	await synced(page);
	await page.click("#assets");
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
	assert.match((await draftRow(shared.id, owner)).body, /asset:/);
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
	await page.locator("#paper strong", { hasText: /^fold$/ }).waitFor();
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
	// Phones don't ask before a page is closed. What was sent is finished without it.
	const edited = idOf(touch);
	await touch.context().close();
	await page.goto(url.href);
	const far = path.replace(url.href, await slowLine(url));
	const closed = async (action, summary, done) => {
		const phone = await open(admin, far, true);
		await phone.fill("#summary", summary);
		phone.on("request", (r) => r.url().includes("action=" + action) && phone.close());
		await phone.tap("#save").catch(() => {});
		for (let i = 0; i < 50 && !(await done()); i++) await page.waitForTimeout(100);
		assert.ok(await done(), summary);
		await phone.context().close();
	};
	const newest = () =>
		db.prepare("SELECT max(version) n FROM tp_versions WHERE post=?").bind(edited).first("n");
	const next = (await newest()) + 1;
	await closed("checkpoint", "Closed while it was saved", async () => (await newest()) === next);
	const backup = () => draftRow(edited, owner).then((row) => row.summary);
	await closed("sync", "Closed before that", async () => (await backup()) === "Closed before that");

	// Another device was faster. Whatever it did already counts as done here.
	const elsewhere = memberLifecycle(
		env,
		new Request(url, { method: "POST", headers: { origin: url.origin, cookie: admin } }),
	);
	const late = await open(admin, endpoint);
	const saves = async (version, words) => {
		await late.locator("#mount .cm-content").click();
		await late.keyboard.insertText(words);
		await late.click("#save");
		await message(late, "Saved as version " + version);
	};
	const status = () => late.locator("#state").getAttribute("data-status");
	await late.fill("#title", "Two devices");
	await saves(1, "One");
	const both = idOf(late);
	await elsewhere.publish(both, { head: 1, key: crypto.randomUUID() });
	await late.click("#publish");
	await message(late, "Post published");
	assert.equal(await status(), "published");
	// "Update" must not bring a post back that somebody moved to draft.
	const refused = async () => {
		await elsewhere.withdraw(both, { published: (await elsewhere.draft(both)).published });
		await late.click("#publish");
		const why = late.locator("#messages .toast", { hasText: "This post was moved to draft meanwhile." });
		await why.waitFor();
		assert.equal(await why.getByRole("button", { name: "Try again" }).count(), 0);
		assert.equal(await status(), "draft");
		await assert.rejects(api.read(both), { code: "unavailable" });
		await late.click("#publish");
		await message(late, "Post published");
	};
	await saves(2, " two");
	await refused();
	// Also when this page learns of it only while it backs up what was typed and taken back.
	await saves(3, " three");
	await late.keyboard.insertText("x");
	await late.click("#backup");
	await late.getByRole("button", { name: "Back up now" }).click();
	await synced(late);
	await late.keyboard.press("Escape");
	await late.locator("#mount .cm-content").click();
	await late.keyboard.press(docEnd);
	await late.keyboard.press("Backspace");
	const { revision, fields: unchanged } = await elsewhere.draft(both);
	for (const [i, topic] of ["Meanwhile", ""].entries())
		await elsewhere.sync(both, {
			revision: revision + i,
			fields: { ...unchanged, topic },
			key: crypto.randomUUID(),
		});
	await refused();
	await elsewhere.withdraw(both, { published: 3 });
	await late.click("#state");
	await late.getByRole("menuitemradio", { name: /Draft/ }).click();
	await late.getByRole("button", { name: "Move to draft" }).click();
	await notice(late, "Moved to draft");
	assert.equal(await status(), "draft");
	// A comment that can't be sent isn't lost.
	await saves(4, " more");
	await late.route("**/?view=write&action=comment**", (route) => route.abort(), { times: 1 });
	await late.getByRole("button", { name: "Add comment" }).click();
	await late.fill("#comment-form input", "Sent again");
	await late.keyboard.press("Enter");
	await message(late, "Couldn’t add the comment");
	await late.getByRole("button", { name: "Try again" }).click();
	await message(late, "Comment added");
	assert.equal((await elsewhere.timeline(both)).find((entry) => entry.version === 4).comment, "Sent again");
	// The Save button of the bar takes it as well, and saves what was typed since.
	const commented = async (version, words, comment) => {
		await saves(version, words);
		await late.keyboard.insertText(" since");
		await late.getByRole("button", { name: "Add comment" }).click();
		await late.fill("#comment-form input", comment);
	};
	let arrive;
	await late.route(
		"**/?view=write&action=comment**",
		(route) => new Promise((resolve) => (arrive = () => resolve(route.continue()))),
		{ times: 1 },
	);
	await commented(5, " again", "From the bar");
	await late.click("#save");
	await message(late, "Saved as version 6");
	arrive();
	// Only one message fits, and it says what didn't work.
	await late.route("**/?view=write&action=comment**", (route) => route.abort(), { times: 1 });
	await commented(7, " then", "Sent again");
	await late.click("#save");
	await message(late, "Couldn’t add the comment");
	assert.doesNotMatch(await late.locator("#messages").textContent(), /isn’t saved/);
	await late.getByRole("button", { name: "Try again" }).click();
	await message(late, "Comment added");
	const lost = /[?]view=write&action=(comment|sync)/;
	await commented(9, " lost", "Lost at first");
	await late.route(lost, (route) => route.abort());
	await late.click("#save");
	await message(late, "Your text isn’t saved yet, either.");
	await late.unroute(lost);
	await late.getByRole("button", { name: "Try again" }).click();
	await message(late, "Saved as version 10");
	// Also when the Save waits for the end of a word, and the message after it.
	await commented(11, " word", "After the word");
	await late.route("**/?view=write&action=comment**", (route) => route.abort(), { times: 1 });
	await late.locator("#mount .cm-content").dispatchEvent("compositionstart");
	const missed = late.waitForEvent("requestfailed");
	await late.click("#save");
	await missed;
	await late.locator("#mount .cm-content").dispatchEvent("compositionend");
	await message(late, "Couldn’t add the comment");
	assert.equal((await elsewhere.draft(both)).head, 12);
	await late.getByRole("button", { name: "Try again" }).click();
	await message(late, "Comment added");
	// The keyboard saves as well, and an empty comment isn't sent.
	await commented(13, " key", "From the keyboard");
	await late.keyboard.press("Control+s");
	await message(late, "Saved as version 14");
	await late.locator("#mount .cm-content").click();
	await late.keyboard.insertText(" empty");
	await late.getByRole("button", { name: "Add comment" }).click();
	await late.keyboard.press("Control+s");
	await message(late, "Saved as version 15");
	assert.equal(await late.locator("#comment-form").isVisible(), false);
	assert.deepEqual(
		(await elsewhere.timeline(both)).flatMap(({ version, comment }) => (comment ? [[version, comment]] : [])),
		[
			[13, "From the keyboard"],
			[11, "After the word"],
			[9, "Lost at first"],
			[7, "Sent again"],
			[5, "From the bar"],
			[4, "Sent again"],
		],
	);
	// A draft that was never saved.
	await late.goto(endpoint);
	await delay(late, 1);
	await late.fill("#title", "Deleted elsewhere");
	// Its first backup comes while the settings are open. The address follows.
	await late.click("#editor-settings");
	await late.waitForURL(/view=settings&section=editor&from=/);
	await late.click("#back-to-editor");
	await late.waitForURL(/view=write&id=/);
	await synced(late);
	await elsewhere.discard(idOf(late));
	await menu(late, "discard");
	await late.getByRole("button", { name: "Delete draft" }).click();
	await late.waitForURL(/view=drafts/);
	await late.context().close();

	// On a slow line, an answer comes after a backup or a Save that began later, or after another
	// version. Nobody else changed the same part, so there is no question.
	const slow = await open(admin, endpoint);
	// While one route stays, Playwright keeps holding what the others hold.
	await slow.route("**/stays", (route) => route.continue());
	const held = async (action, late = false) => {
		let ask, release;
		const asked = new Promise((resolve) => (ask = resolve));
		const released = new Promise((resolve) => (release = resolve));
		await slow.route(
			"**/?view=write&action=" + action + "**",
			async (route) => {
				const response = late ? await route.fetch() : null;
				ask();
				await released;
				await (response ? route.fulfill({ response }) : route.continue());
			},
			{ times: 1 },
		);
		return { asked, release };
	};
	const typed = async (words) => {
		await slow.locator("#mount .cm-content").click();
		await slow.keyboard.press(docEnd);
		await slow.keyboard.insertText(words);
	};
	const accepted = () =>
		slow.waitForResponse((r) => r.url().includes("action=sync") && r.status() === 200);
	const reads = (words) =>
		slow.waitForFunction((words) => {
			const lines = [...document.querySelectorAll("#mount .cm-line")];
			return lines.map((line) => line.textContent).join("\n") === words;
		}, words);
	let distant;
	const app = async (version, body) => {
		const { id } = await agent.save(
			{ title: "Slow line", body, ...(distant ? {} : { agentName: "Notebook" }) },
			{ id: distant, key: "slow-" + version, expected: version - 1, publish: false },
		);
		distant = id;
	};
	await app(1, "One\n\nEnd");
	await slow.goto(endpoint + "&id=" + distant);
	await delay(slow, 1);
	await typed(" and");
	await synced(slow);
	await app(2, "Two\n\nEnd");
	const older = await held("version", true);
	await slow.reload();
	await older.asked;
	const first = accepted();
	await typed(" more");
	await first;
	await typed(" words");
	const unsent = await held("sync");
	older.release();
	await reads("Two\n\nEnd and more words");
	await unsent.asked;
	await app(3, "Three\n\nEnd");
	unsent.release();
	await reads("Three\n\nEnd and more words");
	await synced(slow);
	await app(4, "Four\n\nEnd");
	const again = await held("version", true);
	await slow.reload();
	await again.asked;
	await typed(" saved");
	await slow.click("#save");
	await message(slow, "Saved as version 5");
	again.release();
	await typed(" and");
	await synced(slow);
	await app(6, "Six\n\nEnd and more words saved");
	const draft = await held("draft", true);
	await slow.click("#save");
	await draft.asked;
	const third = accepted();
	await typed(" on");
	await third;
	await typed("!");
	draft.release();
	await message(slow, "Saved as version 7");
	await reads("Six\n\nEnd and more words saved and on!");
	// The backup has arrived, but its answer comes after the draft.
	await typed(" Then");
	await synced(slow);
	await app(8, "Eight\n\nEnd and more words saved and on!");
	const later = await held("draft");
	const answer = await held("sync", true);
	await slow.click("#save");
	await later.asked;
	await typed(" more");
	await answer.asked;
	await typed(".");
	later.release();
	await reads("Eight\n\nEnd and more words saved and on! Then more.");
	answer.release();
	await message(slow, "Saved as version 9");
	// "Undo" brings back a text that lacks the newest version, also after a reload.
	await typed(" Last");
	await synced(slow);
	await app(10, "Ten\n\nEnd and more words saved and on! Then more.");
	await held("version");
	await slow.goto(endpoint + "&id=" + distant + "&restore=1");
	await message(slow, "Version 1 is in the editor");
	await synced(slow);
	await slow.locator("#messages").getByRole("button", { name: "Undo" }).click();
	await reads("Eight\n\nEnd and more words saved and on! Then more. Last");
	await slow.reload();
	await reads("Ten\n\nEnd and more words saved and on! Then more. Last");
	// The same while the backup of the older version is on its way.
	const versions = ["Ten", "Eleven", "Twelve"];
	for (const [i, reload] of [false, true].entries()) {
		await synced(slow);
		await app(11 + i, versions[i + 1] + "\n\nEnd and more words saved and on! Then more.");
		await held("version");
		const backup = await held("sync", true);
		await slow.goto(endpoint + "&id=" + distant + "&restore=1");
		await message(slow, "Version 1 is in the editor");
		await backup.asked;
		await slow.locator("#messages").getByRole("button", { name: "Undo" }).click();
		await reads(versions[i] + "\n\nEnd and more words saved and on! Then more. Last");
		if (reload) await slow.reload();
		else backup.release();
		await reads(versions[i + 1] + "\n\nEnd and more words saved and on! Then more. Last");
	}
	// Another device saves the same draft. "Undo" doesn't ask about that version.
	await synced(slow);
	const twin = await slow.context().newPage();
	await twin.goto(endpoint + "&id=" + distant);
	await twin.click("#save");
	await message(twin, "Saved as version 13");
	await twin.close();
	await slow.click("#share");
	await slow.locator("dialog[open] h2", { hasText: "Co-editors" }).waitFor();
	await slow.keyboard.press("Escape");
	await typed(" words");
	await menu(slow, "discard");
	await message(slow, "Autosaved changes discarded");
	await slow.locator("#messages").getByRole("button", { name: "Undo" }).click();
	await reads("Twelve\n\nEnd and more words saved and on! Then more. Last words");
	await synced(slow);
	assert.equal(await slow.locator("dialog[open]").count(), 0);
	// A backup that waited for the end of a question doesn't ask it again.
	await app(14, "Twelve\n\nAnother end");
	const conflict = await held("version", true);
	await slow.reload();
	await conflict.asked;
	const overtaken = await held("sync");
	await typed("!");
	await overtaken.asked;
	await db.prepare("UPDATE tp_drafts SET revision=revision+1 WHERE post=?").bind(distant).run();
	conflict.release();
	await slow.getByLabel("Resolve body").waitFor();
	const refusal = slow.waitForResponse((r) => r.status() === 409);
	overtaken.release();
	await refusal;
	await slow.waitForTimeout(100);
	await slow.keyboard.press("Escape");
	await slow.waitForTimeout(300);
	assert.equal(await slow.locator("dialog[open]").count(), 0);

	// The first backup makes the post, and its answer can be late or get lost. A deleted draft stays away.
	for (const lost of [false, true]) {
		await slow.goto(endpoint);
		await slow.fill("#title", "Never mind");
		let ask, answer;
		const asked = new Promise((resolve) => (ask = resolve));
		const answered = new Promise((resolve) => (answer = resolve));
		await slow.route(
			"**/*action=sync*",
			async (route) => {
				const response = await route.fetch();
				ask();
				await answered;
				await (lost ? route.abort() : route.fulfill({ response }));
			},
			{ times: 1 },
		);
		await slow.click("#backup");
		await slow.click("#sync-now");
		await asked;
		await slow.keyboard.press("Escape");
		await menu(slow, "discard");
		await slow.getByRole("button", { name: "Delete draft" }).click();
		answer();
		await slow.waitForURL("**/?view=drafts");
		const rest = db.prepare("SELECT 1 FROM tp_drafts WHERE title='Never mind'");
		assert.equal(await rest.first(), null);
	}

	// The next word can be open already when the backup before a Save ends, or when a newer version
	// has to be combined first. The Save goes on after it.
	const word = (event) =>
		slow.locator("#mount .cm-content").dispatchEvent("composition" + event);
	const savedAfterWord = async (action, words, version) => {
		const request = await held(action);
		await typed(words[0]);
		if (action === "sync") await request.asked;
		await typed(words[1]);
		await slow.click("#save");
		await request.asked;
		await word("start");
		request.release();
		await slow.waitForTimeout(500);
		assert.equal(await slow.locator("#messages .toast", { hasText: "Couldn’t" }).count(), 0);
		await word("end");
		await message(slow, "Saved as version " + version);
	};
	await slow.goto(endpoint);
	await slow.fill("#title", "Open word");
	await savedAfterWord("sync", ["One", " two"], 1);
	// A draft without changes of its own has the newer version at once, so its next backup is refused.
	// Otherwise the Save is.
	let own = "One two";
	for (const [version, change] of [
		[2, ""],
		[4, " and"],
	]) {
		if (change) {
			await typed(change);
			await synced(slow);
		}
		await api.save(
			{ title: "Open word", body: "New " + version + "\n\n" + own },
			{ id: idOf(slow), key: "open-word-" + version, expected: version - 1, publish: false },
		);
		await savedAfterWord("draft", ["", " on"], version + 1);
		await message(slow, "Combined with version " + version + ".");
		own += change + " on";
		await reads("New " + version + "\n\n" + own);
	}
	// It doesn't wait for an image that was added after it was pressed, and isn't dropped with it.
	const pressed = await held("sync");
	await typed(" then");
	await pressed.asked;
	await typed(" more");
	await slow.click("#save");
	let lose;
	const noAnswer = new Promise((resolve) => (lose = resolve));
	await slow.route(
		"**/?view=write&action=upload**",
		async (route) => {
			await noAnswer;
			await route.abort();
		},
		{ times: 1 },
	);
	await slow.click("#assets");
	await slow
		.locator("#answers input")
		.setInputFiles("scripts/studio/zudo-team-posts-slack.png");
	await slow.keyboard.press("Control+s");
	await word("start");
	pressed.release();
	await slow.waitForTimeout(500);
	await word("end");
	lose();
	await message(slow, "Saved as version 6");
	await synced(slow);

	// What another tab left on this device is added to what this tab left there.
	const tabs = slow.context();
	const nothing = (route) => route.abort();
	const left = (count) =>
		slow.waitForFunction(
			([id, count]) => Object.keys(localStorage).filter((key) => key.includes(id)).length === count,
			[idOf(slow), count],
		);
	await slow.goto(endpoint);
	await slow.fill("#title", "Two tabs");
	await typed("Shared");
	await slow.click("#save");
	await message(slow, "Saved as version 1");
	const beside = await tabs.newPage();
	await beside.goto(slow.url());
	await beside.waitForSelector(".cm-content");
	await tabs.route("**/*action=sync*", nothing);
	await beside.fill("#title", "Two tabs, one text");
	// A page behind another one gets one frame a second.
	await slow.bringToFront();
	await typed(" here");
	await left(2);
	await slow.reload();
	await slow.getByRole("button", { name: "Recover draft" }).click();
	await notice(slow, "Recovered.");
	await reads("Shared here");
	assert.equal(await slow.inputValue("#title"), "Two tabs, one text");
	await tabs.unroute("**/*action=sync*", nothing);
	await synced(slow);
	await left(0);
	// Without an answer the copy stays, and the text of this tab is backed up.
	await beside.reload();
	await beside.waitForSelector(".cm-content");
	await tabs.route("**/*action=sync*", nothing);
	await beside.locator("#mount .cm-content").click();
	await beside.keyboard.press(docEnd);
	await beside.keyboard.insertText(" and there");
	await slow.bringToFront();
	await typed(" and now");
	await left(2);
	await beside.goto("about:blank");
	await slow.reload();
	await slow.getByRole("button", { name: "Recover draft" }).click();
	await slow.getByLabel("Resolve body").waitFor();
	await tabs.unroute("**/*action=sync*", nothing);
	await slow.keyboard.press("Escape");
	await synced(slow);
	await reads("Shared here and now");
	await slow.reload();
	await slow.getByRole("button", { name: "Recover draft" }).click();
	await slow.getByLabel("Resolve body").selectOption("remote");
	await slow.getByRole("button", { name: "Use this text" }).click();
	await reads("Shared here and there");
	await synced(slow);
	await left(0);
	// The other tab had put an older text back when a newer version was there already.
	await api.save(
		{ title: "Two tabs", body: "All shared" },
		{ id: idOf(slow), key: "all-shared", expected: 1, publish: false },
	);
	await slow.reload();
	await reads("All shared here and there");
	await synced(slow);
	const named = (body) => ({ title: "Two tabs, one text", summary: "", topic: "", body });
	const leaveText = async (base, drafted, acked, current) => {
		const { revision } = await draftRow(idOf(slow));
		await slow.evaluate(
			(copy) => {
				const member = document.querySelector("[data-reader]").dataset.reader;
				const names = ["team-posts:recovery", encodeURIComponent(location.origin), member];
				const key = [...names, copy.post, "article", copy.tab].join(":");
				localStorage.setItem(key, JSON.stringify(copy));
			},
			{
				tab: "another",
				post: idOf(slow),
				revision,
				base,
				drafted,
				acked: named(acked),
				current: named(current),
				at: Date.now(),
			},
		);
	};
	const recoverText = async (...copy) => {
		await leaveText(...copy);
		await slow.reload();
		await slow.getByRole("button", { name: "Recover draft" }).click();
	};
	await recoverText(1, 2, "All shared here and there", "Shared here and there, too");
	await reads("All shared here and there, too");
	await synced(slow);
	await left(0);
	// "Keep mine" takes nothing of it, so the newer version is no question again.
	await slow.locator("#mount .cm-content").click();
	await slow.keyboard.press(selectAll);
	await slow.keyboard.insertText("Everything shared here and there");
	await synced(slow);
	await recoverText(1, 2, "All shared here and there, too", "Shared here and there, too");
	await slow.getByLabel("Resolve body").selectOption("mine");
	await slow.getByRole("button", { name: "Use this text" }).click();
	await notice(slow, "Recovered.");
	await left(0);
	await slow.waitForTimeout(300);
	assert.equal(await slow.locator("dialog[open]").count(), 0);
	await reads("Everything shared here and there");
	await synced(slow);
	// The other tab had version 3 already, and its topic was removed there.
	await api.save(
		{ title: "Two tabs", topic: "News", body: "All shared" },
		{ id: idOf(slow), key: "with-a-topic", expected: 2, publish: false },
	);
	await recoverText(3, 2, "Everything shared here and there", "Everything shared here and there!");
	await reads("Everything shared here and there!");
	await synced(slow);
	assert.equal(await slow.inputValue("#topic"), "");
	assert.equal((await draftRow(idOf(slow))).base, 3);
	// "Restore" in History waits until the questions about it are answered.
	await leaveText(3, 3, "Everything shared here and there!", "Everything shared here and there?");
	await slow.fill("#title", "Two tabs, two titles");
	await synced(slow);
	await slow.goto(slow.url() + "&restore=1");
	await slow.getByRole("button", { name: "Recover draft" }).click();
	await message(slow, "Version 1 is in the editor");
	await reads("Shared");
	await slow.locator("#messages").getByRole("button", { name: "Undo" }).click();
	await reads("Everything shared here and there?");
	assert.equal(await slow.inputValue("#title"), "Two tabs, two titles");
	// So does a question that was cancelled first.
	await synced(slow);
	await api.save(
		{ title: "Two tabs, two titles", body: "Nothing shared" },
		{ id: idOf(slow), key: "another-end", expected: 3, publish: false },
	);
	const oldest = await held("version&id=" + idOf(slow) + "&version=1");
	await slow.goto(slow.url() + "&restore=1");
	await slow.getByLabel("Resolve body").waitFor();
	oldest.release();
	await slow.getByRole("button", { name: "Cancel" }).click();
	await message(slow, "Version 1 isn’t in the editor yet");
	await slow.route("**/*action=draft*", (route) => route.abort(), { times: 1 });
	await slow.getByRole("button", { name: "Choose" }).click();
	await notice(slow, "Connection interrupted.");
	await slow.getByRole("button", { name: "Choose" }).click();
	await slow.getByLabel("Resolve body").selectOption("mine");
	await slow.getByRole("button", { name: "Use this text" }).click();
	await message(slow, "Version 1 is in the editor");
	await reads("Shared");
	await slow.context().close();
	console.log(
		"Passed autosave states, recovery, saving, publication lifecycle, My posts, offline and lost acknowledgements, IME, two tabs, external versions, revocation, preferences and expanded mode.",
	);
	assert.deepEqual(errors, []);
} finally {
	await browser.close();
	await mf.dispose();
}
