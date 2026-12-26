// The editor on an Android phone, whose keyboards compose every word until the next space. A picture
// or the text of another device often comes while a word is open, and the word must stay as typed.
// At the end, what the keyboards of iPhones do.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { worker } from "../scripts/local.mjs";
import { people, studioPals } from "../scripts/fixtures/studio-pals.mjs";
import { quickSignIn } from "../scripts/fixtures/quick-signin.mjs";
import { docEnd, docStart } from "./browser-keys.mjs";
import { png } from "./pictures.mjs";

const mf = await worker(false);
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const errors = [];
try {
	await studioPals(mf);
	const helper = await quickSignIn(mf);
	const origin = new URL(await mf.ready).origin;
	async function open(options, path = "/?view=write", prepare) {
		const context = await browser.newContext({ reducedMotion: "reduce", ...options });
		if (prepare) await context.addInitScript(prepare);
		const page = await context.newPage();
		page.setDefaultTimeout(15000);
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(helper);
		await page.getByRole("link", { name: people.member.name }).click();
		await page.waitForURL(origin + "/");
		await page.goto(origin + path);
		await page.waitForSelector("#mount .cm-content");
		return page;
	}
	const text = (page) =>
		page.evaluate(() =>
			[...document.querySelectorAll("#mount .cm-line")]
				.map((line) => line.textContent.replace(/asset:[-\w]+/, "asset"))
				.join("\n"),
		);
	const state = (page, value) =>
		page.waitForFunction(
			(value) => document.getElementById("backup").dataset.state === value,
			value,
		);

	const phone = await open({
		viewport: { width: 412, height: 860 },
		isMobile: true,
		hasTouch: true,
		// The editor asks this whether it is on Android.
		userAgent:
			"Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
	});
	assert.equal(
		await phone.evaluate(() => !!document.querySelector("#mount .cm-content").editContext),
		true,
	);
	const keyboard = await phone.context().newCDPSession(phone);
	/** What the open word is after each key. */
	async function spell(...words) {
		for (const word of words)
			await keyboard.send("Input.imeSetComposition", {
				text: word,
				selectionStart: word.length,
				selectionEnd: word.length,
			});
	}
	/** The space ends the open word. */
	const finish = (word) => keyboard.send("Input.insertText", { text: word + " " });

	let arrives;
	await phone.route(/action=upload/, async (route) => {
		await new Promise((resolve) => (arrives = resolve));
		await route.continue();
	});
	async function insert(name) {
		arrives = undefined;
		await phone.tap("#assets");
		await phone.setInputFiles("#choices input[type=file]", {
			name,
			mimeType: "image/png",
			buffer: png(),
		});
		while (!arrives) await phone.waitForTimeout(20);
		await phone.tap("#mount .cm-content");
	}
	const shown = (name) =>
		phone.waitForFunction(
			(name) => document.querySelector("#mount .cm-content").textContent.includes(name),
			"![" + name + "]",
		);

	// The word right after the picture is open when the picture comes.
	await phone.fill("#title", "Written on the way home");
	await phone.tap("#mount .cm-content");
	await spell("L", "Lo", "Look");
	await finish("Look");
	await insert("street.png");
	await phone.keyboard.press(docEnd);
	await spell("n", "ni");
	arrives();
	await shown("street.png");
	await spell("nic", "nice");
	assert.equal(await text(phone), "Look \n![street.png](asset)\nnice");
	await finish("nice");
	await spell("o");
	await finish("one");
	assert.equal(await text(phone), "Look \n![street.png](asset)\nnice one ");

	// Above the open word, in which a letter was taken back.
	await phone.keyboard.press(docStart);
	await insert("sky.png");
	await phone.keyboard.press(docEnd);
	await spell("n", "ni", "n");
	arrives();
	await shown("sky.png");
	await spell("no", "now", "no", "now");
	assert.equal(
		await text(phone),
		"\n![sky.png](asset)\nLook \n![street.png](asset)\nnice one now",
	);
	await finish("now");
	assert.equal(
		await text(phone),
		"\n![sky.png](asset)\nLook \n![street.png](asset)\nnice one now ",
	);

	// Another device of the same member saves. Its text comes with a backup of the phone, which
	// waits for the end of the word, also when a letter was taken back.
	await phone.tap("#backup");
	await phone.selectOption("#sync-delay", "1");
	await phone.getByRole("button", { name: "Back up now" }).tap();
	await state(phone, "synced");
	await phone.keyboard.press("Escape");
	const laptop = await open({}, phone.url().replace(origin, ""));
	await laptop.click("#mount .cm-content");
	await laptop.keyboard.press(docStart);
	await laptop.keyboard.insertText("From the laptop.");
	await laptop.click("#save");
	await laptop.getByText("Saved as version 1").waitFor();
	await phone.tap("#mount .cm-content");
	await phone.keyboard.press(docEnd);
	let refusals = 0;
	phone.on("response", (response) => response.status() === 409 && refusals++);
	await spell("s", "so", "s");
	while (!refusals) await phone.waitForTimeout(20);
	await phone.waitForTimeout(300);
	await state(phone, "local");
	assert.doesNotMatch(await text(phone), /laptop/);
	await spell("so", "soo", "soon");
	await finish("soon");
	await state(phone, "synced");
	assert.equal(refusals, 1);
	const both =
		"From the laptop.\n![sky.png](asset)\nLook \n![street.png](asset)\nnice one now soon ";
	assert.equal(await text(phone), both);
	await phone.tap("#save");
	await phone.getByText("Saved as version 2").waitFor();
	await laptop.reload();
	await laptop.waitForSelector("#mount .cm-content");
	assert.equal(await text(laptop), both);
	// After a look at the title, the next words go where the cursor was.
	await phone.tap("#title");
	await phone.tap("#mount .cm-content");
	await phone.keyboard.press(docEnd);
	await finish("and");
	await phone.waitForTimeout(100);
	await finish("then");
	assert.equal(await text(phone), both + "and then ");
	await state(phone, "synced");
	// Opening something ends the word. It stays open, and a question comes after it.
	await laptop.fill("#summary", "From the laptop");
	await laptop.click("#save");
	await laptop.getByText("Saved as version 3").waitFor();
	await phone.fill("#summary", "From the phone");
	await phone.tap("#mount .cm-content");
	await phone.keyboard.press(docEnd);
	await spell("o", "on");
	while (refusals === 1) await phone.waitForTimeout(20);
	await phone.tap("#assets");
	await phone.waitForTimeout(300);
	assert.equal(await phone.locator("dialog[open] h2").textContent(), "Insert image");
	await phone.keyboard.press("Escape");
	await phone.getByLabel("Resolve summary").selectOption("mine");
	await phone.getByRole("button", { name: "Use this text" }).tap();
	await state(phone, "synced");
	assert.equal(await phone.inputValue("#summary"), "From the phone");
	// A link that leaves the cursor where it is doesn't wait, and the word goes with the backup.
	const path = phone.url().replace(origin, "");
	for (const [i, field] of ["#mount .cm-content", "#title"].entries()) {
		if (i) await phone.goto(origin + path);
		await laptop.click("#mount .cm-content");
		await laptop.keyboard.press(docStart);
		await laptop.keyboard.insertText("Again. ");
		await laptop.click("#save");
		await laptop.getByText("Saved as version " + (4 + i)).waitFor();
		let send;
		await phone.route(/action=sync/, (route) => (send = () => route.continue()), { times: 1 });
		const before = refusals;
		await phone.tap(field);
		await phone.keyboard.press(docEnd);
		await finish(" and");
		while (!send) await phone.waitForTimeout(20);
		await spell("l", "la", "last");
		send();
		while (refusals === before) await phone.waitForTimeout(20);
		await phone.waitForTimeout(300);
		await phone.evaluate(() => document.getElementById("history").click());
		await phone.waitForURL(/view=history/);
		await laptop.reload();
		await laptop.waitForSelector("#mount .cm-content");
	}
	assert.equal(await text(laptop), "Again. Again. " + both + "and then on and last");
	assert.equal(await laptop.inputValue("#title"), "Written on the way home and last");
	// A version that comes back from History waits for the end of the word, too.
	let come;
	await phone.route(/action=version/, (route) => (come = () => route.continue()), { times: 1 });
	await phone.goto(origin + path + "&restore=1");
	await phone.tap("#mount .cm-content");
	await phone.keyboard.press(docEnd);
	await spell("b", "ba");
	while (!come) await phone.waitForTimeout(20);
	come();
	await phone.keyboard.press("Control+s");
	await phone.getByText("Saved as version 6").waitFor();
	await phone.waitForTimeout(200);
	await spell("bac", "back");
	await finish("back");
	await phone.getByText("Version 1 is in the editor").waitFor();
	assert.equal(await text(phone), both.replace("soon ", ""));

	// Dictation and some keyboards of iPhones insert several lines at once, and Safari's engine would
	// lose all but the first. Chromium loses nothing, so this only checks what the editor does itself.
	const apple = await open({}, undefined, () =>
		Object.defineProperty(navigator, "vendor", { get: () => "Apple Computer, Inc." }),
	);
	await apple.click("#mount .cm-content");
	await apple.keyboard.type("Buy rice");
	await apple.keyboard.insertText(", beans\n\nand tea");
	await apple.keyboard.type(".");
	assert.equal(await text(apple), "Buy rice, beans\n\nand tea.");

	assert.deepEqual(errors, []);
	console.log("Passed the editor with the keyboards of phones.");
} finally {
	await browser.close();
	mf.quickSignIn?.close();
	await mf.dispose();
}
