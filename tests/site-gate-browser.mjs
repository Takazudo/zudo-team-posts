import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { migrate, worker } from "../scripts/local.mjs";

const password = "synthetic gate passphrase";
const out = "dist/evidence/site-gate";
mkdirSync(out, { recursive: true });
const client = {
	id: "notes",
	redirect: "https://client.example.test/callback",
	scopes: ["read", "draft", "publish"],
};
const gated = await worker(false, undefined, [client], undefined, {
	password,
	limit: 100,
});
const open = await worker(false);
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const report = [];
/** What the policy of a page stopped, as its console names it. */
const blocked = [];
const watch = (page) =>
	page.on("console", (message) => {
		if (/Content Security Policy/.test(message.text()))
			blocked.push(message.text());
	});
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
	// Enroll the synthetic administrator; the MCP sign-in accepts members only.
	const post = (path, values, cookie = "") =>
		fetch(gateUrl + path, {
			method: "POST",
			redirect: "manual",
			headers: { Origin: new URL(gateUrl).origin, Cookie: cookie },
			body: new URLSearchParams(values),
		});
	const cookieOf = (response) =>
		response.headers.get("set-cookie").split(";")[0];
	const pass = cookieOf(await post("__site-gate", { password }));
	await post(
		"account",
		{ action: "request", email: "admin@example.test" },
		pass,
	);
	const session = cookieOf(
		await post(
			"account",
			{ action: "verify", code: gated.messages.at(-1).code },
			pass,
		),
	);
	await post(
		"account",
		{ action: "profile", name: "Yuki Mori" },
		`${pass}; ${session}`,
	);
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
			watch(page);
			const response = await page.goto(gateUrl + "?view=feed");
			assert.equal(response.status(), 401);
			assert.equal(await page.title(), "Site password · zudo-team-posts");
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
			await visitor.close();

			// An MCP client sends the member straight to the authorization page.
			const connecting = await browser.newContext(options);
			const app = await connecting.newPage();
			watch(app);
			const authorize = new URL("oauth/authorize", gateUrl);
			authorize.search = new URLSearchParams({
				client_id: client.id,
				redirect_uri: client.redirect,
				resource: new URL("api/mcp", gateUrl).href,
				scope: "read draft publish",
				state: "example",
				response_type: "code",
				code_challenge: "b".repeat(43),
				code_challenge_method: "S256",
			});
			const shot = async (name) => {
				assert.equal((await probe(app)).overflow, false, `${tag} ${name}`);
				await app.screenshot({
					path: `${out}/mcp-${name}-${tag}.png`,
					fullPage: true,
				});
			};
			assert.equal((await app.goto(authorize.href)).status(), 200);
			assert.equal(await app.locator("h1").innerText(), "Sign in");
			const signIn = await probe(app);
			for (const part of ["body", "main", "h1", "label", "input"])
				for (const key of comparable)
					assert.equal(
						signIn[part][key],
						expected[part][key],
						`${tag} MCP sign-in ${part} ${key}`,
					);
			assert.equal(signIn.main.width, expected.main.width, tag);
			await shot("sign-in");
			await app.getByLabel("Email").fill("admin@example.test");
			await app.getByRole("button", { name: "Email me a code" }).click();
			await app.getByText("If this address can sign in").waitFor();
			await shot("code-sent");
			const { code } = gated.messages.at(-1);
			await app.getByLabel("Sign-in code").fill("0".repeat(32));
			await app.getByRole("button", { name: "Continue" }).click();
			await app.getByRole("alert").waitFor();
			await shot("code-error");
			await app.getByLabel("Sign-in code").fill(code);
			await app.getByRole("button", { name: "Continue" }).click();
			await app.getByRole("heading", { name: "Connect an app" }).waitFor();
			assert.equal(app.url(), authorize.href);
			await shot("consent");
			await app.getByRole("button", { name: "Deny" }).click();
			const link = app.getByRole("link", { name: "Continue to notes" });
			await link.waitFor();
			assert.match(await link.getAttribute("href"), /error=access_denied/);
			await shot("denied");
			await app.goto(authorize.href);
			await app
				.getByRole("checkbox", { name: "Read published team articles" })
				.check();
			await app.getByRole("button", { name: "Allow selected" }).click();
			await link.waitFor();
			assert.match(await link.getAttribute("href"), /[?&]code=/);
			await shot("allowed");
			// The member session opens nothing else on the gated site.
			assert.equal((await app.goto(gateUrl + "account")).status(), 401);
			assert.equal(await app.locator("h1").innerText(), "Site password");
			// With the site password, connecting an app looks like the other pages.
			await app.getByLabel("Password").fill(password);
			await app.getByRole("button", { name: "Enter site" }).click();
			await app.waitForURL(gateUrl + "account");
			await app.goto(authorize.href);
			await app.getByRole("heading", { name: "Connect an app" }).waitFor();
			await app.waitForFunction(() =>
				Array.from(document.fonts).some(
					(font) => font.family === "Inter" && font.status === "loaded",
				),
			);
			assert.deepEqual(blocked, []);
			await connecting.close();
			// Codes are limited to one a minute per address.
			await (await gated.getD1Database("DB")).exec("DELETE FROM tp_codes");
			report.push({ tag, expected, initial, signIn });
			await other.close();
		}
	writeFileSync(`${out}/computed.json`, JSON.stringify(report, null, 2));
	console.log("Site gate browser checks passed:", report.length, "states");
} finally {
	await browser.close();
	await gated.dispose();
	await open.dispose();
}
