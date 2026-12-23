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
		page.evaluate(
			() => getComputedStyle(document.querySelector(".tp")).backgroundColor,
		);
	const stored = (page) =>
		page.evaluate(() => localStorage.getItem("team-posts:theme"));
	const dialog = (page) => page.getByRole("dialog", { name: "Theme" });
	const pick = async (page, ...names) => {
		if (!(await dialog(page).isVisible()))
			await page.getByRole("button", { name: "Theme", exact: true }).click();
		for (const name of names)
			await dialog(page).getByRole("radio", { name, exact: true }).check();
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
