import {
	memberArticles,
	simulateNext,
	FakeNotifications,
} from "../packages/zudo-team-posts/dist/server.js";
import { chromium } from "playwright";
import { worker, migrate, seed } from "../scripts/local.mjs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const mf = await worker();
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
try {
	await migrate(await mf.getD1Database("DB"));
	const token = await seed(mf, "Yuki Mori");
	const url = String(await mf.ready);
	const ctx = await browser.newContext({
		reducedMotion: "reduce",
		locale: "en-US",
	});
	await ctx.addCookies([
		{
			name: token.split("=")[0],
			value: token.slice(token.indexOf("=") + 1),
			url,
			httpOnly: true,
		},
	]);
	const page = await ctx.newPage();
	page.setDefaultTimeout(4000);
	await page.goto(url + "account");
	await page.getByText("Team settings").click();
	await page.getByText("Slack notifications").click();
	const ref = process.env.S1_REFERENCE
		? await browser.newPage({ locale: "en-US", reducedMotion: "reduce" })
		: null;
	if (ref) {
		await ref.route(/^https?:/, (route) => route.abort());
		await ref.route("http://127.0.0.1/reference", (route) =>
			route.fulfill({
				path: resolve(process.env.S1_REFERENCE),
				contentType: "text/html",
			}),
		);
		await ref.goto("http://127.0.0.1/reference");
		for (const a of ["settings", "slack"])
			await ref
				.locator('[data-a="' + a + '"]')
				.first()
				.evaluate((el) => el.click());
	}
	for (const colorScheme of ["light", "dark"])
		for (const width of [
			360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281, 1440,
		]) {
			for (const target of [page, ref].filter(Boolean)) {
				await target.emulateMedia({ colorScheme });
				await target.setViewportSize({ width, height: 900 });
				await target.evaluate(async () => {
					await document.fonts.ready;
					window.scrollTo(0, 0);
				});
				await target.screenshot({
					path: `dist/evidence/s1-${target === page ? "actual" : "reference"}-${width}-${colorScheme}.png`,
					fullPage: true,
				});
				if (target === page)
					assert.ok(
						await page.evaluate(
							() =>
								document.documentElement.scrollWidth <= innerWidth &&
								Array.from(document.querySelectorAll("select,button")).every(
									(el) => el.getBoundingClientRect().right <= innerWidth,
								),
						),
					);
			}
		}
	await page.selectOption("[name=excerpt]", "80");
	await page.selectOption("[name=authors]", "human");
	await page.getByText("Refresh preview").press("Enter");
	await page.waitForLoadState("load");
	assert.equal(await page.inputValue("[name=excerpt]"), "80");
	await page.getByText("Enable simulation").click();
	await page.getByRole("alert").waitFor();
	await page.screenshot({ path: "dist/evidence/s1-error.png", fullPage: true });
	await page.getByText("Reload settings").click();
	await page.check("[name=ack]");
	await page.getByText("Enable simulation").click();
	await page.getByText("Simulation enabled").waitFor();
	const env = await mf.getBindings();
	const api = memberArticles(
		env,
		new Request(url, {
			method: "POST",
			headers: { cookie: token, origin: new URL(url).origin },
		}),
	);
	await api.save(
		{ title: "Synthetic", body: "日本語" },
		{ expected: 0, key: "preview", publish: true },
	);
	await simulateNext(env, new FakeNotifications([{ outcome: "unknown" }]));
	await page.reload();
	await page.getByText(/Revision .*unknown/).waitFor();
	for (const width of [360, 1440])
		for (const colorScheme of ["light", "dark"]) {
			await page.emulateMedia({ colorScheme });
			await page.setViewportSize({ width, height: 900 });
			await page.screenshot({
				path: `dist/evidence/s1-history-${width}-${colorScheme}.png`,
				fullPage: true,
			});
		}
	await page.getByText("Disable", { exact: true }).click();
	await page.getByText("Off", { exact: true }).waitFor();
} finally {
	await browser.close();
	await mf.dispose();
}
