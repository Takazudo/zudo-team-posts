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
	page.waitForSelector(`#backup[data-state="${value}"]`);
const notice = (page) => page.locator("#notice");
const endSessions = (member) =>
	f.db
		.prepare("UPDATE session SET expiresAt=0 WHERE userId=?")
		.bind(member)
		.run();
const draft = (id = f.id) =>
	f.db.prepare("SELECT * FROM tp_drafts WHERE post=? AND member=?").bind(id, f.ids.owner).first();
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

	// Save and the autosave panel say it too.
	const sentence = /^You’re signed out\. .+ Sign in$/;
	const message = page.locator("#messages .toast");
	await page.click("#save");
	await message.filter({ hasText: "Couldn’t save" }).waitFor();
	assert.match(await message.innerText(), /You’re signed out\.[\s\S]+Sign in/);
	await page.click("#backup");
	assert.match(await page.locator("#sync-caption").innerText(), sentence);
	await page.click("#sync-now");
	await until("Back up now asked", () => sent.length > 0);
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

	// Typing alone, and Back up now alone, go on as well.
	for (const [text, act] of [
		["Back by typing", async () => page.locator("#title").press("End")],
		["Back by Back up now", async () => {
			await page.click("#backup");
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
	// The button is off now, but it keeps the focus, so the keyboard still closes the panel.
	assert.equal(await page.locator("#sync-now").getAttribute("aria-disabled"), "true");
	assert.equal(await page.evaluate(() => document.activeElement.id), "sync-now");
	await page.keyboard.press("Escape");
	assert.ok(await page.locator("#sync-panel").isHidden());
	// Safari never gives the focus to a button that is clicked, as it is here with the text.
	await page.click("#backup");
	await page.click("#sync-panel .muted");
	await page.keyboard.press("Escape");
	assert.ok(await page.locator("#sync-panel").isHidden());

	// A comment that the member couldn't add any more is added when they are back.
	await page.click("#save");
	const addComment = message.getByRole("button", { name: "Add comment" });
	await addComment.waitFor();
	await endSessions(f.ids.owner);
	await addComment.click();
	await page.fill("#comment-form input", "Kept while signed out");
	await page.keyboard.press("Enter");
	await message.filter({ hasText: "Couldn’t add the comment" }).waitFor();
	await context.addCookies([jar(await signIn("admin@example.test"))]);
	await page.evaluate(() => dispatchEvent(new Event("focus")));
	await message.filter({ hasText: "Comment added" }).waitFor();
	assert.ok(
		await f.db
			.prepare(
				"SELECT 1 FROM tp_checkpoints c JOIN tp_versions v ON v.seq=c.revision WHERE v.post=? AND c.name=?",
			)
			.bind(f.id, "Kept while signed out")
			.first(),
	);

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
	await page.click("#save");
	await message.getByRole("button", { name: "Switch account" }).waitFor();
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

	// Somebody who typed nothing leaves without a question when a post isn't shared any more.
	const mina = await open(f.cookies.coeditor, editor + "&id=" + f.id);
	const shared = (yes) =>
		f.db
			.prepare(
				yes
					? "INSERT INTO tp_editors VALUES(?,?)"
					: "DELETE FROM tp_editors WHERE post=? AND member=?",
			)
			.bind(f.id, f.ids.coeditor)
			.run();
	const lost = mina.page.locator('#backup[title*="Access lost"]');
	await shared(false);
	await mina.page.click("#share");
	await lost.waitFor();
	await mina.page.reload();

	// The same page goes on once the post is shared again.
	await shared(true);
	await mina.page.goto(editor + "&id=" + f.id);
	await mina.page.waitForSelector(".cm-content");
	await shared(false);
	await mina.page.fill("#summary", "Between two shares");
	await lost.waitFor();
	await shared(true);
	await mina.page.click("#backup");
	await mina.page.click("#sync-now");
	await state(mina.page, "synced");
	await mina.page.click("#backup");

	// Access that was taken away stays lost, however often the page asks.
	const own = await open(f.cookies.coeditor, editor);
	await own.page.fill("#title", "Mina’s own draft");
	await state(own.page, "synced");
	await mina.page.fill("#summary", "Mina’s words");
	await post(f.mf, { action: "revoked", id: f.ids.coeditor }, await signIn("admin@example.test"));
	await lost.waitFor();
	await mina.page.evaluate(() => dispatchEvent(new Event("focus")));
	await mina.page.click("#backup");
	await mina.page.click("#sync-now");
	await mina.page.waitForTimeout(500);
	assert.match(
		await mina.page.locator("#sync-caption").innerText(),
		/^Access lost\. Copy your changes before you leave/,
	);
	// The copy on the device can't be opened any more.
	const asked = mina.page.waitForEvent("dialog");
	const leaving = mina.page.reload().catch(() => {});
	const question = await asked;
	assert.equal(question.type(), "beforeunload");
	await question.dismiss();
	await leaving;
	assert.equal(await mina.page.inputValue("#summary"), "Mina’s words");
	assert.equal(await mina.page.getByRole("link", { name: "Sign in" }).count(), 0);
	await mina.context.close();
	// No draft can be deleted either, and the page doesn't act as if it were gone.
	await own.page.click("#more");
	await own.page.click('[data-command="discard"]');
	await own.page.getByRole("button", { name: "Delete draft" }).click();
	await notice(own.page).filter({ hasText: "Access lost." }).waitFor();
	assert.equal(await own.page.inputValue("#title"), "Mina’s own draft");
	await own.context.close();

	// A refusal about a person or an image says so, and nothing of the text is at risk.
	const lone = await open(await signIn("admin@example.test"), editor);
	await lone.page.fill("#title", "Deleted elsewhere");
	await lone.page.locator("#mount .cm-content").click();
	await lone.page.keyboard.insertText("All of this was backed up.");
	await state(lone.page, "synced");
	const left = f.db.prepare("UPDATE tp_members SET role=? WHERE id='left'");
	await f.db.batch([
		f.db.prepare(
			"INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES('left','Nao Ito','nao@example.test',1,0,0)",
		),
		f.db.prepare("INSERT INTO tp_members(id,role,changed_by) VALUES('left','member','left')"),
	]);
	await lone.page.click("#share");
	const invite = lone.page.getByRole("button", { name: "Invite Nao Ito" });
	await invite.waitFor();
	await left.bind("revoked").run();
	await invite.click();
	await notice(lone.page)
		.filter({ hasText: "This person isn’t in the team any more." })
		.waitFor();
	const answer = lone.page.locator("#messages .toast");
	await lone.page.locator("#mount .cm-content").click();
	await lone.page.keyboard.press("Control+End");
	await lone.page.keyboard.insertText("\n\n![Theirs](asset:theirs)");
	await state(lone.page, "synced");
	await lone.page.click("#save");
	await answer
		.filter({ hasText: /An image in this text belongs to somebody else.+ still backed up\./s })
		.waitFor();
	await state(lone.page, "synced");

	// A firewall in front of the site refuses a text. That says nothing about the post either.
	const syncing = "**/*action=sync*";
	await lone.page.route(syncing, (route) =>
		route.fulfill({ status: 403, contentType: "text/html", body: "<h1>Blocked</h1>" }),
	);
	await lone.page.fill("#summary", "Words that a firewall doesn’t like");
	await lone.page.locator('#backup[title*="The server refused this change."]').waitFor();
	await lone.page.unroute(syncing);
	await lone.page.fill("#summary", "Other words");
	await state(lone.page, "synced");

	// A post that is deleted elsewhere takes its backup along, so the page has the only copy.
	const { origin, searchParams } = new URL(lone.page.url());
	await lone.context.request.post(origin + "/?view=drafts", {
		form: { action: "delete-post", id: searchParams.get("id") },
		headers: { origin },
	});
	await lone.page.click("#save");
	await answer
		.filter({ hasText: "Access lost. Copy your changes before you leave this page." })
		.waitFor();
	// No connection doesn't make the copy on the device any better.
	await lone.context.setOffline(true);
	await lone.page.click("#save");
	await answer.filter({ hasText: "Access lost." }).waitFor();
	await state(lone.page, "error");
	await lone.context.setOffline(false);
	// The member's own images are there as before, which says nothing about the post.
	await Promise.all([
		lone.page.waitForResponse((r) => r.url().includes("action=assets") && r.ok()),
		lone.page.click("#assets"),
	]);
	await lone.page.keyboard.press("Escape");
	await lone.page.waitForTimeout(200);
	await state(lone.page, "error");
	// iPhones have no question before leaving, so the page asks itself.
	await lone.page.evaluate(() =>
		addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), true),
	);
	const kinds = [];
	lone.page.on("dialog", (dialog) => {
		kinds.push(dialog.type());
		return kinds.length === 1 ? dialog.dismiss() : dialog.accept();
	});
	await Promise.all([lone.page.waitForEvent("dialog"), lone.page.click("#fresh")]);
	assert.deepEqual(kinds, ["confirm"]);
	await Promise.all([lone.page.waitForEvent("load"), lone.page.click("#fresh")]);
	assert.deepEqual(kinds, ["confirm", "confirm"]);
	await lone.context.close();

	// A Save that is refused says why, and can be tried again.
	await context.addCookies([jar(await signIn("admin@example.test"))]);
	await page.locator("#mount .cm-content").click();
	await page.keyboard.press("Control+End");
	await page.keyboard.insertText("\n\n:::note\nThe ferry stop moved.");
	await state(page, "synced");
	await page.click("#save");
	await message.filter({ hasText: ":::note is not closed" }).waitFor();
	await context.setOffline(true);
	await page.keyboard.insertText(" Twice.");
	await page.click("#save");
	await message.filter({ hasText: "kept on this device" }).waitFor();
	// Without a copy here, for example when the storage is full, it doesn't say so.
	await page.evaluate(() => {
		Storage.prototype.setItem = () => {
			throw new DOMException("Full", "QuotaExceededError");
		};
	});
	await page.keyboard.insertText(" Or more.");
	await state(page, "error");
	await page.click("#save");
	await message
		.filter({ hasText: "Your changes are only on this page, so keep it open." })
		.waitFor();
	await context.setOffline(false);

	// A text that the server doesn't take says why too, and goes on once it is changed.
	const body = page.locator("#mount .cm-content");
	const write = async (text) => {
		await body.click();
		await page.keyboard.press("ControlOrMeta+a");
		await body.evaluate((node, words) => {
			const clipboardData = new DataTransfer();
			clipboardData.setData("text/plain", words);
			node.dispatchEvent(
				new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
			);
		}, text);
	};
	await write("Too long. ".repeat(10001));
	await page.click("#save");
	await message
		.filter({ hasText: "Body must be at most 100000 characters. Your changes are only on this page, so keep it open." })
		.waitFor();
	// Also one whose bytes are too many for a backup.
	await write("長い文章。".repeat(52_000));
	await page.click("#save");
	await message.filter({ hasText: /Couldn’t save.*Body must be at most 100000 characters\./s }).waitFor();
	await write("Short enough.");
	await page.click("#save");
	await message.filter({ hasText: "Saved as version" }).waitFor();

	// Save during a Save or an Update waits for it, and then takes what was typed meanwhile.
	const versions = async () =>
		(
			await f.db
				.prepare(
					"SELECT v.body, c.name FROM tp_versions v LEFT JOIN tp_checkpoints c ON c.revision=v.seq WHERE v.post=? ORDER BY v.version",
				)
				.bind(f.id)
				.all()
		).results.map((v) => (v.name ? v.name + ": " : "") + v.body);
	const { length: earlier } = await versions();
	const saved = (count) =>
		message.filter({ hasText: "Saved as version " + (earlier + count) }).waitFor();
	const saveButton = page.locator("#save");
	const saveKey = () => page.keyboard.press("ControlOrMeta+s");
	const add = async (more) => {
		await body.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.keyboard.insertText(more);
	};
	const during = async (action, start, meanwhile, answer = (route) => route.continue()) => {
		const held = Promise.withResolvers();
		await page.route(
			`**/?view=write&action=${action}**`,
			async (route) => {
				await held.promise;
				await answer(route);
			},
			{ times: 1 },
		);
		const sent = page.waitForRequest((r) => r.url().includes("action=" + action));
		await start();
		await sent;
		await meanwhile();
		held.resolve();
	};
	const refuse = (route) =>
		route.fulfill({ status: 400, json: { code: "invalid", message: "Not now." } });
	const update = () => page.click("#publish");
	await add(" One.");
	await during("checkpoint", saveKey, async () => {
		await add(" Two.");
		await saveKey();
		assert.equal(await saveButton.getAttribute("aria-busy"), "true");
	});
	await saved(2);
	await during("publish", update, async () => {
		await add(" Three.");
		await saveKey();
	});
	await saved(3);
	await during(
		"publish",
		update,
		async () => {
			await add(" Four.");
			await saveKey();
		},
		refuse,
	);
	await message.filter({ hasText: /Couldn’t update\. Not now\. .+ until you update/ }).waitFor();
	await saved(4);
	assert.deepEqual((await versions()).slice(earlier), [
		"Short enough. One.",
		"Short enough. One. Two.",
		"Short enough. One. Two. Three.",
		"Short enough. One. Two. Three. Four.",
	]);

	// A double click on Save is one Save, also when somebody types on.
	await add(" Five.");
	await during(
		"checkpoint",
		() => saveButton.dblclick(),
		() => add(" Six."),
	);
	await saved(5);
	await page.waitForTimeout(500);
	assert.equal(await saveButton.getAttribute("aria-busy"), "false");
	assert.equal(await saveButton.getAttribute("aria-disabled"), "false");
	assert.match((await versions()).at(-1), / Five\.$/);

	// A text that is refused can be corrected and saved before the answer is there. It keeps the comment.
	await write(":::note\nSix.");
	await page.click("#more");
	await page.click('#more-menu [data-command="comment"]');
	await page.fill("#comment-form input", "Half a dozen");
	await during(
		"checkpoint",
		() => page.keyboard.press("Enter"),
		async () => {
			await write("Six.");
			await saveKey();
		},
	);
	await saved(6);
	assert.equal((await versions()).at(-1), "Half a dozen: Six.");

	// "Try again" after a failed Update and more typing says what comes first.
	await page.route("**/?view=write&action=publish**", refuse, { times: 1 });
	await update();
	await message.filter({ hasText: "Couldn’t update" }).waitFor();
	await add(" Seven.");
	await message.getByRole("button", { name: "Try again" }).click();
	await notice(page).filter({ hasText: "Save first, then you can update." }).waitFor();

	// When the Update ends in a question, its answer goes on with the Save.
	await saveKey();
	await saved(7);
	const second = await open(await signIn("admin@example.test"), editor + "&id=" + f.id);
	await during("publish", update, async () => {
		await second.page.locator("#mount .cm-content").click();
		await second.page.keyboard.press("ControlOrMeta+a");
		await second.page.keyboard.insertText("Something else.");
		await second.page.click("#save");
		await second.page.getByText("Saved as version " + (earlier + 8)).waitFor();
		await write("Eight.");
		await saveKey();
	});
	await second.context.close();
	await page.getByLabel("Resolve body").selectOption("mine");
	assert.equal(await message.filter({ hasText: "Couldn’t update" }).count(), 0);
	await page.getByRole("button", { name: "Use this text" }).click();
	await saved(9);
	assert.deepEqual((await versions()).slice(-2), ["Something else.", "Eight."]);

	// An Update whose answers got lost can have arrived, and the post says whether it did.
	await page.evaluate(() => {
		const { setTimeout } = window;
		// Only the pauses between the tries are shorter.
		window.setTimeout = (run, wait) =>
			setTimeout(run, [1000, 2000, 4000].includes(wait) ? wait / 100 : wait);
	});
	const publication = "**/?view=write&action=publish**";
	const told = (...words) =>
		words.reduce((found, hasText) => found.filter({ hasText }), message).waitFor();
	const now = () => f.db.prepare("SELECT head, published FROM tp_posts WHERE id=?").bind(f.id).first();
	const phone = f.as(await signIn("admin@example.test"));
	const unheard = async (route) => {
		await route.fetch();
		await route.abort();
	};
	await page.route(publication, unheard);
	await update();
	await add(" Nine.");
	await saveKey();
	await told("Saved as version " + (earlier + 10), `sees version ${earlier + 9} until you update.`);
	await page.unroute(publication, unheard);

	// Without a connection nobody knows, so nothing is said about the readers.
	const everything = "**/?view=write&action=**";
	const nothing = (route) =>
		route.request().url().includes("publish") ? unheard(route) : route.abort();
	const unsure = message.filter({ hasText: "Not confirmed yet" });
	const check = unsure.getByRole("button", { name: "Check again" });
	const lose = async () => {
		await page.route(everything, nothing);
		await update();
		await unsure.waitFor();
		assert.doesNotMatch(await unsure.textContent(), /version/);
	};
	await lose();
	const failure = page.waitForEvent("requestfailed");
	await check.click();
	await failure;
	await check.waitFor();
	// It is found out also after more typing.
	await add(" Ten.");
	await page.unroute(everything, nothing);
	await check.click();
	await told("Post updated", "now sees version " + (earlier + 10));
	await saveKey();
	await saved(11);
	await lose();
	await add(" Eleven.");
	await page.unroute(everything, nothing);
	await saveKey();
	// The answer to a Save tells what became of the Update.
	await told("Saved as version " + (earlier + 12), `sees version ${earlier + 11} until you update.`);
	await update();
	await told("Post updated");

	/** A co-editor puts words before the newest version. */
	const share = f.db.prepare("INSERT INTO tp_editors VALUES(?,?)").bind(f.id, f.ids.reader);
	await share.run();
	const peer = f.as(await signIn("ren@example.test"));
	const theirs = async (words) => {
		const { headFields, head, base, revision } = await peer.draft(f.id);
		await peer.sync(f.id, {
			revision,
			fields: { ...headFields, body: words + headFields.body },
			key: crypto.randomUUID(),
			...(base === head ? {} : { base: head }),
		});
		const draft = await peer.draft(f.id);
		await peer.checkpoint(f.id, { head, revision: draft.revision, key: crypto.randomUUID() });
	};

	// Since then, a co-editor can have published a newer version, or moved the post to draft.
	await add(" Twelve.");
	await saveKey();
	await saved(13);
	await lose();
	await page.unroute(everything, nothing);
	await theirs("Hello! ");
	await peer.publish(f.id, { head: earlier + 14, key: crypto.randomUUID() });
	await check.click();
	await told("Post updated", "now sees version " + (earlier + 14));
	await add(" Thirteen.");
	await saveKey();
	await saved(15);
	const withdrawn = async () => {
		await lose();
		await page.unroute(everything, nothing);
		await phone.withdraw(f.id, { published: earlier + 15 });
	};
	await withdrawn();
	await page.route(
		"**/?view=write&action=draft**",
		(route) => route.fulfill({ status: 404, json: { code: "unavailable", message: "unavailable" } }),
		{ times: 2 },
	);
	await check.click();
	await told("Not confirmed yet", "Access lost. Copy your changes before you leave this page.");
	await check.click();
	await told("Couldn’t update", "This post was moved to draft meanwhile.");
	assert.equal(await page.locator("#state").getAttribute("data-status"), "draft");
	await page.evaluate(() => dispatchEvent(new Event("online")));
	await state(page, "synced");
	// Only "Publish" shows it again, also when the page learns of the draft in another way.
	await withdrawn();
	await check.click();
	await told("Couldn’t publish", "Connection interrupted.");
	assert.equal((await now()).published, null);
	await withdrawn();
	await page.click("#share");
	await page.getByRole("button", { name: "Remove Ren Ito" }).click();
	await notice(page).filter({ hasText: "Editors updated." }).waitFor();
	const busyLine = (route) => route.fulfill({ status: 429 });
	await page.route("**/?view=write&action=draft**", busyLine, { times: 2 });
	const twice = page.waitForResponse((r) => r.status() === 429);
	await check.click();
	await twice;
	await check.waitFor();
	await check.click();
	await told("Couldn’t publish", "Connection interrupted.");
	assert.equal((await now()).published, null);
	await update();
	await told("Post published");
	assert.equal((await now()).published, earlier + 15);
	await share.run();

	/** The page learns with a backup what the co-editor saved. */
	const learn = async (words) => {
		await add("x");
		await body.filter({ hasText: words }).waitFor();
		await page.keyboard.press("ControlOrMeta+End");
		await page.keyboard.press("Backspace");
	};
	const publishable = (version) =>
		page.waitForSelector(`#publish[aria-disabled=false][title="Show version ${version} to your team"]`);

	// "Try again" doesn't publish a version that a co-editor saved since: nobody has looked at it.
	await add(" Fourteen.");
	await saveKey();
	await saved(16);
	const broken = (route) => route.abort();
	await page.route(publication, broken);
	await update();
	await told("Couldn’t update", "Connection interrupted.", `still sees version ${earlier + 15}.`);
	await page.unroute(publication, broken);
	await theirs("Look! ");
	await learn("Look!");
	await publishable(earlier + 17);
	const again = message.getByRole("button", { name: "Try again" });
	await again.click();
	await told("There is a newer version. Look at it first.");
	assert.deepEqual(await now(), { head: earlier + 17, published: earlier + 15 });
	await again.click();
	await told("Post updated", "now sees version " + (earlier + 17));

	// One that comes while the answer to an Update is on its way isn't taken for the published one.
	await add(" Fifteen.");
	await saveKey();
	await saved(18);
	const reply = Promise.withResolvers();
	await page.route(
		publication,
		async (route) => {
			const response = await route.fetch();
			await reply.promise;
			await route.fulfill({ response });
		},
		{ times: 1 },
	);
	await update();
	await until("The Update arrives", async () => (await now()).published === earlier + 18);
	await theirs("Again! ");
	await learn("Again!");
	reply.resolve();
	await told("Post updated", "now sees version " + (earlier + 18));
	await publishable(earlier + 19);

	// Words from another device have to be saved first.
	await state(page, "synced");
	const { revision, fields } = await phone.draft(f.id);
	await phone.sync(f.id, {
		revision,
		fields: { ...fields, body: fields.body + " From the phone." },
		key: crypto.randomUUID(),
	});
	await update();
	await told("Couldn’t update", "Save your changes first.");
	await body.filter({ hasText: "From the phone." }).waitFor();
	await saveKey();
	await saved(20);

	// A Save that meets a newer version still says what went wrong before.
	const refusedFirst = () =>
		during(
			"publish",
			update,
			async () => {
				await add(" Sixteen.");
				await saveKey();
			},
			refuse,
		);
	await during("checkpoint", refusedFirst, () => theirs("Once more! "));
	await told(
		"Saved as version " + (earlier + 22),
		`Couldn’t update. Not now. Combined with version ${earlier + 21}.`,
	);
	// And it waits for a dialog that was opened meanwhile.
	await add(" Seventeen.");
	const met = page.waitForResponse((r) => r.url().includes("action=checkpoint"));
	await during("checkpoint", saveKey, async () => {
		await theirs("Last! ");
		await page.click("#assets");
		await page.getByLabel("Upload image").waitFor();
	});
	assert.equal((await met).status(), 409);
	await page.waitForTimeout(500);
	assert.equal(await saveButton.getAttribute("aria-busy"), "true");
	await page.keyboard.press("Escape");
	await saved(24);
	// One that opens only while the newer version comes doesn't hold it up.
	await add(" Eighteen.");
	const collide = () => during("checkpoint", saveKey, () => theirs("Really! "));
	await during("draft", collide, async () => {
		await page.click("#assets");
		await page.getByLabel("Upload image").waitFor();
	});
	await saved(26);
	await page.keyboard.press("Escape");

	// A second try that is refused says nothing about the first one, which arrived.
	for (const [i, answer] of [{ status: 429 }, { status: 400, json: { code: "invalid" } }].entries()) {
		let tries = 0;
		const first = (route) => (tries++ ? route.fulfill(answer) : unheard(route));
		await page.route(publication, first, { times: 2 });
		await update();
		await told("Post updated", "now sees version " + (earlier + 26 + i));
		await add(" Nineteen.");
		await saveKey();
		await saved(27 + i);
	}
	// The same goes for a session that ends in between.
	const ended = (route) =>
		route.request().url().includes("publish") ? unheard(route) : route.fulfill({ status: 401 });
	await page.route(everything, ended);
	await update();
	await told("Not confirmed yet", "You’re signed out.");
	await page.unroute(everything, ended);
	await page.evaluate(() => dispatchEvent(new Event("focus")));
	await state(page, "synced");
	await update();
	await told("Post updated", "now sees version " + (earlier + 28));

	// The way back to the published version names "Save" only when there is something to save.
	const goBack = async () => {
		await page.click("#more");
		await page.click("#more-menu [data-command=live]");
		return message.filter({ hasText: "the published one" }).locator("p").textContent();
	};
	await add(" More.");
	assert.equal(await goBack(), "Nothing changes for your team.");
	assert.equal(await saveButton.getAttribute("aria-disabled"), "true");
	await add(" More.");
	await saveKey();
	await saved(29);
	assert.equal(await goBack(), "Nothing changes for your team. Save to keep it.");
	assert.equal(await saveButton.getAttribute("aria-disabled"), "false");
	await context.close();

	// The autosave panel stays inside the window on phones.
	for (const width of [360, 390, 768, 1280]) {
		const phone = await open(await signIn("admin@example.test"), editor, {
			width,
			height: 800,
		});
		await phone.page.click("#backup");
		const box = await phone.page.locator("#sync-panel").boundingBox();
		assert.ok(box.x >= 8 && box.x + box.width <= width - 8, width + ": " + JSON.stringify(box));
		// In a very low window it scrolls, so that the button at its end can be reached.
		await phone.page.keyboard.press("Escape");
		await phone.page.setViewportSize({ width, height: 200 });
		await phone.page.locator("#backup").press("Enter");
		const low = await phone.page.locator("#sync-panel").boundingBox();
		assert.ok(low.y >= 0 && low.y + low.height <= 200, JSON.stringify(low));
		await phone.context.close();
	}

	// The page that comes next can list the text, so links wait for the last backup.
	{
		const { page: left, context: leaving } = await open(await signIn("admin@example.test"), editor);
		await left.evaluate(() => {
			const { reader } = document.querySelector("[data-reader]").dataset;
			localStorage.setItem("team-posts:" + reader + ":editor", JSON.stringify({ delay: 30 }));
		});
		const pages = [];
		left.on("request", (request) => {
			if (request.isNavigationRequest()) pages.push(new URL(request.url()).search);
		});
		const listed = (name) => left.getByRole("main").getByRole("link", { name, exact: true }).first();
		const rail = (name) => left.locator(".rail").getByRole("link", { name, exact: true }).first();
		const back = left.getByRole("link", { name: "Back to my posts" });
		const type = async (name) => {
			await left.waitForSelector(".cm-content");
			await left.fill("#title", name);
		};
		/** Holds the next backup while `run` does something. */
		const beforeBackup = async (run) => {
			const held = Promise.withResolvers();
			await left.route(
				/action=sync/,
				async (route) => {
					await held.promise;
					await route.continue();
				},
				{ times: 1 },
			);
			pages.length = 0;
			await Promise.all([left.waitForRequest(/action=sync/), run()]);
			await left.waitForTimeout(300);
			assert.deepEqual(pages, []);
			held.resolve();
		};
		await left.goto(editor);
		await type("Left at once");
		await beforeBackup(() => back.click());
		await listed("Left at once").click();
		await type("Left again");
		// Whoever taps twice goes where the second tap leads.
		await beforeBackup(async () => {
			await rail("Starred").click();
			await rail("My posts").click();
		});
		await listed("Left again").waitFor();
		assert.deepEqual(pages, ["?view=drafts"]);
		// Whoever is asked which text to keep answers first.
		await listed("Left again").click();
		await left.waitForSelector(".cm-content");
		await f.db.prepare("UPDATE tp_drafts SET title='Elsewhere',revision=revision+1 WHERE title='Left again'").run();
		await type("Here");
		pages.length = 0;
		await back.click();
		await left.getByLabel("Resolve title").selectOption("mine");
		await left.waitForTimeout(300);
		assert.deepEqual(pages, []);
		await left.getByRole("button", { name: "Use this text" }).click();
		await back.click();
		// A line without an answer holds nobody up for long, however often they tap, and the text stays on the device.
		await listed("Here").click();
		await type("Never arrived");
		await left.route(/action=sync/, () => {});
		await back.evaluate((link) => setInterval(() => link.click(), 500));
		await listed("Here").waitFor();
		await left.unrouteAll({ behavior: "ignoreErrors" });
		await listed("Here").click();
		await left.waitForFunction(() => document.querySelector("#title").value === "Never arrived");
		await leaving.close();
	}

	// One member with a computer and a phone, and a co-editor.
	{
		const cookie = await signIn("admin@example.test");
		const mobile = f.as(cookie);
		const create = async (title, body) => {
			const { id } = await mobile.sync(undefined, {
				revision: 0,
				fields: { title, summary: "", topic: "", body },
				key: crypto.randomUUID(),
			});
			await mobile.checkpoint(id, { head: 0, revision: 1, key: crypto.randomUUID() });
			return id;
		};
		const id = await create("Two devices", "At the desk.");
		/** Another device writes on. */
		const wrote = async (words, writer = mobile) => {
			const { revision, fields } = await writer.draft(id);
			await writer.sync(id, {
				revision,
				fields: { ...fields, body: fields.body + words },
				key: crypto.randomUUID(),
			});
		};
		let { page: desk, context: office } = await open(cookie, editor + "&id=" + id);
		const said = (hasText) => desk.locator("#messages .toast").filter({ hasText }).waitFor();
		const asked = () => desk.locator("#choices[open]").count();
		const text = () => desk.locator("#mount .cm-content").innerText();
		const has = (words) => until(words, async () => (await text()).endsWith(words));
		const type = async (words) => {
			await desk.locator("#mount .cm-content").click();
			await desk.keyboard.press("ControlOrMeta+End");
			await desk.keyboard.insertText(words);
		};
		const later = (seconds) =>
			desk.evaluate((ms) => {
				const { now } = Date;
				Date.now = () => now() + ms;
			}, seconds * 1000);
		const comeBack = () => desk.evaluate(() => dispatchEvent(new Event("focus")));

		// What the phone wrote is there when the member comes back to this window, or only moves the mouse.
		await wrote(" On the phone.");
		await later(11);
		await comeBack();
		await has("At the desk. On the phone.");
		await wrote(" Again.");
		await later(61);
		await desk.mouse.move(300, 300);
		await has("On the phone. Again.");
		await type(" And here.");
		await desk.click("#save");
		await said("Saved as version 2");
		assert.equal(await asked(), 0);

		// Nobody is asked anything for coming back. That waits for the next Save.
		await f.db.prepare("INSERT INTO tp_editors VALUES(?,?)").bind(id, f.ids.reader).run();
		const ren = f.as(await signIn("ren@example.test"));
		const newer = async (words, name = "") => {
			await wrote(words, ren);
			const { head, revision } = await ren.draft(id);
			await ren.checkpoint(id, { head, revision, name, key: crypto.randomUUID() });
		};
		await type(" Mine.");
		await state(desk, "synced");
		await newer(" Of Ren.");
		await later(11);
		const [looked] = await Promise.all([desk.waitForResponse(/action=draft/), comeBack()]);
		await looked.finished();
		await desk.waitForResponse(/action=version/);
		await desk.waitForTimeout(300);
		assert.equal(await asked(), 0);
		await has("And here. Mine.");
		await desk.click("#save");
		await desk.getByLabel("Resolve body").selectOption("mine");
		await desk.getByRole("button", { name: "Use this text" }).click();
		await said("Saved as version 4");

		// A Save says what readers see now, also when a co-editor has changed that.
		await ren.publish(id, { head: 4, key: crypto.randomUUID() });
		await type(" Five.");
		await desk.click("#save");
		await said("still sees version 4 until you update.");
		assert.equal((await desk.locator("#publish").innerText()).trim(), "Update");
		await ren.withdraw(id, { published: 4 });
		await type(" Six.");
		await desk.click("#save");
		await said("Saved as version 6Only you and your co-editors can see it.");
		assert.equal((await desk.locator("#publish").innerText()).trim(), "Publish");
		// An answer from before a Save doesn't take that back.
		await type(" Seven.");
		await state(desk, "synced");
		const held = Promise.withResolvers();
		await desk.route(
			/action=draft/,
			async (route) => {
				const response = await route.fetch();
				await held.promise;
				await route.fulfill({ response });
			},
			{ times: 1 },
		);
		await later(11);
		await Promise.all([desk.waitForRequest(/action=draft/), comeBack()]);
		await desk.click("#save");
		await said("Saved as version 7");
		const [again] = await Promise.all([desk.waitForRequest(/action=draft/), held.resolve()]);
		await (await again.response()).finished();
		await desk.waitForTimeout(200);
		assert.equal(await desk.locator("#save").getAttribute("aria-disabled"), "true");

		// A backup whose answer came too late for the page isn't asked about, when the phone has gone on from there.
		await type(" Left");
		await desk.goto(f.url.href + "?view=starred");
		await until("the backup arrived", async () => (await mobile.draft(id)).fields.body.endsWith(" Left"));
		await wrote(" in a hurry.");
		await desk.goBack();
		await has("Seven. Left in a hurry.");
		assert.equal(await asked(), 0);
		await type(" Closed");
		await desk.close();
		await until("the backup arrived", async () => (await mobile.draft(id)).fields.body.endsWith(" Closed"));
		await wrote(" too soon.");
		/** The same post in another tab of the computer. */
		const reopen = async (query = "") => {
			desk = await office.newPage();
			desk.setDefaultTimeout(8000);
			desk.on("pageerror", (e) => errors.push(e.message));
			await desk.goto(editor + "&id=" + id + query);
			await desk.waitForSelector(".cm-content");
		};
		await reopen();
		await has("Closed too soon.");
		await desk.waitForTimeout(500);
		assert.equal(await asked(), 0);
		await until("the copy was dropped", () =>
			desk.evaluate(() => !Object.keys(localStorage).some((key) => key.includes("team-posts:recovery") && !key.includes("forward"))),
		);

		// What was typed after such a backup is offered, and fits what the phone wrote.
		await desk.route(/action=sync/, async (route) => {
			await route.fetch();
			await route.abort();
		});
		await type(" Unheard");
		await until("the backup arrived", async () => (await mobile.draft(id)).fields.body.endsWith(" Unheard"));
		await desk.unrouteAll({ behavior: "ignoreErrors" });
		await desk.route(/action=sync/, (route) => route.abort());
		await desk.fill("#title", "Two devices and a title");
		await wrote(" of.");
		await desk.waitForTimeout(700);
		await desk.close();
		await reopen();
		await desk.getByText("Recover text from this device?").waitFor();
		await desk.getByRole("button", { name: "Recover draft" }).click();
		await notice(desk).filter({ hasText: "Recovered." }).waitFor();
		assert.equal(await asked(), 0);
		assert.equal(await desk.locator("#title").inputValue(), "Two devices and a title");
		await has("Closed too soon. Unheard of.");

		// A comment that was typed is still there after a press beside its form.
		const field = desk.locator("#comment-form input");
		const comment = async () => {
			await desk.click("#more");
			await desk.click('#more-menu [data-command="comment"]');
		};
		const comments = async () =>
			(await mobile.timeline(id)).map((entry) => entry.version + " " + entry.comment);
		await comment();
		await field.fill("Half a comm");
		await desk.locator("#title").click();
		assert.ok(!(await field.isVisible()));
		await comment();
		assert.equal(await field.inputValue(), "Half a comm");
		await desk.keyboard.type("A whole one");
		assert.equal(await field.inputValue(), "A whole one");
		await desk.keyboard.press("Escape");
		await comment();
		assert.equal(await field.inputValue(), "");
		await desk.keyboard.press("Escape");
		// A Save that didn't happen leaves its comment to the next one.
		const missing = () => notice(desk).filter({ hasText: "Give the post a title first." }).waitFor();
		await desk.fill("#title", "");
		await comment();
		await field.fill("With a title");
		await desk.keyboard.press("Enter");
		await missing();
		await desk.keyboard.type("Titled");
		await desk.click("#save");
		await said("Saved as version 8");
		await type(" Refused.");
		await comment();
		await field.fill("Refused once");
		await desk.route(
			/action=checkpoint/,
			(route) => route.fulfill({ status: 400, json: { code: "invalid", message: "Not now." } }),
			{ times: 1 },
		);
		await desk.keyboard.press("Enter");
		await said("Couldn’t save");
		await desk.click("#save");
		await said("Saved as version 9");
		// One without an answer may have happened, so its comment isn't used twice.
		await desk.evaluate(() => {
			const { setTimeout } = window;
			window.setTimeout = (run, wait) =>
				setTimeout(run, [1000, 2000, 4000].includes(wait) ? wait / 100 : wait);
		});
		await desk.route(/action=checkpoint/, async (route) => {
			await route.fetch();
			await route.abort();
		});
		await type(" Unclear.");
		await comment();
		await field.fill("Only once");
		await desk.keyboard.press("Enter");
		await said("Not confirmed yet");
		await desk.unrouteAll({ behavior: "ignoreErrors" });
		await type(" Clear.");
		await desk.click("#save");
		await said("Saved as version 11");
		assert.deepEqual((await comments()).slice(0, 4), ["11 ", "10 Only once", "9 Refused once", "8 With a title"]);
		// The maximized editor hides the title, so it makes room for it.
		await desk.fill("#title", "");
		await desk.getByRole("button", { name: "Maximize editor" }).click();
		await desk.click("#quick");
		await missing();
		await desk.keyboard.type("Titled again");
		assert.equal(await desk.locator("#title").inputValue(), "Titled again");
		await desk.click("#save");
		await said("Saved as version 12");

		// "Restore" in History can be tried again when the connection breaks.
		const cut = office.route(/action=version/, (route) => route.abort(), { times: 1 });
		await cut;
		await desk.close();
		await reopen("&restore=1");
		await said("Version 1 isn’t in the editor yet");
		await desk.getByRole("button", { name: "Try again" }).click();
		await said("Version 1 is in the editor");
		assert.equal(await text(), "At the desk.");

		// Whoever invites co-editors to a post that was never saved learns when they can open it.
		const sentence = desk.getByText("They can open this post after you save it for the first time.");
		await desk.click("#share");
		await desk.getByRole("button", { name: /Ren/ }).waitFor();
		assert.equal(await sentence.count(), 0);
		await desk.keyboard.press("Escape");
		await desk.goto(editor);
		await desk.waitForSelector(".cm-content");
		await desk.fill("#title", "Never saved");
		await desk.click("#share");
		await sentence.waitFor();
		await office.close();
	}

	assert.deepEqual(errors, []);
	console.log(
		"Passed a session that ends while writing, another member, revoked access, refused and repeated saves, the autosave panel on phones and links that wait for the last backup.",
	);
} finally {
	await browser.close();
	await f.mf.dispose();
}
