// The invitation email in the app: the dialogs that show it, and the link in it.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { migrate, post, seed, worker } from "../scripts/local.mjs";

const axe = readFileSync(
	createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
	"utf8",
);
mkdirSync("dist/evidence", { recursive: true });
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const contextFor = async (url, cookies, options) => {
	const context = await browser.newContext({
		reducedMotion: "reduce",
		...options,
	});
	await context.addCookies(
		cookies.filter(Boolean).map((cookie) => ({
			name: cookie.split("=")[0],
			value: cookie.slice(cookie.indexOf("=") + 1),
			url: url.href,
			httpOnly: true,
		})),
	);
	return context;
};
const sizes = [
	[1440, 900],
	[390, 844],
	[320, 568],
	[844, 390],
];
try {
	const mf = await worker();
	try {
		await migrate(await mf.getD1Database("DB"));
		const url = await mf.ready;
		const admin = await seed(mf, "Yuki Mori");
		const invite = async (email, language) => {
			const reply = await post(
				mf,
				{ action: "invite", email, language },
				admin,
			);
			assert.equal(reply.status, 303);
			return mf.messages.at(-1);
		};
		await invite("en@example.test", "en");
		await invite("ja@example.test", "ja");
		const db = await mf.getD1Database("DB");
		await db.prepare("UPDATE tp_invitations SET issued=issued-61").run();

		const context = await contextFor(url, [admin]);
		// Runs before the page's own policy, which stays in force.
		await context.addInitScript(axe);
		const page = await context.newPage();
		const problems = [];
		page.on("console", (entry) => {
			if (["error", "warning"].includes(entry.type()))
				problems.push(entry.text());
		});
		page.on("pageerror", (error) => problems.push(error.message));
		const loads = [];
		page.on("request", (request) => {
			const { searchParams } = new URL(request.url());
			if (searchParams.has("mail")) loads.push(searchParams.get("mail"));
		});
		const plain = await context.newPage();

		await page.goto(new URL("/account?section=invitations", url).href);
		await page.waitForLoadState("networkidle");
		assert.deepEqual(loads, [], "mails load only when a dialog opens");

		const check = async (opener, language, inspect) => {
			for (const [width, height] of sizes) {
				await page.setViewportSize({ width, height });
				await opener.click();
				const dialog = page.getByRole("dialog");
				await dialog.waitFor();
				if (inspect) await inspect(dialog);
				const frame = dialog.locator("iframe:visible");
				assert.equal(await frame.count(), 1);
				await page
					.frameLocator("dialog[open] iframe:visible")
					.locator(`html[lang="${language}"] h1`)
					.waitFor();
				const fit = await dialog.evaluate((el) => {
					const box = el.getBoundingClientRect();
					const actions = [...el.querySelectorAll(".dialog-actions button")];
					const visible = () =>
						actions.every((button) => {
							const r = button.getBoundingClientRect();
							const top = document.elementFromPoint(
								(r.left + r.right) / 2,
								(r.top + r.bottom) / 2,
							);
							return (
								r.bottom <= innerHeight &&
								r.bottom <= el.getBoundingClientRect().bottom - 8 &&
								button.contains(top)
							);
						});
					el.scrollTo(0, 0);
					const atTop = visible();
					el.scrollTo(0, el.scrollHeight);
					const atEnd = visible();
					el.scrollTo(0, 0);
					return {
						sideways: el.scrollWidth - el.clientWidth,
						inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0,
						square: getComputedStyle(el).borderRadius,
						width: box.width,
						atTop,
						atEnd,
					};
				});
				const name = `${language} ${width}x${height}`;
				assert.deepEqual(
					fit,
					{
						sideways: 0,
						inside: true,
						square: "0px",
						width: width > 740 ? 720 : width - 12,
						atTop: true,
						atEnd: true,
					},
					name,
				);
				// The whole mail fits its frame, so nothing scrolls inside the dialog.
				const size = await frame.evaluate((el) => [
					el.clientWidth,
					el.clientHeight,
					el.src,
				]);
				await plain.setViewportSize({ width: size[0], height: 100 });
				await plain.goto(size[2]);
				const [mailWidth, mailHeight] = await plain.evaluate(() => [
					document.documentElement.scrollWidth,
					document.documentElement.scrollHeight,
				]);
				assert.equal(mailWidth, size[0], name);
				assert.ok(mailHeight <= size[1], `${name}: ${mailHeight} > ${size[1]}`);
				await page.keyboard.press("Escape");
				await dialog.waitFor({ state: "hidden" });
				assert.ok(await opener.evaluate((el) => el === document.activeElement));
			}
		};
		const audit = async (what) => {
			const { violations } = await page.evaluate(() =>
				globalThis.axe.run(document.querySelector("dialog[open]"), {
					runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
					iframes: false,
				}),
			);
			assert.deepEqual(
				violations.map((v) => [v.id, v.nodes[0].html]),
				[],
				what,
			);
		};
		const opener = (name) => page.getByRole("button", { name, exact: true });
		for (const colorScheme of ["light", "dark"]) {
			await page.emulateMedia({ colorScheme });
			for (const [language, label] of [
				["en", "English"],
				["ja", "日本語"],
			])
				await check(opener("Invite member"), language, async (dialog) => {
					assert.ok(
						await dialog
							.getByLabel("Email address")
							.evaluate((el) => el === document.activeElement),
					);
					const group = dialog.getByRole("group", { name: "Email language" });
					await group.getByRole("radio", { name: label }).check();
				});
			for (const language of ["en", "ja"]) {
				await check(opener(`View email to ${language}@example.test`), language);
				// "Resend" starts with the language of that invitation.
				await check(
					opener(`Resend invitation for ${language}@example.test`),
					language,
				);
			}
			await page.setViewportSize({ width: 1440, height: 900 });
			for (const [kind, name] of [
				["invite-email", "Invite member"],
				["sent-email", "View email to ja@example.test"],
				["resend-email", "Resend invitation for ja@example.test"],
			]) {
				await opener(name).click();
				const dialog = page.getByRole("dialog");
				await dialog.waitFor();
				// It stays open from the light round.
				if (colorScheme === "light")
					await dialog.locator("summary:visible").click();
				await dialog.locator("pre:visible").waitFor();
				await audit(kind + " " + colorScheme);
				await dialog.evaluate((el) => el.scrollTo(0, 0));
				await page.screenshot({
					path: `dist/evidence/${kind}-${colorScheme}.png`,
				});
				await dialog.getByRole("button", { name: "Close" }).first().click();
				await dialog.waitFor({ state: "hidden" });
			}
		}
		assert.deepEqual(problems, [], "no policy violation or script error");

		// Choosing Japanese and sending without a script sends that mail.
		const quiet = await contextFor(url, [admin], { javaScriptEnabled: false });
		const form = await quiet.newPage();
		await form.goto(new URL("/account", url).href);
		await form.getByRole("button", { name: "Invite member" }).click();
		await form.getByLabel("Email address").fill("aki@example.test");
		await form.getByRole("radio", { name: "日本語" }).check();
		const subject = await form
			.locator(".mail-subject strong:visible")
			.innerText();
		await form.getByRole("button", { name: "Send invitation" }).click();
		await form.getByRole("status").waitFor();
		const sent = mf.messages.at(-1);
		assert.equal(sent.email, "aki@example.test");
		assert.equal(sent.subject, subject);
		assert.match(sent.subject, /への招待が届いています$/);
		await quiet.close();

		// The link in the mail, for someone who is signed out.
		const link = /https?:\S+#code=[a-f0-9]{32}/.exec(sent.text)[0];
		assert.ok(link.startsWith(url.origin + "/account#code="));
		const visitor = await contextFor(url, []);
		const landing = await visitor.newPage();
		const asked = [];
		landing.on("console", (entry) => problems.push(entry.text()));
		landing.on("request", (request) =>
			asked.push([
				request.method(),
				request.url(),
				request.headers().referer ?? "",
			]),
		);
		await landing.goto(link);
		const field = landing.locator("#code");
		assert.equal(await field.inputValue(), sent.code);
		assert.equal(landing.url(), url.origin + "/account");
		assert.equal(await landing.evaluate(() => history.length), 2);
		assert.equal(
			await landing.evaluate(() => document.activeElement.textContent.trim()),
			"Continue",
		);
		// Opening the link never uses the code up, however long it stays open.
		await landing.waitForTimeout(500);
		assert.ok(asked.every(([method]) => method === "GET"));
		assert.ok(!JSON.stringify(asked).includes(sent.code));
		for (const bad of [
			"abc",
			sent.code.toUpperCase().replace(/^./, "G"),
			sent.code + "0",
			"%3Cscript%3E",
		]) {
			await landing.goto("about:blank");
			await landing.goto(url.origin + "/account?back=%2F#code=" + bad);
			assert.equal(await field.inputValue(), "", bad);
			assert.equal(landing.url(), url.origin + "/account?back=%2F");
		}
		// The page is already open when the link is pressed.
		await landing.evaluate((hash) => {
			location.hash = hash;
		}, "#code=" + sent.code);
		await landing.waitForFunction(() => !location.hash);
		assert.equal(await field.inputValue(), sent.code);
		await landing.keyboard.press("Enter");
		await landing.waitForURL(url.href);
		// Signed in, the link changes nothing and the page says who is signed in.
		const already = landing.getByText(/^You are already signed in as \S/);
		await landing.goto(url.origin + "/account");
		assert.ok(await already.isHidden());
		await landing.goto(link);
		await landing.waitForFunction(() => !location.hash);
		assert.equal(await landing.locator("h1").innerText(), "Your account");
		assert.ok(await already.isVisible());
		assert.deepEqual(problems, []);
		await visitor.close();
		await context.close();
	} finally {
		await mf.dispose();
	}

	// Behind the site password the mail is longer and must fit as well.
	const password = "synthetic gate passphrase";
	const gated = await worker(false, undefined, [], undefined, { password });
	try {
		await migrate(await gated.getD1Database("DB"));
		const url = await gated.ready;
		const entry = await fetch(new URL("/__site-gate", url), {
			method: "POST",
			redirect: "manual",
			headers: { Origin: url.origin },
			body: new URLSearchParams({ password, next: "/" }),
		});
		const pass = entry.headers.get("set-cookie").split(";")[0];
		const send = (fields, cookie = pass) => post(gated, fields, cookie);
		await send({ action: "request", email: "admin@example.test" });
		const verified = await send({
			action: "verify",
			code: gated.messages.at(-1).code,
		});
		const session = verified.headers.get("set-cookie").split(";")[0];
		await send(
			{ action: "profile", name: "Alexandria Montgomery" },
			pass + "; " + session,
		);
		const context = await contextFor(url, [pass, session]);
		const page = await context.newPage();
		const plain = await context.newPage();
		await page.goto(new URL("/account", url).href);
		await page.getByRole("button", { name: "Invite member" }).click();
		for (const [width, height] of sizes)
			for (const name of ["English", "日本語"]) {
				await page.setViewportSize({ width, height });
				await page.getByRole("radio", { name }).check();
				const [w, h, src] = await page
					.locator("dialog[open] iframe:visible")
					.evaluate((el) => [el.clientWidth, el.clientHeight, el.src]);
				await plain.setViewportSize({ width: w, height: 100 });
				await plain.goto(src);
				const needed = await plain.evaluate(
					() => document.documentElement.scrollHeight,
				);
				assert.ok(needed <= h, `gated ${name} ${width}: ${needed} > ${h}`);
			}
		await context.close();
	} finally {
		await gated.dispose();
	}
	console.log("Invitation email dialogs and link passed");
} finally {
	await browser.close();
}
