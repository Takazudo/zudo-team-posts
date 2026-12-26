// Browser acceptance for the preview next to the editor (what stays, what is
// drawn again and when) and for the buttons that change the Markdown.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { docEnd, docStart } from "./browser-keys.mjs";
import { historyFixture } from "./history-fixture.mjs";
import { png } from "./pictures.mjs";

const f = await historyFixture();
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const errors = [];
const cookie = f.cookies.admin;
async function open(options = {}, before = () => {}) {
	const context = await browser.newContext({
		viewport: { width: 1280, height: 850 },
		reducedMotion: "reduce",
		...options,
	});
	await context.addInitScript(before);
	await context.addCookies([
		{
			name: cookie.split("=")[0],
			value: cookie.slice(cookie.indexOf("=") + 1),
			url: f.url.href,
			httpOnly: true,
		},
	]);
	const page = await context.newPage();
	page.setDefaultTimeout(8000);
	page.on("pageerror", (e) => errors.push(e.message));
	await page.goto(f.url.href + "?view=write");
	await page.waitForSelector(".cm-content");
	return page;
}
const source = (page) => page.locator("#mount .cm-content");
const lines = (page) =>
	page
		.locator("#mount .cm-line")
		.evaluateAll((all) => all.map((line) => line.textContent));
/** Starts over with this text and puts the cursor behind it. */
async function write(page, text) {
	await source(page).click();
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.insertText(text);
}
/** Counts what is drawn into the preview from now on. */
const watch = (page) =>
	page.evaluate(() => {
		window.drawn = 0;
		new MutationObserver((all) => (window.drawn += all.length)).observe(
			document.querySelector("#paper"),
			{ childList: true, subtree: true, characterData: true },
		);
	});

try {
	const page = await open();
	const paper = page.locator("#paper"),
		problem = page.locator("#paper .preview-problem");
	const parts = Array.from(
		{ length: 30 },
		(_, i) =>
			`## Part ${i + 1}\n\nThe proof of part ${i + 1} goes out on Friday.\n\nWe kept the pier where it was.`,
	).join("\n\n");
	await page.fill("#title", "A long article");
	await write(page, parts);
	await paper.getByRole("heading", { name: "Part 30" }).waitFor();

	// An open code block: the last good article stays, below the message.
	await page.keyboard.type("\n\n```js");
	await problem.waitFor();
	assert.equal(
		await problem.innerText(),
		"Line 181: The code block is not closed. Add ``` on its own line after the code",
	);
	assert.equal(await paper.getByRole("heading").count(), 31);
	await page.keyboard.type("\nconst fold = 1;");
	await page.waitForTimeout(400);
	assert.equal(await paper.getByRole("heading").count(), 31);
	await paper.evaluate((node) => node.scrollTo(0, 900));
	await page.waitForTimeout(100);
	const inside = await page.evaluate(() => {
		const frame = document.querySelector("#paper").getBoundingClientRect();
		const line = document
			.querySelector("#paper .preview-problem")
			.getBoundingClientRect();
		return line.top >= frame.top - 1 && line.bottom <= frame.bottom;
	});
	assert.ok(inside, "the message is seen wherever the preview is scrolled to");
	await page.keyboard.type("\n```");
	await paper.locator(".code-block").waitFor();
	assert.equal(await problem.count(), 0);

	// Typing elsewhere leaves what is being read in its place, and as the same elements.
	async function elsewhere(page) {
		const paper = page.locator("#paper");
		const seen = await paper.getByText("The proof of part 9 ").elementHandle();
		const place = () =>
			seen.evaluate((node) => {
				const frame = document.querySelector("#paper").getBoundingClientRect();
				return node.isConnected && node.getBoundingClientRect().top - frame.top;
			});
		await paper.evaluate((node, target) => {
			node.scrollTop += target.getBoundingClientRect().top - node.getBoundingClientRect().top - 60;
		}, seen);
		await page.waitForTimeout(100);
		const before = await place();
		for (const [key, text] of [
			[docEnd, "\n\nWritten at the end"],
			[docStart, "Written at the start\n\n## A new part\n\n"],
		]) {
			await page.keyboard.press(key);
			await page.keyboard.type(text);
			await paper.getByText(text.trim().split("\n")[0]).waitFor({ state: "attached" });
			await page.waitForTimeout(100);
			assert.ok(
				Math.abs((await place()) - before) <= 2,
				`${key}: ${before} became ${await place()}`,
			);
		}
	}
	await elsewhere(page);
	// Safari before 27 leaves that to the page.
	const safari = await open({}, () => {
		const supports = CSS.supports.bind(CSS);
		CSS.supports = (...query) => query[0] !== "overflow-anchor" && supports(...query);
	});
	await safari.locator("#paper").evaluate((node) => {
		node.style.overflowAnchor = "none";
	});
	await write(safari, parts);
	await safari.getByRole("heading", { name: "Part 30" }).waitFor();
	await elsewhere(safari);
	await safari.context().close();

	// Whoever scrolls away from the cursor and types goes on writing there.
	await page.keyboard.press(docStart);
	await page
		.locator("#mount .cm-scroller")
		.evaluate((node) => node.scrollTo(0, node.scrollHeight));
	await page.waitForTimeout(200);
	await page.keyboard.type("Scrolled away. ");
	await paper
		.getByText("Scrolled away. Written at the start")
		.waitFor({ state: "attached" });
	assert.deepEqual(errors, []);

	// Pictures are not loaded again, and a chosen tab stays while its text changes.
	await page.click("#assets");
	await page.locator("#answers input").setInputFiles({
		name: "fold.png",
		mimeType: "image/png",
		buffer: png({ width: 40, height: 30 }),
	});
	const picture = await paper.locator("img").elementHandle();
	await source(page).click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText(
		'\n\n<Tabs>\n<TabItem label="npm">npm install</TabItem>\n<TabItem label="pnpm">pnpm add</TabItem>\n</Tabs>\n\n<Tabs>\n<TabItem label="One">1</TabItem>\n<TabItem label="Two">2</TabItem>\n</Tabs>',
	);
	await paper.getByRole("tab", { name: "pnpm" }).click();
	assert.equal(await paper.getByRole("tabpanel").first().innerText(), "pnpm add");
	await source(page).click();
	await page.keyboard.press(docEnd);
	await page.keyboard.insertText("\n\nLast words");
	await paper.getByText("Last words").waitFor();
	assert.equal(await paper.getByRole("tabpanel").first().innerText(), "pnpm add");
	await page.locator("#mount .cm-line", { hasText: "pnpm add" }).click();
	await page.keyboard.press("End");
	for (const _ of "</TabItem>") await page.keyboard.press("ArrowLeft");
	await page.keyboard.type(" -D");
	await paper.getByText("pnpm add -D").waitFor();
	assert.deepEqual(
		await paper
			.getByRole("tab", { selected: true })
			.evaluateAll((all) => all.map((tab) => tab.textContent)),
		["pnpm", "One"],
	);
	assert.deepEqual(
		await paper
			.getByRole("tablist")
			.evaluateAll((all) => all.map((list) => list.ariaLabel)),
		["Article tabs 1", "Article tabs 2"],
	);
	// Another set further up changes nothing below it.
	await page.keyboard.press(docStart);
	await source(page).evaluate((node, text) => {
		const clipboardData = new DataTransfer();
		clipboardData.setData("text/plain", text);
		node.dispatchEvent(
			new ClipboardEvent("paste", {
				clipboardData,
				bubbles: true,
				cancelable: true,
			}),
		);
	}, '<Tabs>\n<TabItem label="Up">Above</TabItem>\n<TabItem label="Down">Below</TabItem>\n</Tabs>\n\n');
	await paper.getByText("Above").waitFor({ state: "attached" });
	assert.deepEqual(
		await paper
			.getByRole("tab", { selected: true })
			.evaluateAll((all) => all.map((tab) => tab.textContent)),
		["Up", "pnpm", "One"],
	);
	assert.deepEqual(
		await paper
			.getByRole("tablist")
			.evaluateAll((all) => all.map((list) => list.ariaLabel)),
		["Article tabs 1", "Article tabs 2", "Article tabs 3"],
	);
	assert.ok(await picture.evaluate((node) => node.isConnected));

	// A block that is open stays open while its text changes.
	await write(page, 'Before\n\n<Details title="More">\nFirst\n</Details>');
	const more = paper.locator("details");
	await more.locator("summary").click();
	await page.locator("#mount .cm-line", { hasText: "First" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" and second");
	await paper.getByText("First and second").waitFor();
	assert.ok(await more.evaluate((box) => box.open));

	// A link to a heading scrolls there, and the address stays that of the editor.
	const filler = "\n\nWords".repeat(40) + "\n\n";
	await write(
		page,
		`[To the plan](#plan), [inside](#inside), [in a tab](#日程) and [nowhere](#nowhere)${filler}<Details title="More">\n## Inside\n</Details>${filler}<Tabs>\n<TabItem label="One">1</TabItem>\n<TabItem label="Two">${filler}### 日程\n</TabItem>\n</Tabs>${filler}## Plan${filler}`,
	);
	const address = page.url();
	/** How far the last heading of this name is from the upper edge. */
	const below = (name) =>
		paper
			.getByRole("heading", { name })
			.last()
			.evaluate((node) =>
				Math.round(
					node.getBoundingClientRect().top -
						document.querySelector("#paper").getBoundingClientRect().top,
				),
			);
	for (const [link, name] of [
		["To the plan", "Plan"],
		["inside", "Inside"],
		["in a tab", "日程"],
	]) {
		await paper.getByRole("link", { name: link }).click();
		const far = await below(name);
		assert.ok(far >= 0 && far < 20, `${name} is ${far} pixels away`);
	}
	await paper.getByRole("link", { name: "nowhere" }).click();
	// A new heading of the same name further up takes the name, and the old one gets a number.
	await page.keyboard.press(docStart);
	await source(page).click();
	await page.keyboard.press(docStart);
	await page.keyboard.insertText("## Plan\n\n[Second plan](#plan-1)\n\n");
	await paper.getByRole("link", { name: "Second plan" }).click();
	assert.ok((await below("Plan")) < 20);
	assert.equal(page.url(), address);
	await page.context().close();

	// A message stays for as long as the pointer or the keyboard is on it.
	const quick = await open({}, () => {
		const { setTimeout: start } = window;
		window.setTimeout = (run, wait, ...rest) => start(run, (wait === 6000 && window.stay) || wait, ...rest);
	});
	await quick.fill("#title", "Messages");
	await write(quick, "Text");
	await quick.click("#save");
	const message = quick.locator("#messages .toast", { hasText: "Saved as version 1" });
	const button = message.locator("[data-close]");
	await message.hover();
	await button.focus();
	await quick.evaluate(() => (window.stay = 300));
	await quick.mouse.move(5, 5);
	await quick.waitForTimeout(700);
	assert.ok(await message.isVisible(), "the keyboard is still on it");
	await message.hover();
	await button.blur();
	await quick.waitForTimeout(700);
	assert.ok(await message.isVisible(), "the pointer is still on it");
	await quick.mouse.move(5, 5);
	await message.waitFor({ state: "detached" });
	await quick.context().close();

	// On a phone nothing is drawn while the text is in front, and the preview is
	// up to date as soon as it is opened.
	const phone = await open({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
	});
	await watch(phone);
	await write(phone, "## Tide table\n\nHigh water at nine.");
	await phone.waitForTimeout(500);
	assert.equal(await phone.evaluate(() => window.drawn), 0);
	const shown = () =>
		phone.evaluate(async () => {
			document.querySelector("#preview").click();
			await new Promise((resolve) => requestAnimationFrame(resolve));
			await new Promise((resolve) => setTimeout(resolve));
			return document.querySelector("#paper .article-body").innerText;
		});
	assert.match(await shown(), /High water at nine\.$/);
	await phone.tap("#write");
	// The page notices the hidden preview with its next frame.
	await phone.evaluate(
		() =>
			new Promise((resolve) =>
				requestAnimationFrame(() => setTimeout(resolve)),
			),
	);
	await phone.keyboard.press(docEnd);
	await phone.keyboard.insertText(" And at ten.");
	assert.match(await shown(), /High water at nine\. And at ten\.$/);
	await phone.context().close();

	// The buttons change the line or the selected words, and never drop them.
	const buttons = await open();
	const count = buttons.locator("#count");
	await write(buttons, "x");
	await count.filter({ hasText: /^1 character$/ }).waitFor();
	const select = async (text) => {
		await write(buttons, "First line\n" + text);
		for (const _ of "line") await buttons.keyboard.press("Shift+ArrowLeft");
	};
	for (const [text, wanted] of [
		["middle of a line", "## middle of a line"],
		["## already one line", "## already one line"],
		["#### a smaller line", "## a smaller line"],
		["#nospace line", "## #nospace line"],
		["##\u3000見出し line", "## 見出し line"],
		["  ### indented line", "  ## indented line"],
	]) {
		await select(text);
		await buttons.click("#heading");
		assert.deepEqual(await lines(buttons), ["First line", wanted]);
		assert.equal(
			await buttons.evaluate(() => getSelection().toString()),
			"line",
			"the selection stays",
		);
	}
	await write(buttons, "First line\n");
	await buttons.click("#heading");
	await buttons.keyboard.type("Tides");
	assert.deepEqual(await lines(buttons), ["First line", "## Tides"]);
	await select("keep this line");
	await buttons.click("#code");
	assert.deepEqual(await lines(buttons), [
		"First line",
		"keep this ",
		"```",
		"line",
		"```",
		"",
	]);
	await write(buttons, "Before");
	await buttons.click("#code");
	await buttons.keyboard.type("npm test");
	assert.deepEqual(await lines(buttons), [
		"Before",
		"```",
		"npm test",
		"```",
		"",
	]);
	// A selection with a code block of its own gets a longer fence around it.
	await write(buttons, "```js\nx\n```");
	await buttons.keyboard.press("ControlOrMeta+a");
	await buttons.click("#code");
	assert.deepEqual(await lines(buttons), [
		"",
		"````",
		"```js",
		"x",
		"```",
		"````",
		"",
	]);
	await buttons.locator("#paper .code-block").waitFor();
	assert.equal(await buttons.locator(".preview-problem").count(), 0);
	// A triple click also selects the line break after the line, and the bullet in front of it.
	for (const [line, button, ...wanted] of [
		["a whole line", "bold", "**a whole line**"],
		["a whole line", "italic", "*a whole line*"],
		["a whole line", "list", "- a whole line"],
		["  indented code", "code", "", "```", "  indented code", "```"],
		["- an item", "bold", "- **an item**"],
		["- [ ] a task", "bold", "- [ ] **a task**"],
		["> 2. a quoted number", "italic", "> 2. *a quoted number*"],
		["## 2. a numbered heading", "bold", "## **2. a numbered heading**"],
		["1.\u3000項目", "bold", "**1.\u3000項目**"],
		["", "list", "- "],
		["", "heading", "## "],
	]) {
		await write(buttons, `First line\n\n${line}\n\nLast line`);
		await buttons.locator("#mount .cm-line").nth(2).click({ clickCount: 3 });
		await buttons.click("#" + button);
		assert.deepEqual(await lines(buttons), ["First line", "", ...wanted, "", "Last line"]);
	}
	await write(buttons, "on 3. October");
	for (const _ of "3. October") await buttons.keyboard.press("Shift+ArrowLeft");
	await buttons.click("#bold");
	assert.deepEqual(await lines(buttons), ["on **3. October**"]);
	await buttons.locator("#paper strong", { hasText: "3. October" }).waitFor();
	await write(buttons, "One\n\nTwo\n");
	await buttons.keyboard.press("ControlOrMeta+a");
	await buttons.click("#list");
	assert.deepEqual(await lines(buttons), ["- One", "", "- Two", ""]);
	await buttons.context().close();

	// On paper the editor is its whole preview, also when a phone shows the text.
	const narrow = await open({ viewport: { width: 390, height: 700 } });
	await narrow.fill("#title", "A draft on paper");
	await write(narrow, parts + "\n\nThe last line.");
	await narrow.emulateMedia({ media: "print" });
	await narrow.evaluate(() => dispatchEvent(new Event("beforeprint")));
	const printed = await narrow.evaluate(() => {
		const paper = document.querySelector("#paper");
		const cut = [];
		for (let box = paper; box; box = box.parentElement)
			if (
				box.scrollHeight > box.clientHeight + 1 &&
				getComputedStyle(box).overflowY !== "visible"
			)
				cut.push(box.id || box.className || box.tagName);
		return {
			tall: paper.offsetHeight > 3000,
			source: document.querySelector("#source").checkVisibility(),
			cut,
		};
	});
	const words = (await narrow.locator("#paper").innerText()).replace(/\s+/g, " ");
	assert.match(words, /^A draft on paper Part 1 .* The last line\.$/);
	assert.deepEqual([printed.tall, printed.source, printed.cut], [true, false, []]);
	await narrow.context().close();

	assert.deepEqual(errors, []);
	console.log("Passed the preview, its print and the Markdown buttons.");
} finally {
	await browser.close();
	await f.mf.dispose();
}
