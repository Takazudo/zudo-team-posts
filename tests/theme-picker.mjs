// The theme picker: visitors keep a theme in this browser, members on their account.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { worker } from "../scripts/local.mjs";
import {
	agentClients,
	people,
	studioPals,
} from "../scripts/fixtures/studio-pals.mjs";
import { quickSignIn } from "../scripts/fixtures/quick-signin.mjs";

const mf = await worker(false, undefined, agentClients);
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const errors = [];
const washi = { light: "rgb(246, 241, 228)", dark: "rgb(27, 33, 44)" };
const graphite = { light: "rgb(242, 243, 242)", dark: "rgb(36, 38, 41)" };
try {
	await studioPals(mf);
	const helper = await quickSignIn(mf);
	const origin = new URL(await mf.ready).origin;
	const open = async (options = {}) => {
		const context = await browser.newContext({
			reducedMotion: "reduce",
			locale: "en-US",
			viewport: { width: 1280, height: 900 },
			colorScheme: "light",
			...options,
		});
		// The theme must be in place before anything can be painted.
		await context.addInitScript(() => {
			new MutationObserver((_, observer) => {
				if (!document.body) return;
				window.themeAtBody = document.documentElement.dataset.themePack ?? "";
				observer.disconnect();
			}).observe(document, { childList: true, subtree: true });
		});
		const page = await context.newPage();
		page.setDefaultTimeout(5000);
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("console", (message) => {
			if (/Content Security Policy/.test(message.text()))
				errors.push(message.text());
		});
		return page;
	};
	const signIn = async (page, who) => {
		await page.goto(helper);
		await page.getByRole("link", { name: people[who].name }).click();
		await page.waitForURL(origin + "/");
	};
	const paper = (page) =>
		page.evaluate(() =>
			// The frame lets a theme's own background through.
			[".tp", "body", "html"]
				.map(
					(selector) =>
						getComputedStyle(document.querySelector(selector)).backgroundColor,
				)
				.find((color) => color !== "rgba(0, 0, 0, 0)"),
		);
	const stored = (page) =>
		page.evaluate(() => localStorage.getItem("team-posts:theme"));
	const dialog = (page) => page.getByRole("dialog", { name: "Appearance" });
	const pick = async (page, ...names) => {
		if (!(await dialog(page).isVisible()))
			await page
				.getByRole("button", { name: "Appearance", exact: true })
				.click();
		for (const name of names)
			await dialog(page).getByRole("radio", { name, exact: true }).check();
	};

	const tint = async (page) => {
		const sort = page.locator(".toolbar .sort select");
		const paint = () =>
			sort.evaluate((node) => getComputedStyle(node).backgroundColor);
		const rest = await paint();
		await sort.hover();
		return (await paint()) !== rest;
	};

	const guest = await open();
	await guest.goto(origin + "/");
	assert.equal(await paper(guest), graphite.light);
	await pick(guest);
	assert.equal(await dialog(guest).getByRole("radio").count(), 3 + 33);
	assert.ok(
		await dialog(guest).getByRole("radio", { name: "Graphite" }).isChecked(),
	);
	assert.equal(await dialog(guest).getByText("Classic").count(), 0);
	// Each sample keeps its own colors, whatever theme surrounds it.
	const samples = () =>
		dialog(guest)
			.locator(".theme-sample")
			.evaluateAll((nodes) =>
				nodes.map((node) => getComputedStyle(node).backgroundColor),
			);
	const before = await samples();
	assert.ok(new Set(before).size > 15);
	await pick(guest, "Washi");
	assert.deepEqual(await samples(), before);
	assert.equal(await paper(guest), washi.light);
	await pick(guest, "Dark");
	assert.equal(await paper(guest), washi.dark);
	assert.equal(await stored(guest), "washi:dark");
	assert.equal(guest.url(), origin + "/", "the address does not change");
	await guest.keyboard.press("Escape");
	await guest.locator(".posts h3 a").first().click();
	await guest.locator(".reading").waitFor();
	assert.equal(await paper(guest), washi.dark, "kept while navigating");
	await guest.reload();
	assert.equal(await guest.evaluate(() => window.themeAtBody), "washi");
	assert.equal(await paper(guest), washi.dark);
	await guest.goto(origin + "/account");
	assert.equal(await guest.evaluate(() => window.themeAtBody), "washi");
	assert.equal(await paper(guest), washi.dark, "the sign-in page follows");
	await guest.goto(origin + "/public/none").catch(() => {});
	assert.equal(await paper(guest), washi.dark, "so does the not-found page");

	// Signing in keeps this browser's theme until the member chooses one.
	await signIn(guest, "admin");
	assert.equal(await paper(guest), washi.dark);
	await pick(guest, "Quiet Slate", "System");
	await dialog(guest).getByText("Saved.").waitFor();
	assert.equal(await stored(guest), "washi:dark", "the account holds it now");
	const chosen = await paper(guest);
	await guest.goto(origin + "/?view=write");
	assert.equal(await paper(guest), chosen);

	// The member's other device, with a different choice of its own.
	const other = await open({ colorScheme: "dark" });
	await other.goto(origin + "/");
	await pick(other, "Matcha");
	await signIn(other, "admin");
	assert.equal(await other.evaluate(() => window.themeAtBody), "quiet-slate");
	await other.goto(origin + "/account");
	const form = other.locator("#theme");
	assert.equal(await form.getByLabel("Colors").inputValue(), "quiet-slate");
	await form.getByLabel("Colors").selectOption("washi");
	await form.getByLabel("Color mode").selectOption("light");
	await form.getByRole("button", { name: "Save theme" }).click();
	await other.waitForFunction(
		() => document.documentElement.dataset.themePack === "washi",
	);
	assert.equal(await paper(other), washi.light);
	// The page stays there, for the next try.
	await other.waitForSelector("#theme:focus");

	// The editor follows the picked mode, not only the system's.
	await other.goto(origin + "/?view=write");
	const caret = () =>
		other
			.locator(".cm-editor")
			.first()
			.evaluate((el) => getComputedStyle(el).colorScheme);
	await pick(other, "Dark");
	await dialog(other).getByText("Saved.").waitFor();
	assert.equal(await caret(), "dark");
	assert.equal(await paper(other), washi.dark);

	// Closing right after a choice still saves it.
	await pick(other, "Solar");
	await other.keyboard.press("Escape");
	await other.waitForTimeout(300);
	await guest.goto(origin + "/");
	assert.equal(await guest.evaluate(() => window.themeAtBody), "solar");

	await other.route("**/account", (route) => route.abort());
	await pick(other, "Ledger");
	await dialog(other).getByText("Could not save to your account.").waitFor();
	await other.unroute("**/account");
	await other.reload();
	assert.equal(await other.evaluate(() => window.themeAtBody), "solar");

	// On a public page a member's choice still belongs to the account.
	await other.goto(origin + "/public");
	assert.equal(await paper(other), await paper(guest));
	await pick(other, "Matcha");
	await dialog(other).getByText("Saved to your account").waitFor();
	await dialog(other).getByText("Saved.").waitFor();
	await other.reload();
	assert.equal(await other.evaluate(() => window.themeAtBody), "matcha");

	// A slow first save does not overwrite the choice made after it.
	let first = true;
	await other.route("**/account", async (route) => {
		if (first) {
			first = false;
			await new Promise((resolve) => setTimeout(resolve, 1200));
		}
		await route.continue();
	});
	await pick(other, "Fjord");
	await other.waitForTimeout(500);
	await pick(other, "Riso");
	await dialog(other).getByText("Saved.").waitFor();
	await other.unroute("**/account");
	await other.reload();
	assert.equal(await other.evaluate(() => window.themeAtBody), "riso");

	// Leaving the page doesn't lose a choice that waits for the one before it.
	const sent = [];
	const held = Promise.withResolvers();
	other.on("request", (request) => {
		if (request.method() === "POST")
			sent.push(new URLSearchParams(request.postData()).get("theme"));
	});
	await other.route("**/account", async (route) => {
		if (sent.length === 1) await held.promise;
		await route.continue();
	});
	await pick(other, "Fjord");
	await other.waitForTimeout(500);
	await pick(other, "Matcha");
	await other.waitForTimeout(500);
	assert.deepEqual(sent, ["fjord"]);
	await other.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
	await other.waitForTimeout(100);
	assert.deepEqual(sent, ["fjord", "matcha"]);
	held.resolve();
	await dialog(other).getByText("Saved.").waitFor();
	await other.unroute("**/account");

	// A host that sets its own tokens keeps them under the default entry.
	const branded = await open();
	await branded.route(/view=stylesheet/, async (route) => {
		const response = await route.fetch();
		await route.fulfill({
			response,
			body: (await response.text()) + "\n:root { --zd-bg: #ffeeee; }",
		});
	});
	await branded.goto(origin + "/");
	assert.equal(await paper(branded), "rgb(255, 238, 238)");
	await pick(branded, "Light");
	assert.equal(await paper(branded), "rgb(255, 238, 238)");
	await pick(branded, "Washi");
	assert.equal(await paper(branded), washi.light);
	await pick(branded, "Graphite");
	assert.equal(await paper(branded), "rgb(255, 238, 238)");
	await branded.reload();
	assert.equal(await paper(branded), "rgb(255, 238, 238)");
	// Only a click outside the panel closes it, not one on its padding.
	await pick(branded);
	const box = await dialog(branded).boundingBox();
	await branded.mouse.click(box.x + 8, box.y + box.height / 2);
	assert.ok(await dialog(branded).isVisible());
	await branded.mouse.click(box.x - 20, box.y + box.height / 2);
	await dialog(branded).waitFor({ state: "hidden" });

	// Another member is unaffected, and an unknown stored theme is the default look.
	const member = await open();
	await member.goto(origin + "/");
	await member.evaluate(() =>
		localStorage.setItem("team-posts:theme", "classic:dark"),
	);
	await signIn(member, "member");
	assert.equal(await paper(member), graphite.dark);
	await pick(member);
	assert.ok(
		await dialog(member).getByRole("radio", { name: "Graphite" }).isChecked(),
	);
	assert.ok(
		await dialog(member).getByRole("radio", { name: "Dark" }).isChecked(),
	);

	// Finding a theme, stepping through the list and going back to the start.
	const panel = await open();
	const fonts = [];
	panel.on("request", (request) => {
		if (/\/team-fonts\//.test(request.url()))
			fonts.push(new URL(request.url()).pathname);
	});
	await panel.goto(origin + "/");
	await pick(panel);
	const now = () => dialog(panel).locator("strong").textContent();
	const press = (name) =>
		dialog(panel).getByRole("button", { name, exact: true }).click();
	const cards = dialog(panel).locator("[data-theme-pack]:visible");
	const find = dialog(panel).getByLabel("Find a theme");
	assert.deepEqual(fonts, [], "the built-in look needs no other font");
	assert.equal(await now(), "Graphite");
	await press("Previous theme");
	const last = await now();
	await press("Next theme");
	assert.equal(await now(), "Graphite", "the list goes round");
	await find.fill("BLUE");
	assert.equal(await cards.count(), 1);
	await find.press("Enter");
	assert.ok(await dialog(panel).isVisible(), "Enter does not close it");
	await panel.keyboard.press("Tab");
	await panel.keyboard.press("Space");
	assert.equal(await now(), "Blueprint", "the only match is in reach of Tab");
	assert.equal(await stored(panel), "blueprint:system");
	await find.fill("zzz");
	await dialog(panel).getByText("No matching themes").waitFor();
	assert.equal(await cards.count(), 0);
	assert.equal(await now(), "Blueprint", "filtering chooses nothing");
	await press("Next theme");
	assert.equal(await cards.count(), 33, "stepping shows the list again");
	assert.notEqual(await now(), last);
	await pick(panel, "Phosphor");
	await panel.evaluate(() => document.fonts.ready);
	assert.ok(fonts.includes("/team-fonts/VT323-latin.woff2"));
	assert.ok(
		!fonts.some((path) => /NotoSans|Nunito|Fraunces/.test(path)),
		"only the fonts of the themes that were on",
	);
	await press("Reset");
	assert.equal(await now(), "Graphite");
	assert.equal(await stored(panel), "graphite:system");
	assert.equal(await paper(panel), graphite.light);
	await press("Done");
	await dialog(panel).waitFor({ state: "hidden" });
	assert.equal(
		await panel.evaluate(() =>
			document.activeElement.getAttribute("aria-label"),
		),
		"Appearance",
	);
	// A pack's pattern shows between the boxes, never behind their words.
	await pick(panel, "Blueprint");
	assert.deepEqual(
		await panel.evaluate(() => {
			const paint = (selector) =>
				getComputedStyle(document.querySelector(selector)).backgroundColor;
			return [paint(".tp"), paint(".posts article") === "rgba(0, 0, 0, 0)"];
		}),
		["rgba(0, 0, 0, 0)", false],
	);

	// On a small phone on its side there is still a list to choose from.
	await panel.setViewportSize({ width: 568, height: 320 });
	assert.ok(
		(await dialog(panel).locator(".theme-list").boundingBox()).height > 200,
	);
	await press("Done");
	await panel.setViewportSize({ width: 1280, height: 900 });
	assert.equal(await tint(panel), true, "the sort menu answers the pointer");

	// Headless Chromium hides scrollbars, so this needs one that shows them.
	const bars = await chromium.launch({
		executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
		ignoreDefaultArgs: ["--hide-scrollbars"],
	});
	try {
		const page = await bars.newPage({ viewport: { width: 1280, height: 400 } });
		await page.goto(origin + "/");
		const wide = () =>
			page.evaluate(
				() => document.querySelector(".tp").getBoundingClientRect().width,
			);
		const closed = await wide();
		assert.ok(closed < 1280, "the scrollbar takes room");
		await pick(page);
		assert.equal(await wide(), closed, "the page does not shift");
	} finally {
		await bars.close();
	}

	// Dialogs have square corners, and so has the phone's navigation.
	let dialogs = 0;
	for (const path of [
		"/",
		"/account",
		"/account?section=invitations",
		"/?view=write",
		"/?view=starred",
	]) {
		await other.goto(origin + path);
		const corners = await other
			.locator("dialog")
			.evaluateAll((nodes) =>
				nodes.map((node) => getComputedStyle(node).borderRadius),
			);
		dialogs += corners.length;
		assert.deepEqual([...new Set(corners)], ["0px"], path);
	}
	assert.ok(dialogs > 10);

	for (const width of [360, 390, 768, 1280]) {
		await member.setViewportSize({ width, height: 800 });
		assert.equal(
			await member.evaluate(() => document.documentElement.scrollWidth),
			width,
		);
		assert.ok(
			await dialog(member).evaluate(
				(el) =>
					el.scrollWidth === el.clientWidth &&
					el.getBoundingClientRect().right <= innerWidth,
			),
		);
	}
	assert.deepEqual(errors, []);
	console.log("Theme picker: visitors, members, two devices and failures pass");
} finally {
	await browser.close();
	mf.quickSignIn?.close();
	await mf.dispose();
}
