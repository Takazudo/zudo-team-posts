import { placeholderContrast } from "./placeholder.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
try {
	const p = await browser.newPage({
		locale: "en-US",
		viewport: { width: 1440, height: 900 },
	});
	const errors = [];
	p.on("pageerror", (error) => errors.push(error.message));
	await p.route("http://studio.test/**", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (!/^\/[a-zA-Z0-9_./-]+$/.test(path) || path.includes(".."))
			return route.abort();
		const body = await readFile("dist/catalog" + path).catch(() => null);
		if (!body) return route.fulfill({ status: 404 });
		const contentType = {
			html: "text/html; charset=utf-8",
			css: "text/css",
			js: "text/javascript",
			svg: "image/svg+xml",
			woff2: "font/woff2",
		}[path.split(".").pop()];
		return route.fulfill({ body, contentType });
	});
	p.setDefaultTimeout(8000);
	async function show(name) {
		await p.goto("http://studio.test/studio-" + name + ".html");
		await p.waitForSelector(".tp");
		await p.evaluate(() => document.fonts.ready);
	}
	await show("Feed");
	assert.equal(
		await p.locator("header .primary").getAttribute("href"),
		"/?view=write",
	);
	await p.click("header [data-action=appearance]");
	const choices = await p
		.locator("[data-pack]")
		.evaluateAll((xs) => xs.map((x) => x.dataset.pack));
	assert.equal(choices.length, 33);
	assert.equal(choices[0], "graphite");
	assert.ok(!choices.includes("classic"));
	for (const pack of choices) {
		await p.click('[data-pack="' + pack + '"]');
		await p.waitForFunction(
			(pack) => document.documentElement.dataset.themePack === pack,
			pack,
		);
		for (const mode of ["light", "dark"]) {
			await p.selectOption("[data-mode]", mode);
			const [bg, ink, scheme, token] = await p.locator(".tp").evaluate((el) => {
				const c = getComputedStyle(el);
				return [
					c.backgroundColor,
					c.color,
					c.colorScheme,
					c.getPropertyValue("--zd-bg"),
				];
			});
			const ratio = await p
				.locator('header input[name="q"]')
				.evaluate(placeholderContrast);
			assert.ok(ratio >= 4.5, `Search posts ${pack} ${mode}: ${ratio}:1`);
			assert.equal(scheme, mode);
			// Each sample shows the pack's own colors for the current mode.
			const [sample, page] = await p
				.locator('[data-pack="' + pack + '"] span')
				.evaluate((el) => {
					const ctx = document
						.createElement("canvas")
						.getContext("2d", { willReadFrequently: true });
					return [el, el.closest(".tp")].map((node) => {
						ctx.fillStyle = getComputedStyle(node).backgroundColor;
						ctx.fillRect(0, 0, 1, 1);
						return Array.from(ctx.getImageData(0, 0, 1, 1).data);
					});
				});
			assert.deepEqual(sample, page, `Sample ${pack} ${mode}`);
			assert.notEqual(bg, ink);
			if (pack !== "graphite") assert.ok(token, pack);
		}
	}
	console.log("66 pass");
	await p.selectOption("[data-mode]", "system");
	for (const colorScheme of ["light", "dark", "light"]) {
		await p.emulateMedia({ colorScheme });
		await p.waitForFunction(
			(c) => document.documentElement.style.colorScheme === c,
			colorScheme,
		);
	}
	console.log("System pass");
	await p.click("[data-pack=graphite]");
	await p.keyboard.press("Escape");
	await show("Owner");
	await p.click("[data-action=preview]");
	assert.equal(await p.locator("[data-collections] .box:visible").count(), 2);
	assert.equal(await p.locator("[data-action=create]").isVisible(), false);
	await p.click("[data-action=preview]");
	await p.click("[data-action=list]");
	assert.equal(await p.locator(".tp").getAttribute("data-layout"), "list");
	await p.click("[data-action=blog]");
	await p.click("[data-action=create]");
	await p.fill("[data-create] input[name=name]", "工程 <draft>");
	await p.click("[data-create] button[type=submit]");
	assert.equal(await p.locator("[data-total]").innerText(), "4");
	assert.ok(await p.getByText("工程 <draft>").isVisible());
	await p.click("[data-action=edit]");
	await p.fill("[data-edit] input[name=name]", "Yuki Test");
	await p.click("[data-edit] button[type=submit]");
	assert.equal(await p.locator("[data-name]").textContent(), "Yuki Test");
	const share = p.locator("[data-share]").first();
	await share.check();
	assert.ok(await share.isChecked());
	await show("Restricted");
	assert.doesNotMatch(await p.content(), /Slack notifications|settings\/slack/);
	await show("Pagination");
	await p.selectOption("[data-sort]", { index: 1 });
	assert.equal(
		await p.locator("article:visible h3 a").first().getAttribute("href"),
		"/posts/24",
	);
	await p.click("[data-action=next]");
	assert.equal(
		await p.locator("article:visible h3 a").first().getAttribute("href"),
		"/posts/14",
	);
	await p.reload();
	const sort = p.locator("[data-sort]");
	const firstPost = () =>
		p.locator("article:visible h3 a").first().getAttribute("href");
	assert.equal(await sort.inputValue(), "oldest");
	assert.equal(await firstPost(), "/posts/24");
	await p.click("[data-action=next]");
	assert.equal(await firstPost(), "/posts/14");
	await sort.selectOption("stars");
	assert.equal(await firstPost(), "/posts/1");
	await p.reload();
	assert.equal(await sort.inputValue(), "stars");
	await p.click("[data-action=next]");
	assert.equal(await firstPost(), "/posts/18");
	await p.evaluate(() => localStorage.setItem("tp.story.sort", "unknown"));
	await p.reload();
	assert.equal(await sort.inputValue(), "latest");
	assert.equal(await firstPost(), "/posts/1");
	await show("Teammate");
	assert.doesNotMatch(
		await p.content(),
		/Read later|data-share|Slack notifications|MCP · 2 posts/,
	);
	for (const name of [
		"Feed",
		"Article",
		"Personal",
		"Owner",
		"Settings",
		"Long",
		"Disabled",
		"Empty",
		"Error",
		"Unnamed",
	]) {
		await show(name);
		for (const width of [
			360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281, 1440,
		]) {
			await p.setViewportSize({ width, height: 900 });
			const extra = await p.evaluate(
				() => document.documentElement.scrollWidth - innerWidth,
			);
			assert.equal(extra, 0, name + " at " + width);
			if (name === "Article") {
				assert.equal(await p.locator("aside").isVisible(), width >= 1280);
				assert.equal(
					await p.locator(".reading details").isVisible(),
					width < 1280,
				);
				const rect = await p.locator(".reading h1").boundingBox();
				const body = await p.locator(".reading").boundingBox();
				assert.equal(rect.width, body.width);
				if ([1023, 1024, 1025].includes(width))
					assert.equal(Math.round(rect.height), 49);
			}
		}
	}
	console.log("sizes pass");
	await show("Feed");
	const reaction = p.locator("[data-reaction=star]").first();
	await reaction.click();
	assert.equal(await reaction.textContent(), "15");
	assert.equal(await reaction.getAttribute("aria-pressed"), "true");
	const portraits = await p
		.locator(".credit")
		.first()
		.locator(".portrait")
		.evaluateAll((nodes) =>
			nodes.map((node) => node.getBoundingClientRect().toJSON()),
		);
	assert.equal(portraits[0].width, 32);
	assert.equal(portraits[1].width, 22);
	assert.ok(portraits[0].right > portraits[1].left);
	await p.click("[data-action=compact]:visible");
	await p.keyboard.press("Tab");
	assert.equal(await p.locator(".rail a span").first().isVisible(), true);
	await p.click("[data-action=sidebar]");
	await p.click("[data-action=sidebar]");
	assert.ok(await p.locator(".tp.icons").count());
	await p.click("[data-filter=agent]");
	assert.equal(await p.locator("article:visible").count(), 2);
	for (const action of ["list", "cards", "blog"])
		await p.click("[data-action=" + action + "]");
	await p.setViewportSize({ width: 390, height: 900 });
	await p.click("[data-action=open]");
	assert.ok(await p.locator("dialog:modal").count());
	await p.keyboard.press("Escape");
	assert.equal(
		await p.evaluate(() => document.activeElement.dataset.action),
		"open",
	);
	await show("Article");
	assert.equal(
		await p
			.getByRole("link", { name: "Edit", exact: true })
			.getAttribute("href"),
		"/?view=write&id=1",
	);
	await p.click("summary");
	await p.click('details a[href="#section-3"]');
	assert.equal(await p.locator("details[open]").count(), 0);
	await p.setViewportSize({ width: 1440, height: 900 });
	await p.evaluate(() => scrollTo(0, 500));
	const y = () =>
		p.locator("#section-3").evaluate((el) => el.getBoundingClientRect().top);
	const initial = await y();
	await p.click("[data-action=outline]");
	await p.click("[data-action=outline]");
	assert.ok(Math.abs((await y()) - initial) < 3);
	await show("Personal");
	await p.check("[data-pref=vim]");
	assert.deepEqual(
		await p.evaluate(() => [
			localStorage.getItem("team-posts:story:vim"),
			localStorage.getItem("tp.story.vim"),
		]),
		["on", null],
	);
	await p.reload();
	assert.ok(await p.isChecked("[data-pref=vim]"));
	await p.setInputFiles("[data-icon=patch]", {
		name: "bad.txt",
		mimeType: "text/plain",
		buffer: Buffer.from("test"),
	});
	assert.match(await p.textContent("[data-notice]"), /PNG/);
	await p.click("header [data-action=appearance]");
	await p.route("**/washi/pack.css", (r) => r.abort());
	await p.click("[data-pack=washi]");
	await p.waitForSelector("[data-theme] output:not(:empty)");
	assert.equal(await p.getAttribute("html", "data-theme-pack"), "graphite");
	await p.route("**/academia/pack.css", async (r) => {
		await new Promise((done) => setTimeout(done, 180));
		await r.fallback();
	});
	await p.click("[data-pack=academia]");
	await p.click("[data-pack=graphite]");
	await p.waitForTimeout(250);
	assert.equal(await p.getAttribute("html", "data-theme-pack"), "graphite");
	// Saved before Classic left the list: Graphite, with the chosen color mode.
	await p.evaluate(() =>
		localStorage.setItem("tp.appearance.v1", "classic:dark"),
	);
	await p.reload();
	assert.deepEqual(
		await p.evaluate(() => [
			document.documentElement.dataset.themePack,
			document.documentElement.style.colorScheme,
			document.querySelector("[data-mode]").value,
			document.querySelectorAll("link[data-active-pack]").length,
			getComputedStyle(document.querySelector(".tp")).backgroundColor,
		]),
		["graphite", "dark", "dark", 0, "rgb(36, 38, 41)"],
	);
	await p.route("**/*.woff2", (r) => r.abort());
	await p.reload();
	await p.evaluate(() => document.fonts.ready);
	assert.ok(await p.locator("h1").isVisible());
	await p.addInitScript(() =>
		Object.defineProperty(window, "localStorage", {
			get() {
				throw Error("no storage");
			},
		}),
	);
	await show("Feed");
	await p.click("header [data-action=appearance]");
	await p.click("[data-pack=matcha]");
	await p.waitForFunction(
		() => document.documentElement.dataset.themePack === "matcha",
	);
	assert.deepEqual(errors, []);
} finally {
	await browser.close();
}
