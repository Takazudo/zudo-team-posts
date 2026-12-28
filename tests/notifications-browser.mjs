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
	await page
		.getByRole("navigation", { name: "Team", exact: true })
		.getByRole("link", { name: "Team settings" })
		.click();

	const team = url + "?view=team";
	const control = page.getByRole("switch", { name: "Show AI names and icons" });
	const state = (checked) =>
		page
			.getByRole("switch", { name: "Show AI names and icons", checked })
			.waitFor();
	await state(false);
	const stale = await ctx.newPage();
	await stale.goto(team);
	await control.press("Space");
	await state(true);
	await page.reload();
	await state(true);
	assert.ok(await page.locator('a[href*="#companions"]').count());
	const conflict = stale.waitForResponse((res) => res.status() === 409);
	await stale.getByRole("switch", { name: "Show AI names and icons" }).click();
	await conflict;
	await stale.getByRole("link", { name: "Reload settings" }).click();
	await stale.getByRole("switch", { checked: true }).waitFor();
	await stale.close();
	await control.click();
	await state(false);
	assert.equal(await page.locator('a[href*="#companions"]').count(), 0);
	await page.reload();
	await state(false);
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
		await ref
			.locator('[data-a="settings"]')
			.first()
			.evaluate((el) => el.click());
	}
	for (const screen of ["team", "slack"]) {
		if (screen === "slack") {
			await page
				.getByRole("link", { name: "Configure Slack notifications" })
				.press("Enter");
			await page.waitForURL("**/?view=slack");
			if (ref)
				await ref
					.locator('[data-a="slack"]')
					.first()
					.evaluate((el) => el.click());
		}
		for (const colorScheme of ["light", "dark"])
			for (const width of [
				360, 390, 520, 521, 768, 1023, 1024, 1025, 1279, 1280, 1281, 1440,
			]) {
				for (const target of [page, ref].filter(Boolean)) {
					await target.emulateMedia({ colorScheme });
					await target.setViewportSize({ width, height: 900 });
					await target.evaluate(async () => {
						await document.fonts.ready;
						window.scrollTo(0, 0);
					});
					await target.screenshot({
						path: `dist/evidence/s1-${screen}-${target === page ? "actual" : "reference"}-${width}-${colorScheme}.png`,
						fullPage: true,
					});
					if (target === page)
						assert.ok(
							await page.evaluate(
								() =>
									document.documentElement.scrollWidth <= innerWidth &&
									Array.from(
										document.querySelectorAll(
											".notifications select,.notifications button,.notifications a",
										),
									).every(
										(el) => el.getBoundingClientRect().right <= innerWidth,
									),
							),
						);
				}
			}
	}
	await page.setViewportSize({ width: 390, height: 900 });
	const menu = page.getByRole("button", { name: "Open navigation" });
	await menu.press("Enter");
	await page
		.getByRole("dialog")
		.getByRole("link", { name: "Team settings" })
		.waitFor();
	await page.screenshot({ path: "dist/evidence/s1-drawer.png" });
	await page.keyboard.press("Escape");
	await page.waitForFunction(() =>
		document.activeElement?.hasAttribute("data-menu"),
	);
	const toggle = page.locator("[name=enabled]");
	assert.equal(await toggle.isChecked(), false);
	const env = await mf.getBindings();
	const api = memberArticles(
		env,
		new Request(url, {
			method: "POST",
			headers: { cookie: token, origin: new URL(url).origin },
		}),
	);

	const settingsURL = new URL("/?view=slack", url).href;
	const version = page.locator("input[name=version]");
	// Use the server-rendered policy version as the completion barrier. Waiting
	// only for "load" can attach to the previous same-URL document.
	async function submitSettings(label, status, key) {
		const button = page.getByRole("button", { name: label, exact: true });
		const before = Number(await version.inputValue());
		const documentStart = await page.evaluate(() => performance.timeOrigin);
		const [response] = await Promise.all([
			page.waitForResponse(
				(response) =>
					response.request().method() === "POST" &&
					response.url() === settingsURL,
			),
			key ? button.press(key) : button.click(),
		]);
		assert.equal(response.status(), status, label);
		if (status === 303) {
			await page.waitForFunction(
				(expected) => {
					const input = document.querySelector("input[name=version]");
					return (
						input?.value === expected && document.readyState === "complete"
					);
				},
				String(before + 1),
			);
		} else {
			// Preview/validation navigate without advancing the policy version.
			await page.waitForFunction(
				(start) =>
					performance.timeOrigin !== start &&
					document.readyState === "complete",
				documentStart,
			);
		}
	}

	async function verifyOff(key, expectedRows) {
		// Explicit fresh GET: never reload a same-URL POST history entry.
		assert.equal((await page.goto(settingsURL)).status(), 200);
		assert.equal(await toggle.isChecked(), false);
		assert.equal(
			await page.inputValue("[name=destination]"),
			"fixture-updates",
		);
		assert.equal(await page.inputValue("[name=authors]"), "human");
		assert.equal(await page.inputValue("[name=excerpt]"), "80");
		await api.save(
			{ title: key, body: "No notifications" },
			{ expected: 0, key, publish: true },
		);
		assert.equal(
			await env.DB.prepare("SELECT count(*) n FROM tp_outbox").first("n"),
			expectedRows,
		);
		const sink = new FakeNotifications([]);
		assert.equal(await simulateNext(env, sink), "idle");
		assert.equal(sink.messages.length, 0);
		await page.screenshot({
			path: `dist/evidence/s1-${key}.png`,
			fullPage: true,
		});
	}
	await page.selectOption("[name=destination]", "fixture-updates");
	await page.selectOption("[name=authors]", "human");
	await page.selectOption("[name=excerpt]", "80");
	await submitSettings("Save settings", 303);
	await verifyOff("saved-off", 0);
	await toggle.press("Space");
	assert.equal(await toggle.isChecked(), true);
	await page.selectOption("[name=excerpt]", "80");
	await page.selectOption("[name=authors]", "human");
	await submitSettings("Refresh preview", 200, "Enter");
	assert.equal(await page.inputValue("[name=excerpt]"), "80");
	await submitSettings("Save settings", 400);
	await page.getByRole("alert").waitFor();
	await page.waitForFunction(
		() => document.activeElement?.getAttribute("role") === "alert",
	);
	await page.screenshot({ path: "dist/evidence/s1-error.png", fullPage: true });
	await page.getByRole("link", { name: "Reload settings" }).click();
	await version.waitFor({ state: "attached" });
	assert.equal(await version.inputValue(), "1");
	assert.equal(await toggle.isChecked(), false);
	await page.selectOption("[name=destination]", "fixture-news");
	await toggle.check();
	await page.check("[name=ack]");
	await submitSettings("Save settings", 303);
	await page.getByText("Simulation enabled").waitFor();
	await api.save(
		{ title: "Synthetic", body: "日本語" },
		{ expected: 0, key: "preview", publish: true },
	);
	await simulateNext(env, new FakeNotifications([{ outcome: "unknown" }]));
	await api.save(
		{ title: "Second", body: "Retry" },
		{ expected: 0, key: "retry", publish: true },
	);
	await simulateNext(
		env,
		new FakeNotifications([{ outcome: "retry", afterSeconds: 600 }]),
	);
	assert.equal((await page.goto(settingsURL)).status(), 200);
	await page.getByText(/Next retry .* UTC/).waitFor();
	async function captureHistory(state) {
		for (const width of [360, 1440])
			for (const colorScheme of ["light", "dark"]) {
				await page.emulateMedia({ colorScheme });
				await page.setViewportSize({ width, height: 900 });
				await page.screenshot({
					path: `dist/evidence/s1-${state}-${width}-${colorScheme}.png`,
					fullPage: true,
				});
			}
	}
	await captureHistory("retry");
	await page.selectOption("[name=destination]", "fixture-updates");
	await page.check("[name=ack]");
	await submitSettings("Save settings", 303);
	assert.equal(await page.inputValue("[name=destination]"), "fixture-updates");
	assert.equal(
		await page
			.locator(".delivery")
			.getByText("#team-posts (simulation)")
			.count(),
		2,
	);
	await page.getByText(/Revision .*unknown/).waitFor();
	assert.equal(await page.getByText(/Next retry/).count(), 0);
	await page.getByText(/Revision .*suppressed/).waitFor();
	await page.getByText(/Reconcile before retrying/).waitFor();
	await captureHistory("history");
	await toggle.uncheck();
	await page.uncheck("[name=ack]");
	await submitSettings("Save settings", 303);
	await page.getByText("Off", { exact: true }).waitFor();
	await verifyOff("disabled", 2);
} finally {
	await browser.close();
	await mf.dispose();
}
