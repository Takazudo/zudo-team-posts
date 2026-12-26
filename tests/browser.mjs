import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { typeAsset } from "../packages/zudo-team-posts/dist/reader.js";
import { paths } from "../packages/zudo-team-posts/dist/writerbundle.js";
const catalog = createServer(async (req, res) => {
	if (req.url === paths.typography || req.url === paths.font) {
		const asset = typeAsset(
			new Request(base + req.url),
			req.url === paths.font ? "font" : "typography",
		);
		res.setHeader("content-type", asset.headers.get("content-type"));
		res.end(Buffer.from(await asset.arrayBuffer()));
		return;
	}
	if (
		![
			"/team.css",
			"/session-panel-Member.html",
			"/session-panel-Long.html",
		].includes(req.url)
	) {
		res.writeHead(404).end();
		return;
	}
	res.setHeader(
		"content-type",
		req.url.endsWith(".css") ? "text/css" : "text/html",
	);
	res.end(readFileSync(resolve("dist/catalog", req.url.slice(1))));
});
await new Promise((done) => catalog.listen(0, "127.0.0.1", done));
const base = "http://127.0.0.1:" + catalog.address().port;
import assert from "node:assert/strict";
import { exerciseReading } from "./reading.mjs";
import { worker, migrate, seed } from "../scripts/local.mjs";
const mf = await worker(false, ({ email }) => {
	if (email === "blocked@example.test")
		return new Response(null, {
			status: 400,
			headers: { "X-Team-Posts-Handoff": "rejected" },
		});
	return email === "paused@example.test" ? 503 : 204;
});
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
try {
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const url = String(await mf.ready);
	const token = await seed(mf, "Yuki Mori");
	const context = await browser.newContext({
		javaScriptEnabled: false,
		reducedMotion: "reduce",
	});
	await context.addCookies([
		{
			name: token.split("=")[0],
			value: token.slice(token.indexOf("=") + 1),
			url,
			httpOnly: true,
		},
	]);
	const actual = await context.newPage();
	const story = await context.newPage();
	await actual.goto(url);
	mkdirSync("dist/evidence", { recursive: true });
	assert.equal(
		await actual.locator(".tp").getAttribute("data-screen"),
		"feed",
		"members land on the team feed",
	);
	const guest = await browser.newContext({
		javaScriptEnabled: false,
		reducedMotion: "reduce",
	});
	const signIn = await guest.newPage();
	await signIn.goto(url);
	assert.equal(await signIn.locator("h1").innerText(), "Sign in");
	await actual.goto(new URL("/account", url).href);
	await exerciseReading(mf, context, token);
	await story.goto(base + "/session-panel-Member.html");
	await story.keyboard.press("Tab");
	await story.keyboard.press("Enter");
	assert.ok(await story.getByText("Private team · Local preview").isVisible());
	await story.locator("summary").click();
	assert.equal(await story.locator("details[open]").count(), 0);
	const captureAccount = async (page, kind) => {
		for (const colorScheme of ["light", "dark"])
			for (const width of [
				360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281, 1440,
			]) {
				await page.setViewportSize({ width, height: 800 });
				await page.emulateMedia({ colorScheme });
				const layout = await page
					.locator("main")
					.evaluate((el) => [
						document.documentElement.scrollWidth,
						getComputedStyle(el.closest(".tp")).backgroundColor,
						Array.from(
							el.querySelectorAll("button,input:not([type=hidden])"),
						).every((node) => node.getBoundingClientRect().right <= innerWidth),
					]);
				assert.deepEqual(layout, [
					width,
					colorScheme === "dark" ? "rgb(36, 38, 41)" : "rgb(242, 243, 242)",
					true,
				]);
				await page.screenshot({
					path:
						"dist/evidence/" + kind + "-" + colorScheme + "-" + width + ".png",
					fullPage: true,
				});
			}
	};
	await captureAccount(signIn, "signin");
	await captureAccount(actual, "admin");
	const feedback = async (page, kind, text) => {
		const alert = page.getByRole("alert");
		await alert.waitFor();
		await page.waitForSelector("#feedback:focus");
		assert.match(await alert.innerText(), text);
		await page.screenshot({
			path: "dist/evidence/" + kind + ".png",
			fullPage: true,
		});
	};
	const codeField = signIn.getByLabel("Sign-in or invitation code");
	assert.equal(await codeField.isVisible(), false);
	await signIn.getByText("I have a code").click();
	assert.equal(await codeField.isVisible(), true);
	await signIn
		.getByLabel("Sign-in or invitation code")
		.fill("invalid-synthetic-code");
	await signIn.getByText("Continue").click();
	await feedback(signIn, "invalid-code", /Request a new sign-in code/);
	assert.equal(
		await signIn.getByLabel("Sign-in or invitation code").inputValue(),
		"",
	);
	await signIn.keyboard.press("Tab");
	await signIn.keyboard.press("Enter");
	await signIn.waitForSelector("#code:focus");
	const roster = actual.locator("#members");
	const alone = roster.getByRole("button", { name: "Transfer admin" });
	assert.ok(await alone.isDisabled(), "nobody to hand over to");
	await roster.getByText(/Invite someone first/).waitFor();
	for (const [kind, label, field] of [
		["profile", "Edit profile", "Display name"],
		["invite", "Invite member", "Email address"],
	]) {
		const opener = actual.getByRole("button", { name: label });
		for (const colorScheme of ["light", "dark"])
			for (const width of [360, 390, 768, 1440]) {
				await actual.setViewportSize({ width, height: 800 });
				await actual.emulateMedia({ colorScheme });
				await opener.focus();
				await actual.keyboard.press("Enter");
				const dialog = actual.getByRole("dialog");
				await dialog.waitFor();
				if (kind === "invite") {
					assert.equal(
						await dialog
							.getByLabel(field)
							.evaluate((el) => getComputedStyle(el, "::placeholder").color),
						colorScheme === "dark" ? "rgb(173, 178, 184)" : "rgb(86, 97, 104)",
					);
				}
				assert.ok(
					await dialog
						.getByLabel(field)
						.evaluate((el) => el === document.activeElement),
				);
				assert.ok(
					await dialog.evaluate(
						// The invite dialog shows the email, so it is wider.
						(el, invite) =>
							el.scrollWidth === el.clientWidth &&
							el.offsetWidth ===
								Math.round(
									invite
										? Math.min(
												720,
												innerWidth > 740 ? innerWidth * 0.94 : innerWidth - 12,
											)
										: Math.min(460, innerWidth * 0.94),
								),
						kind === "invite",
					),
				);
				await actual.screenshot({
					path:
						"dist/evidence/" + kind + "-" + colorScheme + "-" + width + ".png",
				});
				if (colorScheme === "dark") await dialog.getByText("Cancel").click();
				else await actual.keyboard.press("Escape");
				await dialog.waitFor({ state: "hidden" });
				assert.ok(await opener.evaluate((el) => el === document.activeElement));
			}
	}
	const before = mf.messages.length;
	for (const [kind, pattern] of [
		["invite-failed", /could not be confirmed/],
		["invite-suppressed", /No new invitation/],
	]) {
		await actual.getByRole("button", { name: "Invite member" }).click();
		await actual.getByLabel("Email address").fill("paused@example.test");
		await actual.getByText("Send invitation").click();
		await feedback(actual, kind, pattern);
		assert.equal(mf.messages.length, before + 1);
		assert.equal(await actual.getByLabel("Email").inputValue(), "");
	}
	await actual.getByRole("button", { name: "Invite member" }).click();
	await actual.getByLabel("Email address").fill("blocked@example.test");
	await actual.getByText("Send invitation").click();
	await feedback(
		actual,
		"invite-rejected",
		/rejected the invitation before sending/,
	);
	assert.ok(!(await actual.content()).includes("blocked@example.test"));
	await actual.getByRole("button", { name: "Invite member" }).click();
	await actual.getByLabel("Email address").fill("reader@example.test");
	await actual.getByText("Send invitation").click();
	assert.equal(mf.messages.at(-1).email, "reader@example.test");
	assert.match(
		await actual.getByRole("status").innerText(),
		/accepted the invitation/,
	);
	await signIn
		.getByLabel("Sign-in or invitation code")
		.fill(mf.messages.at(-1).code);
	await signIn.keyboard.press("Enter");
	await signIn.waitForURL(url);
	await signIn.goto(new URL("/account", url).href);
	assert.equal(await signIn.getByText("Manage members").count(), 0);
	await signIn.getByRole("button", { name: "Edit profile" }).click();
	await signIn.getByLabel("Display name").fill("   ");
	await signIn.getByText("Save changes").click();
	await feedback(signIn, "invalid-profile", /Enter a display name/);
	await signIn.getByRole("link", { name: "Review form" }).click();
	await signIn.waitForSelector("#profile:focus");
	await signIn.getByRole("button", { name: "Edit profile" }).click();
	await signIn.getByLabel("Display name").fill("読者");
	await signIn.getByLabel("Introduction").fill("Synthetic introduction");
	await signIn.getByLabel("Profile image").selectOption("pine");
	await signIn.getByText("Save changes").click();
	await signIn.reload();
	assert.equal(await signIn.getByLabel("Display name").inputValue(), "読者");
	assert.equal(
		await signIn.getByLabel("Introduction").inputValue(),
		"Synthetic introduction",
	);
	await signIn.getByRole("button", { name: "Edit profile" }).click();
	assert.equal(await signIn.getByLabel("Profile image").inputValue(), "pine");
	await signIn.getByLabel("Display name").fill("Unsaved change");
	await signIn.getByText("Cancel").click();
	await signIn.reload();
	assert.equal(await signIn.getByLabel("Display name").inputValue(), "読者");
	const image = await signIn
		.locator("#profile > .portrait img")
		.getAttribute("src");
	await captureAccount(signIn, "member");
	// Native dialogs and ordinary POSTs must work in this JavaScript-disabled context.
	assert.equal(actual.url(), url + "account?section=invitations#members");
	// The same fragment navigation would keep the pre-redemption document.
	await actual.reload();
	await actual.locator(".inv-status.accepted").first().waitFor();
	await actual
		.locator(".inv-item")
		.filter({ hasText: "blocked@example.test" })
		.getByText("Mail handoff failed")
		.waitFor();
	const unconfirmed = actual
		.locator(".inv-item")
		.filter({ hasText: "paused@example.test" });
	await unconfirmed.getByText("Mail handoff unconfirmed").waitFor();
	await unconfirmed.locator(".inv-status.pending").waitFor();
	assert.equal(await unconfirmed.getByText("Mail handoff failed").count(), 0);
	const cancel = unconfirmed.getByRole("button", {
		name: /Cancel invitation for/,
	});
	await cancel.focus();
	await actual.keyboard.press("Enter");
	const confirm = actual.getByRole("dialog");
	await confirm.waitFor();
	await actual.keyboard.press("Tab");
	assert.ok(
		await confirm.evaluate((el) => el.contains(document.activeElement)),
	);
	await actual.keyboard.press("Escape");
	assert.ok(await cancel.evaluate((el) => el === document.activeElement));
	await cancel.click();
	await confirm.getByRole("button", { name: "Cancel invitation" }).click();
	await actual.locator(".inv-status.cancelled").waitFor();
	await actual.locator('select[name="status"]').selectOption("cancelled");
	await actual.getByRole("button", { name: "Filter" }).click();
	await actual.waitForURL(/status=cancelled/);
	assert.equal(await actual.locator(".inv-item").count(), 1);
	await actual.locator("main").getByRole("link", { name: "Members", exact: true }).click();
	const row = actual
		.locator("#members .box > .line")
		.filter({ hasText: "reader@example.test" });
	await row.getByRole("button", { name: /^Revoke access/ }).click();
	const revoke = actual.getByRole("dialog", { name: "Revoke access?" });
	await revoke.getByText("reader@example.test").waitFor();
	await revoke.getByText(/posts, drafts and comments stay/).waitFor();
	await actual.keyboard.press("Escape");
	await revoke.waitFor({ state: "hidden" });
	await row.getByRole("button", { name: /^Revoke access/ }).click();
	await revoke.getByRole("button", { name: "Revoke access" }).click();
	await actual.waitForURL(/section=revoked/);
	await row.getByRole("button", { name: /^Restore access/ }).waitFor();
	assert.equal((await signIn.goto(new URL(image, url).href)).status(), 200);
	assert.equal(await signIn.locator("h1").innerText(), "Sign in");
	await row.getByRole("button", { name: /^Restore access/ }).click();
	await actual
		.getByRole("dialog", { name: "Restore access?" })
		.getByRole("button", { name: "Restore access" })
		.click();
	await actual.getByRole("button", { name: /^Make admin/ }).waitFor();
	await row.getByText("Member", { exact: true }).waitFor();
	// Deleting the team starts on the safe button and needs the site's name.
	await actual.goto(new URL("/?view=team", url).href);
	const end = actual.getByRole("button", { name: "Delete team" });
	await end.focus();
	await actual.keyboard.press("Enter");
	const ending = actual.getByRole("dialog", { name: "Delete this team?" });
	const keepTeam = ending.getByRole("button", { name: "Keep the team" });
	assert.ok(await keepTeam.evaluate((el) => el === document.activeElement));
	await actual.keyboard.press("Escape");
	assert.ok(await end.evaluate((el) => el === document.activeElement));
	await actual.keyboard.press("Enter");
	await ending.getByLabel(/Type .* to confirm/).fill("example.test");
	await actual.keyboard.press("Enter");
	assert.ok(await ending.isVisible(), "a wrong name is not sent");
	const elsewhere = await actual.context().newPage();
	await elsewhere.goto(url);
	await ending.getByLabel(/Type .* to confirm/).fill("127.0.0.1");
	await actual.keyboard.press("Enter");
	await actual.getByRole("heading", { name: "This team is closed" }).waitFor();
	// A page that was open leads there too, instead of showing it in a menu.
	await elsewhere.getByRole("link", { name: /^Notifications/ }).click();
	await elsewhere.getByRole("heading", { name: "This team is closed" }).waitFor();
	assert.equal(await elsewhere.locator("dialog[open]").count(), 0);
	await elsewhere.close();
	await actual.getByRole("button", { name: "Reopen the team" }).click();
	await actual.getByText("The team is open again.").waitFor();
	// Handing over works by keyboard, starts on the first choice and returns the focus.
	const transfer = roster.getByRole("button", { name: "Transfer admin" });
	await transfer.focus();
	await actual.keyboard.press("Enter");
	const handover = actual.getByRole("dialog", { name: "Transfer admin" });
	await handover.waitFor();
	assert.ok(
		await handover
			.getByRole("radio")
			.first()
			.evaluate((el) => el === document.activeElement && !el.checked),
	);
	await actual.keyboard.press("Escape");
	assert.ok(await transfer.evaluate((el) => el === document.activeElement));
	await actual.keyboard.press("Enter");
	// A second Enter must not hand the role to whoever is listed first.
	await actual.keyboard.press("Enter");
	assert.ok(await handover.isVisible());
	await actual.keyboard.press("Space");
	await handover.getByRole("button", { name: "Transfer admin" }).click();
	await actual.waitForURL(/changed=/);
	await actual.getByText(/is now the administrator\. You are a member\./).waitFor();
	assert.equal(await roster.count(), 0);
	// Deleting the account by keyboard: starts on the safe button, needs the address.
	const remove = actual.getByRole("button", { name: "Delete account" });
	await remove.focus();
	await actual.keyboard.press("Enter");
	const farewell = actual.getByRole("dialog", { name: "Delete your account?" });
	const keep = farewell.getByRole("button", { name: "Keep my account" });
	assert.ok(await keep.evaluate((el) => el === document.activeElement));
	await actual.keyboard.press("Enter");
	assert.ok(await remove.evaluate((el) => el === document.activeElement));
	await actual.keyboard.press("Enter");
	const typed = farewell.getByLabel(/Type .* to confirm/);
	await typed.fill("somebody@example.test");
	await actual.keyboard.press("Enter");
	assert.ok(await farewell.isVisible(), "a wrong address is not sent");
	await typed.fill("Admin@Example.test");
	await actual.keyboard.press("Enter");
	await actual.getByRole("heading", { name: "Your account is deleted" }).waitFor();
	await actual.goto(new URL("/account", url).href);
	console.log("Account forms and two-context revocation passed");
	await story.goto(base + "/session-panel-Long.html");
	await story.setViewportSize({ width: 360, height: 800 });
	assert.equal(
		await story.evaluate(() => document.documentElement.scrollWidth),
		360,
	);
} finally {
	catalog.close();
	await browser.close();
	await mf.dispose();
}
