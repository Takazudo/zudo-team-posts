// Two independent browser contexts on the Studio pals fixture, signed in via
// the local quick sign-in helper: sessions, sign-out and guest reading stay
// separate per context.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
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
try {
	await studioPals(mf);
	const helper = await quickSignIn(mf);
	const origin = new URL(await mf.ready).origin;
	mkdirSync("dist/evidence", { recursive: true });
	const contexts = {};
	for (const who of ["admin", "member"]) {
		contexts[who] = await browser.newContext({ reducedMotion: "reduce" });
		const page = await contexts[who].newPage();
		await page.goto(helper);
		await page.getByRole("link", { name: people[who].name }).click();
		await page.waitForURL(origin + "/");
		await page.goto(origin + "/account");
		assert.match(
			await page.locator("body").innerText(),
			new RegExp(people[who].name),
		);
	}
	const guest = await browser.newContext({ javaScriptEnabled: false });
	const reader = await guest.newPage();
	assert.equal((await reader.goto(origin + "/public"))?.status(), 200);
	const listing = await reader.locator("body").innerText();
	assert.match(listing, /A fold through the harbour/);
	assert.match(listing, /海と川を刷り分ける/);
	assert.doesNotMatch(listing, /Paper samples/);
	assert.equal((await guest.cookies()).length, 0);

	const admin = await contexts.admin.newPage();
	await admin.goto(origin + "/account");
	await admin.getByRole("button", { name: "Sign out", exact: true }).click();
	await admin.waitForURL(/\/account/);
	await admin.goto(origin + "/");
	assert.equal(
		await admin.locator(".tp").getAttribute("data-reader"),
		"guest",
		"signing out leaves the public feed",
	);
	assert.equal(await admin.getByRole("link", { name: "New post" }).count(), 0);

	const member = await contexts.member.newPage();
	await member.goto(origin + "/");
	assert.ok(await member.getByRole("banner").getByRole("link", { name: "New post" }).isVisible());
	await member.screenshot({ path: "dist/evidence/fixture-member-home.png" });
	console.log(
		"Fixture contexts, quick sign-in, sign-out isolation and guest reading passed",
	);
} finally {
	await browser.close();
	mf.quickSignIn?.close();
	await mf.dispose();
}
