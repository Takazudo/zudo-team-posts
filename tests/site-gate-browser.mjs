import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { migrate, worker } from "../scripts/local.mjs";

const password = "synthetic gate passphrase";
const out = "dist/evidence/site-gate";
mkdirSync(out, { recursive: true });
const gated = await worker(false, undefined, [], undefined, { password });
const open = await worker(false);
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const report = [];
// Style probes shared by the gate and the shipped account sign-in form.
const probe = (page) =>
	page.evaluate(() => {
		const pick = (selector) => {
			const node = document.querySelector(selector);
			if (!node) return null;
			const style = getComputedStyle(node);
			const box = node.getBoundingClientRect();
			return {
				fontFamily: style.fontFamily,
				fontSize: style.fontSize,
				fontWeight: style.fontWeight,
				lineHeight: style.lineHeight,
				color: style.color,
				backgroundColor: style.backgroundColor,
				borderRadius: style.borderRadius,
				borderTop: style.borderTop,
				padding: style.padding,
				width: Math.round(box.width),
				height: Math.round(box.height),
				left: Math.round(box.left),
			};
		};
		return {
			body: pick("body"),
			main: pick(".tp.account main"),
			h1: pick("h1"),
			label: pick("form.fields label"),
			input: pick("form.fields input:not([type=hidden])"),
			primary: pick("form.fields button.primary"),
			overflow:
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		};
	});
const comparable = [
	"fontFamily",
	"fontSize",
	"fontWeight",
	"lineHeight",
	"color",
	"backgroundColor",
	"borderRadius",
	"borderTop",
	"padding",
];
try {
	await migrate(await gated.getD1Database("DB"));
	await migrate(await open.getD1Database("DB"));
	const gateUrl = String(await gated.ready);
	const openUrl = String(await open.ready);
	for (const colorScheme of ["light", "dark"])
		for (const width of [390, 1440]) {
			const tag = `${colorScheme}-${width}`;
			const options = {
				javaScriptEnabled: false,
				reducedMotion: "reduce",
				colorScheme,
				viewport: { width, height: 900 },
			};
			const reference = await browser.newContext(options);
			const account = await reference.newPage();
			await account.goto(openUrl + "account");
			await account.screenshot({ path: `${out}/account-${tag}.png` });
			const expected = await probe(account);
			await reference.close();

			const visitor = await browser.newContext(options);
			const other = await browser.newContext(options);
			const page = await visitor.newPage();
			const response = await page.goto(gateUrl + "?view=feed");
			assert.equal(response.status(), 401);
			assert.equal(await page.title(), "Team Posts");
			await page.screenshot({ path: `${out}/gate-initial-${tag}.png` });
			const initial = await probe(page);
			assert.equal(initial.overflow, false, tag);
			for (const part of ["body", "main", "h1", "label", "input", "primary"])
				for (const key of comparable)
					assert.equal(
						initial[part][key],
						expected[part][key],
						`${tag} ${part} ${key}`,
					);
			assert.equal(initial.main.width, expected.main.width, tag);
			assert.equal(initial.main.left, expected.main.left, tag);
			await page.waitForFunction(
				() => document.activeElement?.id === "site-password",
				null,
				{ timeout: 5000 },
			);
			// Keyboard-only submission of a wrong password keeps the form usable.
			await page.keyboard.type("incorrect password");
			await page.keyboard.press("Enter");
			await page.waitForLoadState();
			const alert = page.getByRole("alert");
			assert.match(await alert.innerText(), /did not match/);
			// Chromium applies autofocus in a later task than the load event.
			// waitForFunction can miss that focus in macOS Chromium even after it lands.
			let feedbackFocused = false;
			for (let attempt = 0; attempt < 50; attempt++) {
				feedbackFocused = await page.evaluate(
					() => document.activeElement?.id === "feedback",
				);
				if (feedbackFocused) break;
				await page.waitForTimeout(100);
			}
			assert.equal(feedbackFocused, true);
			await page.screenshot({ path: `${out}/gate-error-${tag}.png` });
			await page.getByLabel("Password").fill(password);
			await page.getByRole("button", { name: "Enter site" }).click();
			await page.waitForURL(/\/account\?back=/);
			assert.equal(
				await page.getByRole("heading", { level: 1 }).innerText(),
				"Sign in",
			);
			await page.screenshot({ path: `${out}/gate-success-${tag}.png` });
			const cookies = await visitor.cookies();
			assert.equal(cookies.length, 1);
			assert.equal(cookies[0].name, "tp-site-gate");
			assert.equal(cookies[0].httpOnly, true);
			assert.equal(cookies[0].sameSite, "Lax");
			// A second, independent browser context stays at the gate.
			const second = await other.newPage();
			assert.equal((await second.goto(gateUrl + "account")).status(), 401);
			assert.deepEqual(await other.cookies(), []);
			await page.getByRole("button", { name: "Lock site" }).click();
			await page.waitForURL(/\/__site-gate$/);
			assert.deepEqual(await visitor.cookies(), []);
			assert.equal((await page.goto(gateUrl + "account")).status(), 401);
			await page.screenshot({ path: `${out}/gate-logout-${tag}.png` });
			report.push({ tag, expected, initial });
			await visitor.close();
			await other.close();
		}
	writeFileSync(`${out}/computed.json`, JSON.stringify(report, null, 2));
	console.log("Site gate browser checks passed:", report.length, "states");
} finally {
	await browser.close();
	await gated.dispose();
	await open.dispose();
}
