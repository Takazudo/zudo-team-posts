import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

// Build both checkouts with the pinned tools. From the candidate root, set
// TEAM_POSTS_BASE to the built baseline root and run this file with --baseline.
// Run again without the flag against the current build, using the same Chromium.
const base = process.argv.includes("--baseline");
if (base)
	assert.ok(
		process.env.TEAM_POSTS_BASE,
		"Set TEAM_POSTS_BASE to a built baseline checkout",
	);
const directory = resolve("dist/evidence/pub", base ? "before" : "after");
mkdirSync(directory, { recursive: true });
const fixture = readFileSync("scripts/studio/zudo-team-posts-slack.png");
if (base) process.chdir(process.env.TEAM_POSTS_BASE);
const { worker, migrate, seed } = await import(resolve("scripts/local.mjs"));
const { memberArticles, memberMedia } = await import(
	resolve("packages/zudo-team-posts/dist/server.js")
);
const mf = await worker();
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const measures = [];
try {
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const url = await mf.ready;
	const token = await seed(mf, "Yuki Mori");
	const request = new Request(url, {
		method: "POST",
		headers: { origin: url.origin, cookie: token },
	});
	const env = await mf.getBindings();
	const api = memberArticles(env, request);
	const asset = await memberMedia(env, request).upload(
		new File([fixture], "logo.png", { type: "image/png" }),
		"Private label",
		"Work",
	);
	const title = "Studio journal · 制作日誌";
	const item = await api.save(
		{
			title,
			summary: "Behind the scenes at our studio. 今週のハイライトです。",
			body:
				"## Updates · 近況\nOur new studio mark is here. 新しいマークを紹介します。\n![Studio mark](asset:" +
				asset +
				")",
			topic: "News",
		},
		{ expected: 0, key: "studio", publish: true },
	);
	const context = await browser.newContext({
		javaScriptEnabled: false,
		reducedMotion: "reduce",
	});
	await context.addCookies([
		{
			name: token.split("=")[0],
			value: token.slice(token.indexOf("=") + 1),
			url: String(url),
			httpOnly: true,
		},
	]);
	const page = await context.newPage();
	const widths = [
		390, 519, 520, 521, 689, 690, 691, 739, 740, 741, 1023, 1024, 1025, 1139,
		1140, 1141, 1279, 1280, 1281, 1440,
	];
	async function capture(view, tag, sizes = widths) {
		for (const colorScheme of ["light", "dark"]) {
			await view.emulateMedia({ colorScheme });
			for (const width of sizes) {
				await view.setViewportSize({ width, height: 900 });
				await view.evaluate(() => document.fonts.ready);
				const metrics = await view.evaluate(() => {
					const bounds = (node) => {
						const { x, y, width, height } = node.getBoundingClientRect();
						const {
							color,
							backgroundColor,
							fontFamily,
							fontSize,
							lineHeight,
							display,
							gap,
							padding,
						} = getComputedStyle(node);
						return {
							x,
							y,
							width,
							height,
							color,
							backgroundColor,
							fontFamily,
							fontSize,
							lineHeight,
							display,
							gap,
							padding,
							tag: node.tagName,
							classes: node.className,
						};
					};
					return {
						overflow: document.documentElement.scrollWidth - innerWidth,
						headings: [...document.querySelectorAll("main h1,main h2")].map(
							(el) => el.textContent,
						),
						nodes: [
							...document.querySelectorAll(
								".tp,main,main h1,main article,main .box,main .line,main img,main button,main a,main p",
							),
						].map(bounds),
						images: [...document.querySelectorAll("main img")].map((el) => [
							el.alt,
							el.naturalWidth,
						]),
					};
				});
				measures.push({ tag, width, colorScheme, ...metrics });
				if (
					[390, 1440].includes(width) ||
					tag === "team" ||
					tag.startsWith("guest")
				)
					await view.screenshot({
						path: `${directory}/${tag}-${colorScheme}-${width}.png`,
						fullPage: true,
						animations: "disabled",
					});
				assert.equal(metrics.overflow, 0, `${tag} ${width}`);
				for (const [alt, naturalWidth] of metrics.images)
					assert.ok(naturalWidth, alt);
			}
		}
	}
	for (const [tag, path] of [
		["team", "?view=team"],
		["feed", "?view=feed"],
		["article", `?view=post&id=${item.id}`],
	]) {
		assert.equal((await page.goto(new URL(path, url).href)).status(), 200);
		await capture(page, tag);
	}
	if (!base) {
		const guest = await browser.newPage({
			javaScriptEnabled: false,
			reducedMotion: "reduce",
		});
		const openGuest = async (path, status = 200) =>
			assert.equal(
				(status === 200
					? await guest.goto(new URL(path, url).href)
					: await guest.request.get(new URL(path, url).href)
				).status(),
				status,
				path,
			);
		async function keyboard(view, target, key = "Enter") {
			const control = view.locator(target);
			await control.waitFor({ timeout: 3000 });
			for (let i = 0; i < 60; i++) {
				if (await control.evaluate((el) => el === document.activeElement)) {
					if (key === "Space") await view.keyboard.press(key);
					else {
						await Promise.all([
							view.waitForEvent("framenavigated", { timeout: 5000 }),
							view.keyboard.press(key),
						]);
						await view.waitForLoadState("load");
					}
					return;
				}
				await view.keyboard.press("Tab");
			}
			assert.fail(`No keyboard focus on ${target}`);
		}
		const engage = (selector, key) => keyboard(page, selector, key);
		const check = 'input[name="ack"]';
		const approve = 'button[value="approve"]';
		const review = 'a[href*="&review="]';
		const small = [390, 1440];
		const narrow = async (view) => {
			await view.emulateMedia({ colorScheme: "light" });
			await view.setViewportSize({ width: 390, height: 900 });
		};
		await narrow(page);
		await page.goto(new URL("?view=team", url).href);
		await engage('a[href="/?view=public"]');
		await capture(page, "disabled");
		await narrow(page);
		await openGuest("/public", 404);
		await engage(check, "Space");
		await engage('button[value="enable"]');
		await capture(page, "enabled");
		await openGuest("/public");
		assert.match(
			await guest.locator("main").innerText(),
			/No public articles yet/,
		);
		await capture(guest, "empty", small);
		await engage(review);
		await capture(page, "review");
		await narrow(page);
		await engage('form a[href="/?view=public"]');
		await capture(page, "cancel", small);
		await openGuest("/public");
		assert.match(
			await guest.locator("main").innerText(),
			/No public articles yet/,
		);
		await engage(review);
		const stale = await context.newPage();
		await stale.goto(page.url());
		await narrow(stale);
		await engage(check, "Space");
		await engage(approve);
		await capture(page, "approved");
		await keyboard(stale, check, "Space");
		await keyboard(stale, approve);
		await capture(stale, "error", small);
		assert.ok(
			await stale
				.locator("[role=alert]")
				.evaluate((el) => el === document.activeElement),
		);
		await openGuest("/public");
		assert.equal(await guest.locator("main a").innerText(), title);
		await capture(guest, "guest-list");
		await narrow(guest);
		await keyboard(guest, 'main a[href^="/public/articles/"]');
		const permanent = guest.url();
		assert.equal(await guest.locator("main h1").innerText(), title);
		const image = await guest
			.locator('main img[alt="Studio mark"]')
			.getAttribute("src");
		assert.ok(image.startsWith("/public/images/"));
		assert.doesNotMatch(
			await guest.content(),
			/Private label|Yuki Mori|view=|History|collection/,
		);
		await capture(guest, "guest-article");
		await engage('button[value="revoke"]');
		await openGuest(permanent, 404);
		await openGuest(image, 404);
		await openGuest("/public");
		assert.match(
			await guest.locator("main").innerText(),
			/No public articles yet/,
		);
		await engage('button[value="disable"]');
		await openGuest("/public", 404);
	}
} finally {
	writeFileSync(`${directory}/metrics.json`, JSON.stringify(measures, null, 2));
	console.log("Measured views", measures.length);
	await browser.close();
	await mf.dispose();
}
