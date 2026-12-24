// Browser acceptance for an editor whose member is signed out, replaced by
// somebody else or loses access while writing, and for messages in its dialogs.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { post } from "../scripts/local.mjs";
import { historyFixture } from "./history-fixture.mjs";

const f = await historyFixture();
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const errors = [];
const editor = f.url.href + "?view=write";
const jar = (cookie) => ({
	name: cookie.split("=")[0],
	value: cookie.slice(cookie.indexOf("=") + 1),
	url: f.url.href,
	httpOnly: true,
});
/** Writing requests as `method action`, so that a test sees what left the page. */
async function open(cookie, href, viewport = { width: 1280, height: 850 }) {
	const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
	await context.addCookies([jar(cookie)]);
	const page = await context.newPage();
	const sent = [];
	page.setDefaultTimeout(8000);
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("request", (r) => {
		const action = new URL(r.url()).searchParams.get("action");
		if (["sync", "session"].includes(action)) sent.push(action);
	});
	await page.goto(href);
	await page.waitForSelector(".cm-content");
	// The shortest delay after a pause.
	await page.evaluate(() => {
		const member = document.querySelector("[data-reader]").dataset.reader;
		localStorage.setItem(
			"team-posts:" + member + ":editor",
			JSON.stringify({ delay: 1 }),
		);
	});
	await page.reload();
	await page.waitForSelector(".cm-content");
	return { page, context, sent };
}
const state = (page, value) =>
	page.waitForSelector(`header [data-sync-status][data-state="${value}"]`);
const notice = (page) => page.locator("#notice");
const endSessions = (member) =>
	f.db
		.prepare("UPDATE session SET expiresAt=0 WHERE userId=?")
		.bind(member)
		.run();
const draft = (id = f.id) =>
	f.db.prepare("SELECT * FROM tp_drafts WHERE post=?").bind(id).first();
async function signIn(email) {
	await post(f.mf, { action: "request", email });
	const { code } = f.mf.messages.findLast((m) => m.email === email);
	const verified = await post(f.mf, { action: "verify", code });
	return verified.headers.get("set-cookie").split(";")[0];
}
const until = async (what, check) => {
	for (let i = 0; !(await check()); i++) {
		assert.ok(i < 80, what);
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
};

try {
	const { page, context, sent } = await open(
		f.cookies.admin,
		editor + "&id=" + f.id,
	);
	const link = notice(page).getByRole("link", { name: "Sign in (new tab)" });

	// The session ends while Kit writes: the text stays, and the page says what to do.
	await page.fill("#summary", "Before the session ended");
	await until("the summary was saved", async () =>
		(await draft()).summary === "Before the session ended",
	);
	const before = await draft();
	await endSessions(f.ids.owner);
	await page.fill("#summary", "Written while signed out");
	await link.waitFor();
	assert.equal(
		await notice(page).innerText(),
		"You’re signed out. Your changes are kept on this device. Sign in",
	);
	await state(page, "error");

	// Nothing but the question who is signed in leaves the page, and the link stays
	// the same one, so that it isn't read out again at every key.
	const shown = await link.elementHandle();
	sent.length = 0;
	await page.locator("#mount .cm-content").click();
	for (const key of "still here") {
		await page.keyboard.type(key);
		await page.waitForTimeout(150);
	}
	await until("the page asked again", () => sent.length > 0);
	assert.deepEqual([...new Set(sent)], ["session"]);
	assert.ok(await shown.evaluate((node) => node.isConnected));
	assert.deepEqual(await draft(), before);

	// The dialogs and the sync panel say it too.
	const sentence = /^You’re signed out\. .+ Sign in$/;
	const alert = page.locator("#answers [role=alert]");
	for (const [button, confirm] of [
		["#publish", "Update"],
		["#save", "Save checkpoint"],
	]) {
		await page.click(button);
		if (button === "#save") await page.fill("#checkpoint-name", "Not yet");
		await page
			.locator("#answers")
			.getByRole("button", { name: confirm })
			.click();
		await alert.getByRole("link").waitFor();
		assert.match(await alert.innerText(), sentence);
		await page.keyboard.press("Escape");
	}
	await page.click("header [data-sync-status]");
	assert.match(await page.locator("#sync-caption").innerText(), sentence);
	await page.click("#sync-now");
	await until("Sync now asked", () => sent.length > 0);
	assert.ok(await link.isVisible());
	await page.keyboard.press("Escape");

	// Kit signs in again in the new tab and comes back.
	const opened = context.waitForEvent("page");
	await link.click();
	const tab = await opened;
	tab.setDefaultTimeout(8000);
	await tab.getByLabel("Email").fill("admin@example.test");
	await tab.getByRole("button", { name: "Email me a code" }).click();
	await tab.waitForSelector('[value="verify"]');
	await tab.locator('[name="code"]').fill(f.mf.messages.at(-1).code);
	await tab.locator('[value="verify"]').click();
	await tab.waitForSelector("[data-reader]");
	await tab.close();
	await page.evaluate(() => dispatchEvent(new Event("focus")));
	await state(page, "synced");
	assert.equal(await notice(page).innerText(), "");
	assert.equal((await draft()).summary, "Written while signed out");
	assert.match((await draft()).body, /still here/);

	// Typing alone, and Sync now alone, go on as well.
	for (const [text, act] of [
		["Back by typing", async () => page.locator("#title").press("End")],
		["Back by Sync now", async () => {
			await page.click("header [data-sync-status]");
			await page.click("#sync-now");
		}],
	]) {
		await endSessions(f.ids.owner);
		await page.fill("#summary", text);
		await link.waitFor();
		await context.addCookies([jar(await signIn("admin@example.test"))]);
		await act();
		if (text === "Back by typing") await page.fill("#title", "Typed again");
		await state(page, "synced");
		assert.equal((await draft()).summary, text);
	}

	// Somebody else signs in: nothing is stored under that name, and the text waits.
	const drafts = () =>
		f.db.prepare("SELECT count(*) AS n FROM tp_drafts").first("n");
	const saves = () =>
		f.db.prepare("SELECT count(*) AS n FROM tp_saves").first("n");
	const kept = await draft(),
		counts = [await drafts(), await saves()];
	await context.addCookies([jar(f.cookies.coeditor)]);
	await page.fill("#summary", "Kit’s own words");
	const other = notice(page).getByRole("link", {
		name: "Switch account (new tab)",
	});
	await other.waitFor();
	assert.equal(
		await notice(page).innerText(),
		"Someone else is signed in now. Your changes are kept on this device. Switch account",
	);
	await page.click("#publish");
	await page
		.locator("#answers")
		.getByRole("button", { name: "Update" })
		.click();
	await alert.getByRole("link").waitFor();
	await page.keyboard.press("Escape");
	const fresh = await open(await signIn("admin@example.test"), editor);
	await fresh.context.addCookies([jar(f.cookies.coeditor)]);
	await fresh.page.fill("#title", "A new post of Kit’s");
	await fresh.page.getByRole("link", { name: "Switch account" }).waitFor();
	assert.deepEqual(await draft(), kept);
	assert.deepEqual([await drafts(), await saves()], counts);
	for (const one of [{ page, context }, fresh]) {
		await one.context.addCookies([jar(await signIn("admin@example.test"))]);
		await one.page.evaluate(() => dispatchEvent(new Event("focus")));
		await state(one.page, "synced");
	}
	assert.equal((await draft()).summary, "Kit’s own words");
	assert.equal(await drafts(), counts[0] + 1);
	const owner = await f.db
		.prepare("SELECT owner FROM tp_posts WHERE id=?")
		.bind(new URL(fresh.page.url()).searchParams.get("id"))
		.first("owner");
	assert.equal(owner, f.ids.owner);
	await fresh.context.close();

	// Access that was taken away stays lost, however often the page asks.
	const mina = await open(f.cookies.coeditor, editor + "&id=" + f.id);
	await mina.page.fill("#summary", "Mina’s words");
	await post(f.mf, { action: "revoked", id: f.ids.coeditor }, await signIn("admin@example.test"));
	await mina.page
		.locator('header [data-sync-status][title*="Access lost"]')
		.waitFor();
	await mina.page.evaluate(() => dispatchEvent(new Event("focus")));
	await mina.page.click("header [data-sync-status]");
	await mina.page.click("#sync-now");
	await mina.page.waitForTimeout(500);
	assert.match(await mina.page.locator("#sync-caption").innerText(), /^Access lost/);
	assert.equal(await mina.page.getByRole("link", { name: "Sign in" }).count(), 0);
	await mina.context.close();

	// A refusal is shown inside the dialog that caused it, and goes when it is answered.
	await context.addCookies([jar(await signIn("admin@example.test"))]);
	await page.locator("#mount .cm-content").click();
	await page.keyboard.press("Control+End");
	await page.keyboard.insertText("\n\n:::note\nThe ferry stop moved.");
	await state(page, "synced");
	await page.click("#publish");
	await page.locator("#answers").getByRole("button", { name: "Update" }).click();
	await alert.filter({ hasText: ":::note is not closed" }).waitFor();
	assert.ok(await alert.isVisible());
	assert.equal(await alert.innerText(), await notice(page).innerText());
	await context.setOffline(true);
	await page.locator("#answers").getByRole("button", { name: "Update" }).click();
	await alert.filter({ hasText: "Connection interrupted" }).waitFor();
	await context.setOffline(false);
	await context.close();

	// The sync panel stays inside the window on phones.
	for (const width of [360, 390, 768, 1280]) {
		const phone = await open(await signIn("admin@example.test"), editor, {
			width,
			height: 800,
		});
		await phone.page.click("header [data-sync-status]");
		const box = await phone.page.locator("#sync-panel").boundingBox();
		assert.ok(box.x >= 8 && box.x + box.width <= width - 8, width + ": " + JSON.stringify(box));
		await phone.context.close();
	}
	assert.deepEqual(errors, []);
	console.log(
		"Passed a session that ends while writing, another member, revoked access, messages in dialogs and the sync panel on phones.",
	);
} finally {
	await browser.close();
	await f.mf.dispose();
}
