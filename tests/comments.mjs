import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import { migrate, post, seed, worker } from "../scripts/local.mjs";
import {
	memberArticles,
	memberLifecycle,
} from "../packages/zudo-team-posts/dist/server.js";
import { modEnter, redo, selectAll, undo } from "./browser-keys.mjs";
import { slowLine } from "./slow-line.mjs";

const fixtures = JSON.parse(
	readFileSync(new URL("./fixtures/comment-cases.json", import.meta.url)),
);
const cases = Object.fromEntries(
	fixtures.cases.map((c) => [c.key, c.markdown]),
);
const mf = await worker();
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const errors = [];
try {
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const env = await mf.getBindings(),
		url = await mf.ready;
	const kit = await seed(mf, "Kit Vale");
	const join = async (email, name) => {
		await post(mf, { action: "invite", email }, kit);
		const verified = await post(mf, {
			action: "verify",
			code: mf.messages.at(-1).code,
		});
		const cookie = verified.headers.get("set-cookie").split(";")[0];
		await post(mf, { action: "profile", name }, cookie);
		return cookie;
	};
	const ren = await join("ren@example.test", "Ren Ito");
	const renId = await db
		.prepare("SELECT id FROM user WHERE email='ren@example.test'")
		.first("id");
	const request = (cookie) =>
		new Request(url, {
			method: "POST",
			headers: { cookie, origin: url.origin },
		});
	const { id } = await memberArticles(env, request(kit)).save(
		{
			title: "A fold through the harbour",
			summary: "Printing a pocket map for the ferry walk.",
			topic: "Design",
			body: "## The pocket test\nThe first proof folded through the orange ferry marker.\n## Next test\nWe’ll move the crease one grid square.",
		},
		{ expected: 0, key: crypto.randomUUID(), publish: true },
	);
	await memberLifecycle(env, request(kit)).comment(id, {
		body: "Good catch. I’ll move the fold east.",
		key: crypto.randomUUID(),
	});
	const article = url.href + "?view=post&id=" + id;
	const comments = () =>
		db
			.prepare(
				"SELECT body FROM tp_comments WHERE author=? ORDER BY recorded,id",
			)
			.bind(renId)
			.all()
			// Comments in the same second have no defined order.
			.then((r) => r.results.map((row) => row.body).sort());
	async function context(cookie, options = {}) {
		const ctx = await browser.newContext({
			reducedMotion: "reduce",
			...options,
		});
		await ctx.addCookies([
			{
				name: cookie.split("=")[0],
				value: cookie.slice(cookie.indexOf("=") + 1),
				url: url.href,
				httpOnly: true,
			},
		]);
		return ctx;
	}
	async function open(ctx, href = article) {
		const page = await ctx.newPage();
		page.setDefaultTimeout(5000);
		page.on("pageerror", (e) => errors.push(e.message));
		page.on("dialog", (d) => {
			errors.push("Unexpected dialog " + d.message());
			void d.dismiss();
		});
		await page.goto(href);
		return page;
	}
	const editor = (page) => page.locator("#newComment .cm-content");
	const text = (page) => page.locator("#newComment textarea").inputValue();

	// Article preferences apply, with line numbers forced off.
	const ctx = await context(ren);
	await ctx.addInitScript(
		([member, prefs]) => {
			if (!sessionStorage.getItem("seeded")) {
				localStorage.setItem(
					"team-posts:" + member + ":editor",
					JSON.stringify(prefs),
				);
				sessionStorage.setItem("seeded", "1");
			}
		},
		[renId, fixtures.preferences[1]],
	);
	const page = await open(ctx);
	await editor(page).waitFor();
	assert.equal(await page.locator("#newComment textarea").isHidden(), true);
	assert.equal(await page.locator("#newComment .cm-gutters").count(), 0);
	const style = () =>
		editor(page).evaluate((el) => ({
			size: getComputedStyle(el).fontSize,
			family: getComputedStyle(el).fontFamily,
			spell: el.getAttribute("spellcheck"),
			label: el.getAttribute("aria-label"),
		}));
	assert.deepEqual(
		{ ...(await style()), family: (await style()).family.split(",")[0] },
		{ size: "20px", family: "Inter", spell: "true", label: "Write a comment" },
	);
	const modeButton = (name) => page.getByRole("button", { name, exact: true });
	const bar = () => page.locator("#newComment .comment-bar").boundingBox();
	assert.equal(await bar(), null);
	await modeButton("Preview").click();
	assert.equal(await bar(), null);
	await modeButton("Write").click();
	assert.equal(
		await page.locator("#newComment .composer").getAttribute("data-spacing"),
		"compact",
	);

	// Another tab changes preferences; the composer follows without line numbers.
	const other = await ctx.newPage();
	await other.goto(article);
	await other.evaluate(
		([member, prefs]) =>
			localStorage.setItem(
				"team-posts:" + member + ":editor",
				JSON.stringify({
					...prefs,
					size: 14,
					numbers: true,
					bar: true,
					vim: false,
				}),
			),
		[renId, fixtures.preferences[0]],
	);
	await other.close();
	await page.waitForFunction(
		() =>
			getComputedStyle(document.querySelector("#newComment .cm-content"))
				.fontSize === "14px",
	);
	assert.equal(await page.locator("#newComment .cm-gutters").count(), 0);
	assert.equal(await page.locator("#newComment .comment-bar").isVisible(), true);

	// Write and Preview keep text, selection, focus and undo history.
	await editor(page).click();
	await page.keyboard.type("Draft line");
	await page.keyboard.press("Enter");
	await page.keyboard.press("Enter");
	await page.keyboard.insertText(cases.roundtrip);
	await page.keyboard.press("Shift+ArrowLeft");
	await page.keyboard.press("Shift+ArrowLeft");
	const before = await page.evaluate(() => {
		const s = getSelection();
		return s.toString();
	});
	assert.equal(before, "r)");
	await page.getByRole("button", { name: "Preview", exact: true }).click();
	const preview = await page.locator("#newComment .comment-preview").innerHTML();
	assert.match(preview, /Friday at the pier/);
	assert.equal(
		await page.evaluate(() => document.activeElement.className),
		"comment-body comment-preview",
	);
	await page.keyboard.press("Control+s");
	await page.getByRole("button", { name: "Write", exact: true }).click();
	assert.equal(
		await page.evaluate(() =>
			document.activeElement.classList.contains("cm-content"),
		),
		true,
	);
	assert.equal(await page.evaluate(() => getSelection().toString()), "r)");
	await page.keyboard.press(undo);
	assert.ok((await text(page)).startsWith("Draft line"));
	assert.ok(!(await text(page)).includes("Harbour map"));
	await page.keyboard.press(redo);
	assert.ok((await text(page)).includes("Harbour map"));
	await page.keyboard.press("Control+s");
	assert.deepEqual(await comments(), []);

	// Unsent text survives a reload, separately from article drafts.
	await page.waitForTimeout(700);
	await page.reload();
	await editor(page).waitFor();
	assert.ok((await text(page)).includes("Harbour map"));
	assert.equal(
		await page.locator("[data-comment-status]").textContent(),
		"Restored your unsent comment.",
	);
	const stored = await page.evaluate(() => Object.keys(localStorage));
	assert.ok(
		stored.includes(url.origin + ":" + renId + ":comment:" + id) ||
			stored.includes(
				"team-posts:" + url.origin + ":" + renId + ":comment:" + id,
			),
	);

	// Unsafe input is refused before any write and the draft is kept.
	await editor(page).click();
	await page.keyboard.press(selectAll);
	await page.keyboard.insertText(cases.unsafe);
	await page.keyboard.press(modEnter);
	await page.locator("[data-comment-status][role=alert]").waitFor();
	assert.ok((await text(page)).includes("<script>"));
	assert.deepEqual(await comments(), []);
	assert.equal(await page.evaluate(() => window.__example), undefined);
	await page.getByRole("button", { name: "Preview", exact: true }).click();
	assert.equal(
		await page.locator("#newComment .comment-preview script").count(),
		0,
	);
	assert.equal(
		await page
			.locator('#newComment .comment-preview a[href^="javascript"]')
			.count(),
		0,
	);
	await page.getByRole("button", { name: "Write", exact: true }).click();

	// The posted comment equals its preview.
	const link = page.locator(".commentlink");
	assert.equal(await link.innerText(), "1 comment");
	await page.keyboard.press(selectAll);
	await page.keyboard.insertText(cases.roundtrip);
	await page.getByRole("button", { name: "Preview", exact: true }).click();
	const shown = await page.locator("#newComment .comment-preview").innerHTML();
	await page.keyboard.press(modEnter);
	await page
		.locator("[data-comment-status]", { hasText: "Comment posted." })
		.waitFor();
	const posted = page.locator("[data-thread] .message").last();
	assert.equal(await posted.locator(".comment-body").innerHTML(), shown);
	assert.equal(await text(page), "");
	assert.equal(await link.innerText(), "2 comments");
	await page.reload();
	assert.equal(
		await page
			.locator("[data-thread] .message")
			.last()
			.locator(".comment-body")
			.innerHTML(),
		shown,
	);
	assert.deepEqual(await comments(), [cases.roundtrip]);

	// A lost acknowledgement is retried with the same key: one comment.
	let dropped = 0;
	const posts = (u) => u.searchParams.get("view") === "post";
	await page.route(posts, async (route) => {
		if (route.request().method() === "POST" && !dropped++) {
			await route.fetch();
			return route.abort("connectionreset");
		}
		return route.continue();
	});
	await editor(page).click();
	await page.keyboard.insertText(cases.retry);
	await page.getByRole("button", { name: "Post comment" }).click();
	await page.locator("[data-comment-status][role=alert]").waitFor();
	assert.equal(await text(page), cases.retry);
	await page.getByRole("button", { name: "Post comment" }).click();
	await page
		.locator("[data-comment-status]", { hasText: "Comment posted." })
		.waitFor();
	assert.deepEqual(await comments(), [cases.roundtrip, cases.retry].sort());
	assert.equal(await page.locator("[data-thread] .message").count(), 3);
	await page.unroute(posts);

	// Vim :w never posts.
	await page.evaluate((member) => {
		const key = "team-posts:" + member + ":editor";
		const prefs = JSON.parse(localStorage.getItem(key));
		localStorage.setItem(key, JSON.stringify({ ...prefs, vim: true }));
	}, renId);
	await page.reload();
	await editor(page).click();
	await page.keyboard.type("iVim note");
	await page.keyboard.press("Escape");
	await page.keyboard.type(":w");
	await page.keyboard.press("Enter");
	await page.waitForTimeout(300);
	assert.ok((await text(page)).includes("Vim note"));
	assert.equal((await comments()).length, 2);
	assert.match(
		await page.locator("[data-comment-mode]").textContent(),
		/NORMAL/,
	);

	// Layout: no horizontal overflow at the review widths, light and dark.
	await page.evaluate((member) => {
		const key = "team-posts:" + member + ":editor";
		const prefs = JSON.parse(localStorage.getItem(key));
		localStorage.setItem(key, JSON.stringify({ ...prefs, vim: false }));
	}, renId);
	await memberLifecycle(env, request(ren)).comment(id, {
		body: cases.long,
		key: crypto.randomUUID(),
	});
	mkdirSync("dist/evidence", { recursive: true });
	for (const colorScheme of ["light", "dark"])
		for (const width of [
			360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281, 1440,
		]) {
			await page.setViewportSize({ width, height: 900 });
			await page.emulateMedia({ colorScheme });
			await page.goto(article + "#postComments");
			await editor(page).waitFor();
			assert.equal(
				await page.evaluate(() => document.documentElement.scrollWidth),
				width,
				"overflow at " + width,
			);
			const box = await page.locator("#newComment .composer").boundingBox();
			assert.ok(
				box.x >= 0 && box.x + box.width <= width,
				"composer at " + width,
			);
			assert.equal(await page.locator(".comment-modes").isVisible(), true);
			if (width === 390 || width === 1280)
				await page.screenshot({
					path: "dist/evidence/comments-" + colorScheme + "-" + width + ".png",
				});
		}

	// Bell, filters, per-item and bulk read state, deep links.
	const owner = await context(kit, { viewport: { width: 1280, height: 900 } });
	const inbox = await open(owner, url.href + "?view=feed");
	const bell = inbox.locator("#notificationsBell");
	assert.equal(
		await bell.getAttribute("aria-label"),
		"Notifications, 3 unread",
	);
	assert.match(
		await inbox
			.locator("article", { hasText: "A fold through the harbour" })
			.innerText(),
		/4/,
	);
	await bell.click();
	const menu = inbox.locator("dialog.inbox-pop");
	await menu.locator(".noti").first().waitFor();
	assert.equal(await menu.locator(".noti.unread").count(), 3);
	await inbox.screenshot({
		path: "dist/evidence/notifications-light-1280.png",
	});
	// An answer from before a change that comes after it.
	const late = async (page, url) => {
		const { promise, resolve } = Promise.withResolvers();
		await page.route(url, async (route) => {
			const response = await route.fetch();
			await promise;
			await route.fulfill({ response });
		});
		const answered = page.waitForResponse(url);
		return async () => {
			resolve();
			await (await answered).finished();
			await page.unroute(url);
			await page.waitForTimeout(100);
		};
	};
	const count = await late(inbox, /[?&]count=1/);
	await inbox.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
	await menu
		.getByRole("button", { name: /Mark as read/ })
		.first()
		.click();
	await inbox.waitForFunction(() =>
		document
			.querySelector("#notificationsBell")
			.getAttribute("aria-label")
			.includes("2 unread"),
	);
	await count();
	assert.equal(await bell.getAttribute("aria-label"), "Notifications, 2 unread");
	const [tab] = await Promise.all([
		owner.waitForEvent("page"),
		menu.getByRole("link", { name: "Unread 2" }).click({ modifiers: ["ControlOrMeta"] }),
	]);
	await tab.waitForURL(/filter=unread/);
	// Without a connection the page stays, and the next press counts.
	let answer = (route) => route.abort();
	await tab.route("**/*", (route) =>
		route.request().method() === "POST" ? answer(route) : route.continue(),
	);
	const mark = tab.getByRole("button", { name: /Mark as read/ }).first();
	await mark.click();
	await tab.waitForFunction(() => document.activeElement.validationMessage);
	const list = await late(tab, /[?&]panel=1/);
	await tab.locator("[data-bell]").click();
	await tab.keyboard.press("Escape");
	answer = (route) => route.fulfill({ json: { unread: 1 } });
	await mark.click();
	await tab.getByRole("button", { name: /^Read/ }).waitFor();
	assert.equal(await tab.locator(".inbox-page .noti.unread").count(), 1);
	await list();
	assert.equal(
		await tab.locator("[data-bell]").getAttribute("aria-label"),
		"Notifications, 1 unread",
	);
	await tab.close();
	assert.equal(await menu.locator(".noti").count(), 3);
	await menu.getByRole("link", { name: "Unread 2" }).click();
	await inbox.waitForFunction(
		() => document.querySelectorAll("dialog.inbox-pop .noti").length === 2,
	);
	await inbox.keyboard.press("Escape");
	assert.equal(await menu.isVisible(), false);
	assert.equal(await inbox.evaluate(() => document.activeElement.id), "notificationsBell");
	// A click into the search field closes it too, and the field keeps the focus.
	await bell.click();
	await menu.locator(".noti").first().waitFor();
	const searching = inbox.locator("header input[name=q]");
	await searching.click();
	await inbox.keyboard.type("fold", { delay: 30 });
	assert.equal(await menu.isVisible(), false);
	assert.equal(await searching.inputValue(), "fold");
	await searching.fill("");
	await bell.click();
	await menu.locator(".noti-link").first().click();
	await inbox.waitForURL(/view=post/);
	assert.match(inbox.url(), /#comment-/);
	await inbox.locator(".message:target").waitFor();
	await bell.click();
	await menu.getByRole("button", { name: "Mark all as read" }).click();
	await inbox.waitForFunction(() => !document.querySelector("#notificationsBell .badge"));
	await menu.getByRole("link", { name: "Unread 0" }).waitFor();
	assert.equal(await menu.locator(".noti.unread").count(), 0);

	// In-place navigation keeps the bell and re-enhances the next composer.
	const { id: second } = await memberArticles(env, request(kit)).save(
		{
			title: "Walking the west path",
			summary: "",
			topic: "Design",
			body: "Low tide.",
		},
		{ expected: 0, key: crypto.randomUUID(), publish: true },
	);
	await inbox.goto(article);
	await inbox.locator("#newComment .cm-content").waitFor();
	await inbox.evaluate(() => {
		window.__samePage = true;
	});
	await memberLifecycle(env, request(ren)).comment(id, {
		body: "Arrived while reading",
		key: crypto.randomUUID(),
	});
	await inbox.getByRole("link", { name: "Back" }).first().click();
	await inbox.waitForURL(/view=feed/);
	await inbox.waitForFunction(
		() =>
			document.querySelector("#notificationsBell")?.getAttribute("aria-label") ===
			"Notifications, 1 unread",
	);
	assert.equal(await inbox.locator("#notificationsBell .badge").innerText(), "1");
	await inbox
		.getByRole("link", { name: "Walking the west path", exact: true })
		.click();
	await inbox.waitForURL(new RegExp("id=" + second));
	await inbox.locator("#newComment .cm-content").waitFor();
	assert.equal(await inbox.locator("#newComment textarea").isHidden(), true);
	assert.equal(await inbox.locator("#newComment .cm-editor").count(), 1);
	assert.equal(
		await inbox.evaluate(() => window.__samePage === true),
		true,
		"in-place navigation",
	);
	const focused = () => inbox.evaluate(() => document.activeElement.id);
	await inbox.locator("#notificationsBell").click();
	await menu.locator(".inbox").waitFor();
	// New content keeps the focus inside, so Escape still closes the menu.
	await menu.getByRole("button", { name: "Mark all as read" }).press("Enter");
	await menu.getByRole("link", { name: "Unread 0" }).waitFor();
	await inbox.keyboard.press("Escape");
	assert.equal(await menu.isVisible(), false);
	assert.equal(await focused(), "notificationsBell");
	await owner.clearCookies();
	await inbox.locator("#notificationsBell").click();
	await menu.getByText("Your session has ended.").waitFor();
	assert.equal(
		await menu.getByRole("link", { name: "Sign in" }).getAttribute("href"),
		"/account?back=" + encodeURIComponent("/?view=post&id=" + second),
	);
	await inbox.keyboard.press("Escape");
	assert.equal(await menu.isVisible(), false);
	assert.equal(await focused(), "notificationsBell");

	// Without JavaScript the thread, form and notifications still work.
	const plain = await context(ren, { javaScriptEnabled: false });
	const fallback = await open(plain);
	await fallback.locator("#newComment textarea").fill("Posted without scripts");
	await fallback.getByRole("button", { name: "Post comment" }).click();
	await fallback.waitForURL(/#comment-/);
	assert.match(
		await fallback.locator("[data-thread]").innerText(),
		/Posted without scripts/,
	);
	await fallback.goto(url.href + "?view=notifications");
	await fallback.locator(".inbox h1").waitFor();

	// A session that ended, and somebody else after it: the comment waits for its author.
	const jar = (cookie) => ({
		name: cookie.split("=")[0],
		value: cookie.slice(cookie.indexOf("=") + 1),
		url: url.href,
		httpOnly: true,
	});
	const shared = await context(ren);
	const old = await open(shared);
	const status = old.locator("[data-comment-status]");
	const send = () => old.getByRole("button", { name: "Post comment" }).click();
	const all = () => db.prepare("SELECT count(*) n FROM tp_comments").first("n");
	const already = await all();
	await editor(old).click();
	await old.keyboard.insertText("Written by Ren");
	await shared.clearCookies();
	await send();
	await status.getByRole("link", { name: "Sign in (new tab)" }).waitFor();
	assert.equal(
		await status.innerText(),
		"You’re signed out. Your comment is kept here. Sign in",
	);
	await shared.addCookies([jar(kit)]);
	await send();
	await status.getByRole("link", { name: "Switch account (new tab)" }).waitFor();
	assert.equal(await all(), already);
	await shared.addCookies([jar(ren)]);
	await send();
	await status.filter({ hasText: "Comment posted." }).waitFor();
	assert.equal(await all(), already + 1);
	assert.ok((await comments()).includes("Written by Ren"));
	// Neither does a page that was sent before its script came: it keeps the refused comment.
	const early = await shared.newPage();
	early.setDefaultTimeout(5000);
	await early.route("**/*asset=comment*", (route) => route.abort());
	await early.goto(article);
	await early.locator("#newComment textarea").fill("Sent early by Ren");
	await early.unroute("**/*asset=comment*");
	await shared.addCookies([jar(kit)]);
	const refused = early.locator("[data-comment-status]");
	const submit = early.getByRole("button", { name: "Post comment" });
	await submit.click();
	await refused.filter({ hasText: "Someone else is signed in now" }).waitFor();
	await editor(early).waitFor();
	assert.equal(await text(early), "Sent early by Ren");
	await submit.click();
	await refused.getByRole("link", { name: "Switch account (new tab)" }).waitFor();
	assert.equal(await all(), already + 1);
	await shared.addCookies([jar(ren)]);
	await submit.click();
	await refused.filter({ hasText: "Comment posted." }).waitFor();
	assert.ok((await comments()).includes("Sent early by Ren"));
	await early.close();
	// Deleting a comment keeps the place, the keyboard focus and an unsent comment.
	const talk = await memberArticles(env, request(kit)).save(
		{ title: "Deleting comments", summary: "", topic: "", body: "Say something." },
		{ expected: 0, key: crypto.randomUUID(), publish: true },
	);
	for (let n = 1; n <= 24; n++)
		await memberLifecycle(env, request(n % 8 ? kit : ren)).comment(talk.id, {
			body: "Comment " + n,
			key: crypto.randomUUID(),
		});
	const talkUrl = url.href + "?view=post&id=" + talk.id;
	const deleting = await open(await context(ren), talkUrl);
	const thread = () =>
		deleting
			.locator("[data-thread] .comment-body")
			.allInnerTexts()
			.then((all) => all.map((words) => words.trim()));
	const bins = deleting.getByRole("button", { name: "Delete your comment" });
	const ask = deleting.getByRole("dialog", { name: "Delete this comment?" });
	const nearest = () =>
		deleting.evaluate(() => {
			const { activeElement: at } = document;
			return at.id || at.closest(".message")?.querySelector(".comment-body").innerText;
		});
	const reloaded = async (action) => {
		await deleting.evaluate(() => (window.__before = true));
		await action();
		await deleting.waitForFunction(() => !window.__before);
		await editor(deleting).waitFor();
	};
	assert.equal(await bins.count(), 3);
	await editor(deleting).click();
	await deleting.keyboard.insertText("Still writing");
	await bins.nth(1).focus();
	const place = await deleting.evaluate(() => scrollY);
	assert.ok(place > 300, "the second one is further down");
	await deleting.keyboard.press("Enter");
	await ask.waitFor();
	assert.match(await ask.innerText(), /Comment 16\s+It goes for everybody/);
	assert.equal(await deleting.locator("dialog :focus").innerText(), "Keep comment");
	await deleting.keyboard.press("Enter");
	await ask.waitFor({ state: "hidden" });
	assert.equal(await nearest(), "Comment 16");
	const erase = async () => {
		await deleting.keyboard.press("Enter");
		await ask.waitFor();
		await deleting.keyboard.press("Tab");
		await reloaded(() => deleting.keyboard.press("Enter"));
	};
	await erase();
	assert.equal((await thread()).includes("Comment 16"), false);
	assert.equal((await thread()).length, 23);
	assert.equal(await deleting.locator("[data-comment-count]").first().innerText(), "23");
	assert.equal(await text(deleting), "Still writing");
	assert.equal(await nearest(), "Comment 24");
	assert.equal(await deleting.evaluate(() => scrollY), place);
	// The last of the list leads to the one before it, and the last of all to the heading.
	await erase();
	assert.equal(await nearest(), "Comment 8");
	await erase();
	assert.equal(await bins.count(), 0);
	assert.equal(await nearest(), "commentsTitle");

	// A comment that was just posted has the button too. With the mouse, nothing gets the focus.
	await deleting.getByRole("button", { name: "Post comment" }).click();
	await deleting
		.locator("[data-comment-status]", { hasText: "Comment posted." })
		.waitFor();
	assert.equal((await thread()).at(-1), "Still writing");
	await bins.click();
	await reloaded(() => ask.getByRole("button", { name: "Delete comment" }).click());
	assert.equal((await thread()).length, 21);
	assert.equal(await text(deleting), "");
	assert.equal(await deleting.evaluate(() => document.activeElement.tagName), "BODY");

	// A browser that can't store the unsent comment asks before the page loads again.
	await memberLifecycle(env, request(ren)).comment(talk.id, {
		body: "Goes now",
		key: crypto.randomUUID(),
	});
	const full = await context(ren);
	await full.addInitScript(() => {
		Storage.prototype.setItem = () => {
			throw new DOMException("Full", "QuotaExceededError");
		};
		// Older browsers don't tell the page that somebody chose to stay.
		Object.defineProperty(window, "navigation", { value: undefined });
	});
	const unkept = await full.newPage();
	const asks = async (leave, words = "Kept nowhere else") => {
		const page = leave.page();
		const asked = page.waitForEvent("dialog").then(async (question) => {
			await question.dismiss();
			return question.type();
		});
		await leave.click();
		assert.equal(await asked, "beforeunload");
		assert.equal(await text(page), words);
	};
	await unkept.goto(talkUrl);
	await editor(unkept).click();
	await unkept.keyboard.insertText("Kept nowhere else");
	// It asks from the first word on, also somebody who leaves at once.
	assert.ok(
		await unkept.evaluate(async () => {
			await new Promise((done) => setTimeout(done, 50));
			return document.querySelector("form[data-unsynced]");
		}),
	);
	await unkept.getByRole("button", { name: "Delete your comment" }).click();
	await asks(unkept.getByRole("button", { name: "Delete comment" }));
	assert.ok(!(await comments()).includes("Goes now"));
	await unkept.keyboard.press("Escape");
	await asks(unkept.locator(".article-tools").getByRole("link", { name: "Back" }));
	await unkept.waitForTimeout(250);
	assert.equal(await unkept.locator(".tp-loading").isVisible(), false);

	// So does one that is posting a comment. Another post opens in the same page meanwhile.
	const posting = await (await context(ren)).newPage();
	const empty = (page) =>
		page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.includes(":comment:")));
	// What somebody types before the script has come stays, and typing goes on in its editor.
	const { promise: comes, resolve: come } = Promise.withResolvers();
	await posting.route("**/*asset=comment*", async (route) => {
		await comes;
		await route.continue();
	});
	await posting.goto(article, { waitUntil: "commit" });
	await posting.locator("#newComment textarea").click();
	await posting.keyboard.type("He");
	come();
	await editor(posting).waitFor();
	const kept = (body) =>
		posting.waitForFunction(
			(body) => Object.values(localStorage).some((value) => value.includes(JSON.stringify(body))),
			body,
		);
	await kept("He");
	// The comment of an earlier visit comes before it.
	await posting.keyboard.press("ControlOrMeta+A");
	await posting.keyboard.type("Earlier");
	await kept("Earlier");
	const visit = async (write) => {
		const { promise, resolve } = Promise.withResolvers();
		await posting.route(
			"**/*asset=comment*",
			async (route) => {
				await promise;
				await route.continue();
			},
			{ times: 1 },
		);
		await posting.goto("about:blank");
		await posting.goto(article, { waitUntil: "commit" });
		await write(posting.locator("#newComment textarea"));
		resolve();
		await editor(posting).waitFor();
	};
	// After a reload Firefox has put it back into the field by itself.
	await visit(async (field) => {
		await field.fill("Earlier");
		await posting.keyboard.type(" today");
	});
	assert.equal(await text(posting), "Earlier today");
	await kept("Earlier today");
	// After a restart, browsers can put an earlier text of it back.
	await visit((field) =>
		field.evaluate((field) => {
			field.value = "Earlier to";
		}),
	);
	assert.equal(await text(posting), "Earlier today");
	// Somebody who begins with the same letters goes on with their own.
	await visit(async (field) => {
		await field.click();
		await posting.keyboard.type("E");
	});
	await posting.keyboard.type("ven later");
	assert.equal(await text(posting), "Earlier today\n\nEven later");
	await posting.keyboard.press("ControlOrMeta+A");
	await posting.keyboard.type("Earlier today");
	await kept("Earlier today");
	// The same words elsewhere in a new one are no reason to drop it.
	await visit(async (field) => {
		await field.click();
		await posting.keyboard.type("Not Earlier today!");
		await posting.keyboard.press("ArrowLeft");
	});
	await posting.keyboard.type("?");
	assert.equal(await text(posting), "Earlier today\n\nNot Earlier today?!");
	await kept("Earlier today\n\nNot Earlier today?!");
	await posting.keyboard.press("ControlOrMeta+A");
	await posting.keyboard.type("Held");
	let held = Promise.withResolvers();
	await posting.route(posts, async (route) => {
		if (route.request().method() === "POST") await held.promise;
		await route.continue();
	});
	await posting.getByRole("button", { name: "Post comment" }).click();
	await asks(posting.getByRole("banner").getByRole("link", { name: "New post" }), "Held");
	const next = async (title = "Deleting comments", address = talkUrl) => {
		await posting.locator(".article-tools").getByRole("link", { name: "Back" }).click();
		await posting.getByRole("main").getByRole("link", { name: title }).first().click();
		await posting.waitForURL(address);
		await editor(posting).waitFor();
	};
	await next();
	// Every copy of the editor leaves one on the document, and stays in memory with it.
	assert.equal(await posting.evaluate(() => Object.getOwnPropertySymbols(document).length), 1);
	const total = await posting.locator("[data-comment-count]").allInnerTexts();
	held.resolve();
	await empty(posting);
	assert.deepEqual(await posting.locator("[data-comment-count]").allInnerTexts(), total);
	assert.ok((await comments()).includes("Held"));
	// The same post can be open again before the answer. It shows the comment then.
	held = Promise.withResolvers();
	await posting.goto(article);
	await editor(posting).click();
	await posting.keyboard.type("Again");
	await posting.getByRole("button", { name: "Post comment" }).click();
	await next("A fold through the harbour", article);
	assert.equal(await text(posting), "Again");
	const again = posting.locator("[data-thread] .message", { hasText: "Again" });
	assert.equal(await again.count(), 0);
	held.resolve();
	await again.waitFor();
	assert.equal(await text(posting), "");
	assert.equal(await posting.locator("[data-comment-status]").innerText(), "Comment posted.");
	await empty(posting);
	// Two posts that open before the script comes for the first time make one editor.
	held = Promise.withResolvers();
	const slow = await (await context(ren)).newPage();
	await slow.route("**/*asset=comment*", async (route) => {
		await held.promise;
		await route.continue();
	});
	await slow.goto(url.href + "?view=feed");
	for (const title of ["Deleting comments", "Walking the west path"]) {
		await slow.locator("main").getByRole("link", { name: title, exact: true }).first().click();
		await slow.locator("main").getByRole("heading", { level: 1, name: title }).waitFor();
		if (title === "Deleting comments") await slow.goBack();
	}
	held.resolve();
	await editor(slow).first().waitFor();
	await slow.waitForLoadState("networkidle");
	assert.equal(await editor(slow).count(), 1);
	await slow.close();
	// What was copied with Vim keys stays with its post.
	await posting.evaluate(
		([member, prefs]) =>
			localStorage.setItem("team-posts:" + member + ":editor", JSON.stringify(prefs)),
		[renId, { ...fixtures.preferences[0], vim: true }],
	);
	await posting.goto(article);
	await editor(posting).click();
	await posting.keyboard.type("iCopied");
	await posting.keyboard.press("Escape");
	await posting.keyboard.type("yypp");
	assert.equal(await text(posting), "Copied\nCopied\nCopied");
	await next();
	await editor(posting).click();
	await posting.keyboard.type("p");
	assert.equal(await text(posting), "");
	await posting.evaluate(() => localStorage.clear());

	// A page that is closed doesn't stop it either, and the text isn't offered again.
	const far = article.replace(url.href, await slowLine(url));
	const arrived = async (body) => {
		for (let i = 0; i < 50 && !(await comments()).includes(body); i++)
			await deleting.waitForTimeout(100);
		assert.ok((await comments()).includes(body));
	};
	const closing = await posting.context().newPage();
	await closing.goto(far);
	await editor(closing).click();
	await closing.keyboard.insertText("Closed");
	closing.on("request", (r) => r.method() === "POST" && closing.close());
	await closing.keyboard.press("Control+Enter").catch(() => {});
	await arrived("Closed");
	await posting.goto(far);
	await editor(posting).waitFor();
	assert.equal(await text(posting), "");
	await empty(posting);
	// On the way back browsers fill the field by themselves, Safari before the script runs.
	await editor(posting).click();
	await posting.keyboard.insertText("Left");
	posting.once("dialog", (question) => question.accept());
	await posting.keyboard.press("Control+Enter");
	await posting.goto(new URL("/account", far).href);
	await arrived("Left");
	await posting.goBack();
	await editor(posting).waitFor();
	assert.equal(await editor(posting).locator(".cm-line").textContent(), "");
	await empty(posting);

	// The same post in two tabs: neither comment takes the place of the other.
	const first = await posting.context().newPage();
	await first.goto(article);
	const two = await posting.context().newPage();
	await two.goto(article);
	const unsynced = (page) => page.locator("form#newComment[data-unsynced]");
	await editor(first).click();
	await first.keyboard.insertText("Still thinking about this one");
	await first.waitForFunction(() => Object.values(localStorage).some((value) => value.includes("Still thinking")));
	await editor(two).click();
	await two.keyboard.insertText("Short one");
	await unsynced(first).waitFor({ state: "attached" });
	assert.equal(await unsynced(two).count(), 0);
	await two.keyboard.press("Control+Enter");
	await two.locator("[data-comment-status]", { hasText: "Comment posted." }).waitFor();
	await unsynced(first).waitFor({ state: "detached" });
	// One tab gives its comment up while the other one couldn't post.
	await editor(two).click();
	await two.keyboard.insertText("Never mind");
	await unsynced(first).waitFor({ state: "attached" });
	await first.context().setOffline(true);
	await editor(first).click();
	await first.keyboard.press("Control+Enter");
	await first.locator("[data-comment-status]", { hasText: "Your comment is kept." }).waitFor();
	await unsynced(two).waitFor({ state: "attached" });
	await two.keyboard.press("Control+A");
	await two.keyboard.press("Delete");
	await unsynced(two).waitFor({ state: "detached" });
	await first.context().setOffline(false);
	await first.reload();
	await editor(first).waitFor();
	assert.equal(await text(first), "Still thinking about this one");
	// The one that is posted in the other tab isn't offered again.
	await two.reload();
	await editor(two).waitFor();
	assert.equal(await text(two), "Still thinking about this one");
	await editor(two).click();
	await two.keyboard.press("Control+Enter");
	await two.locator("[data-comment-status]", { hasText: "Comment posted." }).waitFor();
	await empty(first);
	await first.reload();
	await editor(first).waitFor();
	assert.equal(await text(first), "");
	await first.close();
	await two.close();

	// An administrator without JavaScript.
	const bare = await open(await context(kit, { javaScriptEnabled: false }), talkUrl);
	await memberLifecycle(env, request(ren)).comment(talk.id, {
		body: "Not **here**",
		key: crypto.randomUUID(),
	});
	await bare.reload();
	await bare.getByRole("button", { name: "Delete the comment by Ren Ito" }).click();
	const question = bare.getByRole("dialog", { name: "Delete this comment?" });
	assert.match(await question.innerText(), /Not here\s+Ren Ito wrote it\. It goes for everybody/);
	await question.getByRole("button", { name: "Delete comment" }).click();
	await bare.waitForURL(/#postComments$/);
	assert.equal(await bare.getByText("Not here").count(), 0);
	assert.deepEqual(errors, []);
	console.log("Comment composer, thread and notification history passed");
} finally {
	await browser.close();
	await mf.dispose();
}
