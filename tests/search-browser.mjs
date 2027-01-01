// The search panel under the header: typing, filters, layouts, keyboard, Back,
// phones, guests and failures, on the Studio pals fixture with more posts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { memberArticles } from "../packages/zudo-team-posts/dist/server.js";
import { signedIn, visualFixture } from "./visual/fixture.mjs";

const axe = readFileSync(
	createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
	"utf8",
);
const fixture = await visualFixture();
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const problems = [];
const origin = new URL(fixture.url).origin;

async function open(who, path, options = {}) {
	const settings = {
		reducedMotion: "reduce",
		locale: "en-US",
		viewport: { width: 1280, height: 720 },
		...options,
	};
	const context = who
		? await signedIn(browser, fixture.url, fixture.cookies[who], settings)
		: await browser.newContext(settings);
	// What "Back" on Android closes. Here it can only be asked for by hand.
	await context.addInitScript(() => {
		window.watchers = [];
		window.CloseWatcher = class extends CloseWatcher {
			constructor() {
				super();
				window.watchers.push(this);
			}
		};
	});
	const page = await context.newPage();
	page.setDefaultTimeout(5000);
	page.on("pageerror", (error) => problems.push(error.message));
	page.on("console", (message) => {
		if (/Content Security|Refused/i.test(message.text()))
			problems.push(message.text());
	});
	await page.goto(origin + path);
	return page;
}
const field = (page) => page.locator("header input[name=q]");
const panel = (page) => page.locator("[data-search-panel]");
const titles = (page) => panel(page).locator("[data-hits] h3").allInnerTexts();
const total = (page, text) =>
	panel(page).locator("[data-total]", { hasText: text }).waitFor();
const calm = (page) =>
	page.locator("[data-search-panel]:not([aria-busy])").waitFor();
const focused = (page) =>
	page.evaluate(() => {
		const node = document.activeElement;
		return node.getAttribute("aria-label") ?? node.textContent.trim();
	});
const covered = (page) =>
	page.evaluate(() => document.querySelector(".tp > main").inert);
const fits = async (page) =>
	assert.ok(
		await page.evaluate(
			() =>
				document.documentElement.scrollWidth <= innerWidth &&
				document.querySelector("[data-search-panel]").scrollWidth <=
					document.querySelector("[data-search-panel]").clientWidth,
		),
		"no sideways scrolling",
	);
const accessible = async (page) => {
	// The page's policy refuses added scripts, so axe runs in its own world.
	const client = await page.context().newCDPSession(page);
	const { frameTree } = await client.send("Page.getFrameTree");
	const { executionContextId: contextId } = await client.send(
		"Page.createIsolatedWorld",
		{ frameId: frameTree.frame.id, worldName: "axe" },
	);
	const { result } = await client.send("Runtime.evaluate", {
		contextId,
		expression:
			axe +
			";axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}).then(r=>JSON.stringify(r.violations.map(v=>v.id+' '+v.nodes.map(n=>n.target))))",
		awaitPromise: true,
		returnByValue: true,
	});
	assert.deepEqual(JSON.parse(result.value), []);
};

const tests = {
	async "typing, filters and layouts"() {
		const page = await open("admin", "/?view=feed");
		const requests = [];
		page.on("request", (request) => {
			if (request.url().includes("panel=1") && !request.url().includes("inbox"))
				requests.push(new URL(request.url()).searchParams.get("q"));
		});
		const length = await page.evaluate(() => history.length);
		const places = () =>
			page
				.locator(".tp > header :is(a, button)")
				.evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().x));
		const before = await places();
		await field(page).pressSequentially("harbour", { delay: 20 });
		await total(page, "posts");
		assert.deepEqual(requests, ["harbour"], "one request after the pause");
		assert.deepEqual(await places(), before, "the header's controls stay");
		assert.equal(await covered(page), true);
		await panel(page)
			.getByRole("heading", { name: "Results for “harbour”" })
			.waitFor();
		assert.ok((await panel(page).locator("mark").count()) > 0);
		await accessible(page);

		// The whole width under the header, with the page behind held still.
		const box = await panel(page).boundingBox();
		const header = await page.locator(".tp > header").boundingBox();
		assert.deepEqual([box.x, box.width], [0, 1280]);
		assert.equal(box.y, header.y + header.height);
		assert.equal(
			await page.evaluate(
				() => getComputedStyle(document.documentElement).overflowY,
			),
			"hidden",
		);

		// Filters answer at once and change neither address nor history.
		await field(page).fill("paging");
		await total(page, "60 posts");
		await panel(page).getByRole("button", { name: "AI agents" }).click();
		await panel(page).getByText("No posts match.").waitFor();
		await panel(page).getByRole("button", { name: "Clear filters" }).click();
		await total(page, "60 posts");
		assert.equal(await focused(page), "All");
		await panel(page).getByRole("button", { name: "Even" }).click();
		await total(page, "30 posts");
		assert.equal(
			await panel(page)
				.getByRole("button", { name: "Even" })
				.getAttribute("aria-pressed"),
			"true",
		);
		assert.match(await focused(page), /^Even/);
		await panel(page).getByRole("button", { name: "Any" }).click();
		await total(page, "60 posts");
		assert.equal((await titles(page))[0], "Paging 59");
		const order = panel(page).getByLabel("Sort results");
		assert.deepEqual(await order.locator("option").allInnerTexts(), [
			"Latest",
			"Oldest",
			"Most stars",
		]);
		await order.selectOption("oldest");
		await page.waitForFunction(
			() =>
				document.querySelector("[data-hits] h3")?.textContent === "Paging 0",
		);
		assert.equal(page.url(), origin + "/?view=feed");
		assert.equal(await page.evaluate(() => history.length), length);

		// One layout for the panel and the feed, kept on the device.
		await panel(page).getByRole("button", { name: "Cards" }).click();
		const columns = await panel(page)
			.locator("[data-hits]")
			.evaluate(
				(list) =>
					getComputedStyle(list).gridTemplateColumns.split(" ").length,
			);
		assert.equal(columns, 3);
		assert.equal(
			await page.locator(".tp").first().getAttribute("data-layout"),
			"cards",
		);
		await fits(page);
		await panel(page).getByRole("button", { name: "Close search" }).click();
		assert.equal(await panel(page).isVisible(), false);
		assert.equal(await covered(page), false);
		assert.equal(await focused(page), "Search posts");
		assert.equal(await field(page).inputValue(), "paging");
		await page
			.locator("main")
			.getByRole("button", { name: "Compact" })
			.click();
		await page.reload();
		await field(page).fill("harbour");
		await total(page, "posts");
		assert.equal(await panel(page).getAttribute("data-layout"), "list");
		assert.equal(page.url(), origin + "/?view=feed");

		// Blank closes; spaces alone are blank.
		await field(page).fill("\u3000 ");
		await panel(page).waitFor({ state: "hidden" });
		assert.equal(await page.evaluate(() => history.state.search), undefined);
	},

	async "late answers and composition"() {
		const page = await open("member", "/?view=feed");
		let release;
		const held = new Promise((done) => {
			release = done;
		});
		const asked = [];
		await page.route(/panel=1/, async (route) => {
			const q = new URL(route.request().url()).searchParams.get("q");
			asked.push(q);
			if (q === "harbour") await held;
			await route.continue().catch(() => {});
		});
		await field(page).fill("harbour");
		await panel(page).getByText("Searching…").waitFor();
		await field(page).fill("印刷");
		await total(page, "post");
		const shown = await titles(page);
		assert.ok(shown.length);
		release();
		await page.waitForTimeout(300);
		assert.deepEqual(await titles(page), shown);

		// Japanese input: nothing is searched before the composition ends.
		const client = await page.context().newCDPSession(page);
		await field(page).fill("");
		await panel(page).waitFor({ state: "hidden" });
		asked.length = 0;
		await field(page).focus();
		await client.send("Input.imeSetComposition", {
			text: "かわ",
			selectionStart: 2,
			selectionEnd: 2,
		});
		await page.waitForTimeout(350);
		assert.deepEqual(asked, []);
		assert.equal(await panel(page).isVisible(), false);
		await client.send("Input.insertText", { text: "川" });
		await total(page, "1 post");
		assert.deepEqual(asked, ["川"]);
	},

	async "results always answer the field"() {
		const page = await open("member", "/?view=feed");
		await field(page).fill("paging");
		await total(page, "60 posts");
		await page.route(/panel=1/, async (route) => {
			await new Promise((done) => setTimeout(done, 500));
			await route.continue().catch(() => {});
		});
		const busy = page.locator("[data-search-panel][aria-busy]");
		// A space while the answer is on its way changes nothing.
		await field(page).fill("harbour");
		await busy.waitFor();
		await field(page).press("Space");
		await calm(page);
		for (const title of await titles(page)) assert.doesNotMatch(title, /Paging/);
		// Neither does a letter typed and removed at once.
		await field(page).fill("paging");
		await busy.waitFor();
		await field(page).press("x");
		await field(page).press("Backspace");
		await total(page, "60 posts");
		assert.equal((await titles(page))[0], "Paging 59");
		// A filter keeps its answer, and takes words typed just before it.
		await panel(page).getByRole("button", { name: "Even" }).click();
		await field(page).press("Space");
		await total(page, "30 posts");
		await field(page).fill("paging 5");
		await panel(page).getByRole("button", { name: "Any" }).click();
		await panel(page)
			.getByRole("heading", { name: "Results for “paging 5”" })
			.waitFor();
		await total(page, "15 posts");
		// Back to the words on screen while others load.
		await field(page).fill("harbour");
		await panel(page)
			.getByRole("heading", { name: "Results for “harbour”" })
			.waitFor();
		await field(page).fill("paging 5");
		await panel(page)
			.getByRole("heading", { name: "Results for “paging 5”" })
			.waitFor();
		await calm(page);
		await total(page, "15 posts");
		assert.equal(await page.evaluate(() => history.state.search.q), "paging 5");
		// The next part of a list doesn't follow the start of another one.
		await field(page).fill("paging");
		await total(page, "60 posts");
		await page.locator("[data-order-hits]").selectOption("oldest");
		await busy.waitFor();
		await panel(page).getByRole("button", { name: "Show more" }).click();
		await calm(page);
		const oldest = await titles(page);
		assert.equal(oldest.length, 24);
		assert.equal(oldest[0], "Paging 0");
	},

	async "leaving while results load"() {
		const page = await open("admin", "/?view=feed");
		await page.getByRole("link", { name: "Starred" }).first().click();
		await page.locator("main").getByRole("heading", { level: 1, name: "Starred" }).waitFor();
		await page.route(/view=feed/, async (route) => {
			const wait = route.request().url().includes("panel=1") ? 300 : 900;
			await new Promise((done) => setTimeout(done, wait));
			await route.continue().catch(() => {});
		});
		await field(page).fill("paging");
		await page.locator("[data-search-panel][aria-busy]").waitFor();
		await page.goBack();
		await page.getByRole("heading", { level: 2, name: "Team feed" }).waitFor();
		await page.waitForTimeout(700);
		assert.equal(await panel(page).isVisible(), false);
		assert.equal(await page.evaluate(() => history.state?.search), undefined);
	},

	async "typing while Back restores, and the article already open"() {
		const page = await open("member", "/?view=starred");
		await field(page).fill("paging");
		await total(page, "60 posts");
		await panel(page).getByRole("button", { name: "Show more" }).click();
		await page.waitForFunction(
			() => document.querySelectorAll("[data-hits] li").length === 48,
		);
		await calm(page);
		await panel(page).getByRole("link", { name: "Paging 27", exact: true }).click();
		const heading = page.getByRole("heading", { level: 1, name: "Paging 27" });
		await heading.waitFor();
		let slow = false;
		await page.route(/panel=1/, async (route) => {
			if (slow) await new Promise((done) => setTimeout(done, 600));
			slow = true;
			await route.continue().catch(() => {});
		});
		await page.goBack();
		await total(page, "60 posts");
		await field(page).focus();
		await page.keyboard.press("End");
		await page.keyboard.type(" 27", { delay: 60 });
		await total(page, "1 post");
		assert.equal(await field(page).inputValue(), "paging 27");
		assert.equal(await focused(page), "Search posts");
		await page.unroute(/panel=1/);
		for (let i = 0; i < 2; i++) {
			await panel(page).getByRole("link", { name: "Paging 27", exact: true }).click();
			await heading.waitFor();
			await page.waitForTimeout(400);
			assert.equal(await panel(page).isVisible(), false);
			assert.equal(await covered(page), false);
			if (!i) {
				await field(page).fill("paging 27");
				await total(page, "1 post");
			}
		}
	},

	async "reading on while Back restores"() {
		const page = await open("member", "/?view=feed");
		await field(page).fill("paging");
		await total(page, "60 posts");
		const shown = (count) =>
			page.waitForFunction(
				(count) => document.querySelectorAll("[data-hits] li").length === count,
				count,
			);
		for (const count of [48, 60]) {
			await panel(page).getByRole("button", { name: "Show more" }).click();
			await shown(count);
		}
		const place = () => panel(page).evaluate((node) => node.scrollTop);
		let released = Promise.withResolvers();
		await page.route(/panel=1.*cursor|cursor.*panel=1/, async (route) => {
			await released.promise;
			await route.continue().catch(() => {});
		});
		const back = async (at) => {
			await panel(page).locator("[data-hits] h3 a").nth(at).click();
			await page.locator("main").getByRole("heading", { level: 1, name: /Paging/ }).waitFor();
			released = Promise.withResolvers();
			await page.goBack();
			await shown(24);
		};
		// The rest of the list comes, and doesn't take the visitor along.
		await back(-1);
		await page.mouse.move(640, 400);
		await page.mouse.wheel(0, 300);
		await page.waitForFunction(() => document.querySelector("[data-search-panel]").scrollTop === 300);
		released.resolve();
		await shown(60);
		await calm(page);
		assert.equal(await place(), 300);
		// Neither does it after "Show more" at the end of what is there.
		await back(0);
		await page.mouse.move(640, 400);
		await page.mouse.wheel(0, 9000);
		await page.waitForFunction(() => document.querySelector("[data-search-panel]").scrollTop > 900);
		const end = await place();
		await panel(page).getByRole("button", { name: "Show more" }).click();
		released.resolve();
		await shown(48);
		await calm(page);
		assert.equal(await place(), end);
		// The end of the swipe that goes back scrolls nothing.
		released.resolve();
		await panel(page).getByRole("button", { name: "Show more" }).click();
		await shown(60);
		await panel(page).locator("[data-hits] h3 a").last().scrollIntoViewIfNeeded();
		const left = await place();
		await back(-1);
		await page.mouse.move(640, 5);
		await page.mouse.wheel(0, 300);
		released.resolve();
		await shown(60);
		await page.waitForFunction(
			(left) => Math.abs(document.querySelector("[data-search-panel]").scrollTop - left) < 60,
			left,
		);
		// In a tall window, one can go on without scrolling.
		await page.setViewportSize({ width: 1280, height: 2600 });
		await back(-1);
		// Safari doesn't focus a button that is clicked.
		await panel(page)
			.getByRole("button", { name: "Show more" })
			.evaluate((button) => button.click());
		released.resolve();
		await shown(48);
		await calm(page);
		assert.equal(await place(), 0);
		await back(-1);
		await field(page).focus();
		await page.keyboard.press("ArrowDown");
		released.resolve();
		await shown(48);
		await calm(page);
		assert.equal(await focused(page), "Paging 59");
		assert.equal(await place(), 0);
		await page.context().close();
	},

	async "keyboard"() {
		const page = await open("admin", "/?view=drafts");
		await page.keyboard.press("/");
		assert.equal(await focused(page), "Search posts");
		assert.equal(await field(page).inputValue(), "");
		await page.keyboard.type("paging");
		await total(page, "60 posts");
		await page.keyboard.press("ArrowDown");
		assert.equal(await focused(page), "Paging 59");
		await page.keyboard.press("ArrowDown");
		assert.equal(await focused(page), "Paging 58");
		await page.keyboard.press("ArrowUp");
		await page.keyboard.press("ArrowUp");
		assert.equal(await focused(page), "Search posts");
		await page.keyboard.press("Tab");
		assert.equal(await focused(page), "Close search");
		await page.keyboard.press("Tab");
		assert.equal(await focused(page), "All");
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Shift+Tab");
		assert.equal(await focused(page), "Search posts");
		await page.keyboard.press("Escape");
		await panel(page).waitFor({ state: "hidden" });
		assert.equal(await focused(page), "Search posts");
		assert.equal(await field(page).inputValue(), "paging");
		await page.keyboard.press("ArrowDown");
		await total(page, "60 posts");
		// A dialog takes Escape first.
		await page.getByRole("button", { name: "Appearance", exact: true }).click();
		await page.keyboard.press("Escape");
		await page.locator("dialog[open]").waitFor({ state: "detached" });
		assert.equal(await panel(page).isVisible(), true);
		// Following a header link leaves the search behind.
		await page.getByRole("link", { name: "Images", exact: true }).click();
		await page
			.getByRole("heading", { name: "Images and AI companions" })
			.waitFor();
		assert.equal(await panel(page).isVisible(), false);
		await page.goBack();
		await page.getByRole("heading", { name: "My posts" }).waitFor();
		assert.equal(await panel(page).isVisible(), false);
		// Ctrl+K, and Enter for the shareable page.
		await page.locator("main h1").click();
		await page.keyboard.press("Control+k");
		await page.keyboard.type("harbour fold");
		await page.keyboard.press("Enter");
		await page
			.getByRole("heading", { level: 1, name: "Results for “harbour fold”" })
			.waitFor();
		assert.equal(new URL(page.url()).searchParams.get("q"), "harbour fold");
		await page.waitForTimeout(300);
		assert.equal(await panel(page).isVisible(), false);
		await page.getByRole("link", { name: "Clear search" }).click();
		await page.getByRole("heading", { level: 2, name: "Team feed" }).waitFor();
		assert.equal(await field(page).inputValue(), "");
		// On the way back the field says what the page searched for.
		const results = (q) =>
			page.getByRole("heading", { level: 1, name: `Results for “${q}”` });
		for (const q of ["harbour", "fold"]) {
			await field(page).fill(q);
			await page.keyboard.press("Enter");
			await results(q).waitFor();
		}
		await page.goBack();
		await results("harbour").waitFor();
		assert.equal(await field(page).inputValue(), "harbour");
		// What is typed while a page loads stays.
		await page.route(/q=fold$/, async (route) => {
			await new Promise((done) => setTimeout(done, 600));
			await route.continue().catch(() => {});
		});
		await page.goForward();
		await page.keyboard.type(" map");
		await results("fold").waitFor();
		assert.equal(await field(page).inputValue(), "harbour map");
	},

	async "the tools never cover the result that has the focus"() {
		for (const width of [1280, 390]) {
			const page = await open("admin", "/?view=feed", {
				viewport: { width, height: 720 },
			});
			if (width === 390) await page.locator("[data-search-open]").click();
			await field(page).fill("paging");
			await total(page, "60 posts");
			await panel(page).locator("[data-hits] h3 a").nth(20).focus();
			for (let stop = 0; stop < 30; stop++) {
				await page.keyboard.press("Shift+Tab");
				assert.ok(
					await page.evaluate(() => {
						const tools = document.querySelector(".search-tools");
						const { top } = document.activeElement.getBoundingClientRect();
						return (
							tools.contains(document.activeElement) ||
							top >= tools.getBoundingClientRect().bottom
						);
					}),
					`${await focused(page)} at ${width}`,
				);
			}
			// The tools stay in place, so that their focus moves nothing.
			assert.equal(
				await panel(page).evaluate((node) => {
					node.scrollTop = 900;
					for (const tool of node.querySelectorAll(
						".search-tools :is(button, select)",
					))
						tool.focus();
					return node.scrollTop;
				}),
				900,
			);
		}
	},

	async "clicking the exposed part of a result under the tools opens it"() {
		for (const width of [1280, 390]) {
			const page = await open("admin", "/?view=feed", {
				viewport: { width, height: 720 },
			});
			if (width === 390) await page.locator("[data-search-open]").click();
			await field(page).fill("paging");
			await total(page, "60 posts");
			const link = panel(page).getByRole("link", { name: "Paging 41", exact: true });
			const { x, y } = await link.evaluate((node) => {
				const panel = node.closest("[data-search-panel]");
				const edge = panel.querySelector(".search-tools").getBoundingClientRect().bottom;
				// Hide the first six pixels, leaving the next six available to click.
				panel.scrollTop += node.getBoundingClientRect().top - edge + 6;
				const { left, top, bottom } = node.getBoundingClientRect();
				const x = left + 6;
				const y = edge + 6;
				if (top >= edge || bottom <= y || !node.contains(document.elementFromPoint(x, y)))
					throw Error("Expected a partially covered result at the click point");
				return { x, y };
			});
			await page.mouse.click(x, y);
			await page.getByRole("heading", { level: 1, name: "Paging 41" }).waitFor();
			assert.equal(await panel(page).isVisible(), false);
		}
	},

	async "opening a result and Back"() {
		for (const [who, path, swapped] of [
			["admin", "/?view=starred", true],
			["admin", "/account", false],
			["admin", "/?view=post&id=" + fixture.posts.tide, true],
			["", "/public", true],
		]) {
			const page = await open(who, path);
			await field(page).fill("paging");
			await total(page, "60 posts");
			await panel(page).getByRole("button", { name: "Even" }).click();
			await total(page, "30 posts");
			await panel(page).getByRole("button", { name: "Show more" }).click();
			await page.waitForFunction(
				() => document.querySelectorAll("[data-hits] li").length === 30,
			);
			await calm(page);
			assert.equal(await focused(page), "Paging 10", "the first new result");
			const link = panel(page).getByRole("link", { name: "Paging 4", exact: true });
			await link.scrollIntoViewIfNeeded();
			const top = await panel(page).evaluate((node) => node.scrollTop);
			assert.ok(top > 100);
			const start = await page.evaluate(() => performance.timeOrigin);
			// Longer than the pause after which a scroll is remembered.
			await page.route(/view=post/, async (route) => {
				await new Promise((resolve) => setTimeout(resolve, 400));
				await route.continue();
			});
			await link.click();
			await page
				.getByRole("heading", { level: 1, name: "Paging 4" })
				.waitFor();
			assert.equal(await panel(page).isVisible(), false);
			assert.equal(await covered(page), false);
			assert.equal(
				(await page.evaluate(() => performance.timeOrigin)) === start,
				swapped,
				path,
			);
			if (swapped)
				await page
					.locator(".article-tools")
					.getByRole("link", { name: "Back" })
					.click();
			else await page.goBack();
			await page.waitForFunction(
				() =>
					document.querySelectorAll("[data-hits] li").length === 30 &&
					document.activeElement?.textContent === "Paging 4",
			);
			assert.equal(page.url(), origin + path);
			await total(page, "30 posts");
			assert.equal(await field(page).inputValue(), "paging");
			assert.equal(
				await panel(page)
					.getByRole("button", { name: "Even" })
					.getAttribute("aria-pressed"),
				"true",
			);
			assert.ok(
				Math.abs(
					(await panel(page).evaluate((node) => node.scrollTop)) - top,
				) < 2,
				path,
			);
			// The place is kept longer than the pause after which a scroll is remembered.
			await page.waitForTimeout(300);
			await page.reload();
			await page.waitForFunction(
				() => document.activeElement?.textContent === "Paging 4",
			);
			await calm(page);
			// Closed for good: going away and back does not open it again.
			await page.keyboard.press("Escape");
			await page.reload();
			await page.waitForTimeout(300);
			assert.equal(await panel(page).isVisible(), false);
			await page.context().close();
		}
	},

	async "Enter takes the filters along"() {
		for (const [who, path] of [
			["member", "/?view=feed"],
			["", "/public"],
		]) {
			const page = await open(who, path);
			await field(page).fill("paging");
			await total(page, "60 posts");
			await panel(page).getByRole("button", { name: "Even" }).click();
			await total(page, "30 posts");
			await panel(page).getByLabel("Sort results").selectOption("oldest");
			await panel(page).locator("[data-hits] h3").first().getByText("Paging 0").waitFor();
			await field(page).press("Enter");
			await page.locator("main").getByRole("link", { name: "Paging 0", exact: true }).waitFor();
			const { searchParams } = new URL(page.url());
			assert.deepEqual(
				["q", "kind", "topic", "sort"].map((name) => searchParams.get(name)),
				["paging", null, "Even", "oldest"],
				path,
			);
			// They belonged to that search only.
			await field(page).fill("harbour");
			await field(page).press("Enter");
			await page.waitForURL(/q=harbour/);
			assert.doesNotMatch(page.url(), /topic|sort/);
			await page.context().close();
		}
	},

	async "typing while the next page loads"() {
		const page = await open("member", "/?view=feed");
		let go;
		const held = new Promise((resolve) => {
			go = resolve;
		});
		await page.route(/view=starred/, async (route) => {
			await held;
			await route.continue();
		});
		await page.locator(".rail").getByRole("link", { name: "Starred" }).click();
		await page.keyboard.press("/");
		await page.keyboard.type("harbour");
		go();
		await page.locator("main").getByRole("heading", { level: 1, name: "Starred" }).waitFor();
		assert.equal(await field(page).inputValue(), "harbour");
		await total(page, "posts");
		await page.context().close();
	},

	async "Back while the keyboard is in the field"() {
		const page = await open("member", "/?view=feed");
		await field(page).fill("paging");
		await total(page, "60 posts");
		await panel(page).getByRole("link", { name: "Paging 59", exact: true }).click();
		await page.locator("main").getByRole("heading", { level: 1, name: "Paging 59" }).waitFor();
		await field(page).fill("harbour");
		await total(page, "posts");
		await page.goBack();
		await total(page, "60 posts");
		assert.equal(await field(page).inputValue(), "paging");
		// The page puts its own words into the field. Nobody typed them.
		for (const words of ["paging", "harbour"]) {
			await field(page).fill(words);
			await field(page).press("Enter");
			await page.locator("main").getByRole("heading", { name: `Results for “${words}”` }).waitFor();
		}
		await page.goBack();
		await page.locator("main").getByRole("heading", { name: "Results for “paging”" }).waitFor();
		assert.equal(await field(page).inputValue(), "paging");
		await page.waitForTimeout(400);
		assert.equal(await panel(page).isVisible(), false);
		await page.context().close();
	},

	async "typing before the script is there"() {
		const page = await open("member", "/?view=feed");
		let go;
		const held = new Promise((resolve) => {
			go = resolve;
		});
		await page.route(/asset=search/, async (route) => {
			await held;
			await route.continue();
		});
		await page.reload({ waitUntil: "commit" });
		await field(page).pressSequentially("harbour");
		go();
		await total(page, "posts");
		await page.context().close();
	},

	async "phones"() {
		for (const [who, path, userAgent] of [
			["member", "/?view=feed", "Mozilla/5.0 (Linux; Android 14; Phone) Chrome/145.0.0.0"],
			["", "/public"],
		]) {
			const page = await open(who, path, {
				viewport: { width: 390, height: 780 },
				hasTouch: true,
				userAgent,
			});
			assert.equal(await field(page).isVisible(), false);
			await page.locator("[data-search-open]").tap();
			assert.equal(await focused(page), "Search posts");
			const box = await field(page).boundingBox();
			assert.ok(box.width > 330, "the field spans the header");
			await panel(page).getByText("Type to search").waitFor();
			await page.keyboard.type("harbour");
			await total(page, "posts");
			await fits(page);
			await accessible(page);
			assert.equal(await page.locator("input[name=q]").count(), 1);
			await field(page).fill("");
			await panel(page).getByText("Type to search").waitFor();
			const keyboard = await page.context().newCDPSession(page);
			const compose = (text) =>
				keyboard.send("Input.imeSetComposition", {
					text,
					selectionStart: text.length,
					selectionEnd: text.length,
				});
			const heading = panel(page).locator("[data-heading]");
			// Some keyboards of Android compose every word. Elsewhere it can be Chinese in Latin letters.
			for (const text of userAgent ? ["かわ"] : ["かわ", "harb"]) {
				await compose(text);
				await page.waitForTimeout(350);
				assert.equal(await heading.innerText(), "Search posts");
				await compose("");
			}
			await compose("harb");
			if (userAgent) await total(page, "posts");
			// "Back" on Android ends the word too, and no search begins with it.
			const address = page.url();
			await page.evaluate(() => window.watchers.at(-1).requestClose());
			await page.waitForTimeout(350);
			assert.equal(await panel(page).isVisible(), false);
			assert.equal(await focused(page), "Search posts");
			assert.equal(page.url(), address);
			await page.locator("[data-search-open]").tap();
			await panel(page).getByRole("button", { name: "Close search" }).tap();
			assert.equal(await panel(page).isVisible(), false);
			assert.equal(await field(page).isVisible(), false);
			assert.equal(await focused(page), "Search posts");
			if (!who)
				assert.equal(
					await page.locator("[data-order-hits] option").count(),
					2,
					"guests cannot sort by stars",
				);
			await page.context().close();
		}
		const plain = await open("member", "/?view=feed", {
			viewport: { width: 390, height: 780 },
			javaScriptEnabled: false,
		});
		await plain.getByRole("link", { name: "Search posts" }).click();
		await plain.getByRole("heading", { name: "Search posts" }).waitFor();
	},

	async "failures"() {
		const page = await open("member", "/account");
		await field(page).fill("x".repeat(201));
		await panel(page).getByText("Shorten the search to 200").waitFor();
		let answer = { status: 503, body: "" };
		await page.route(/panel=1/, (route) =>
			answer ? route.fulfill(answer) : route.continue(),
		);
		await field(page).fill("harbour");
		const retry = panel(page).getByRole("button", { name: "Retry" });
		await retry.waitFor();
		answer = undefined;
		await retry.click();
		await total(page, "posts");
		// The rest of a list may fail without losing the start.
		await field(page).fill("paging");
		await total(page, "60 posts");
		answer = { status: 503, body: "" };
		await panel(page).getByRole("button", { name: "Show more" }).click();
		await retry.waitFor();
		assert.equal((await titles(page)).length, 24);
		answer = undefined;
		await retry.click();
		await page.waitForFunction(
			() => document.querySelectorAll("[data-hits] li").length === 48,
		);
		await page.context().clearCookies();
		await field(page).fill("fold");
		const again = panel(page).getByRole("link", { name: "Sign in" });
		await again.waitFor();
		assert.equal(await again.getAttribute("href"), "/account?back=%2Faccount");
		assert.equal((await titles(page)).length, 0);
		// After signing in, Back repeats the search, also if it was the page's first.
		const late = await open("member", "/?view=feed");
		const cookies = await late.context().cookies();
		await late.context().clearCookies();
		await field(late).fill("fold");
		await panel(late).getByRole("link", { name: "Sign in" }).click();
		await late.waitForURL(/account/);
		await late.context().addCookies(cookies);
		await late.goBack();
		await total(late, "post");
		assert.ok((await titles(late)).length);
	},

	async "unsaved writing survives opening a result"() {
		const page = await open("admin", "/?view=write");
		// The editor keeps its own keys.
		await page.locator(".cm-content").click();
		await page.keyboard.type("/ kept while searching");
		assert.equal(await field(page).inputValue(), "");
		await field(page).fill("harbour");
		await total(page, "posts");
		await panel(page).locator("[data-hits] h3 a").first().click();
		await page.waitForURL(/view=post/);
		// The text was backed up before the editor closed, so Back shows it again.
		await page.goBack();
		await page.locator(".cm-content", { hasText: "kept while searching" }).waitFor();
		assert.match(page.url(), /view=write&id=/);
		// Without a connection it stays on the device, and the editor offers it again.
		await page.goto(origin + "/?view=write");
		await page.route(/action=sync/, (route) => route.abort());
		await page.locator(".cm-content").click();
		await page.keyboard.type("only kept here");
		await field(page).fill("harbour");
		await total(page, "posts");
		page.once("dialog", (question) => question.accept());
		await panel(page).locator("[data-hits] h3 a").first().click();
		await page.waitForURL(/view=post/);
		await page.goto(origin + "/?view=write");
		await page.locator("dialog#choices[open]").waitFor();
	},
};

try {
	const env = await fixture.mf.getBindings();
	const api = memberArticles(
		env,
		new Request(origin, {
			method: "POST",
			headers: { origin, cookie: fixture.cookies.admin },
		}),
	);
	for (let i = 0; i < 60; i++)
		await api.save(
			{
				title: "Paging " + i,
				summary: "Synthetic",
				body: "Text",
				topic: i % 2 ? "Odd" : "Even",
			},
			{ expected: 0, key: crypto.randomUUID(), publish: true },
		);
	const only = process.argv[2];
	const failed = [];
	for (const [name, run] of Object.entries(tests)) {
		if (only && !name.includes(only)) continue;
		try {
			await run();
			console.log("ok " + name);
		} catch (error) {
			failed.push(name);
			console.error("not ok " + name, error);
		}
		for (const context of browser.contexts()) await context.close();
	}
	assert.deepEqual(failed, []);
	assert.deepEqual(problems, []);
	console.log("Search panel passed");
} finally {
	await browser.close();
	await Promise.all([fixture.mf.dispose(), fixture.gate.dispose()]);
}
