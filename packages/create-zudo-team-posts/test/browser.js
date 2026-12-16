import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import * as reference from "../../../scripts/local.mjs";

// Chromium can round antialiased edges differently between identical paints.
// Allow at most ten pixels with a single level of channel rounding.
async function matches(page, a, b) {
	if (a.equals(b)) return true;
	return page.evaluate(
		async (sources) => {
			const images = await Promise.all(
				sources.map(async (source) => {
					const image = new Image();
					image.src = "data:image/png;base64," + source;
					await image.decode();
					const canvas = document.createElement("canvas");
					canvas.width = image.width;
					canvas.height = image.height;
					const ctx = canvas.getContext("2d");
					ctx.drawImage(image, 0, 0);
					return ctx.getImageData(0, 0, image.width, image.height);
				}),
			);
			const [left, right] = images;
			if (left.width !== right.width || left.height !== right.height)
				return false;
			let changed = 0;
			for (let i = 0; i < left.data.length; i += 4) {
				let delta = 0;
				for (let j = i; j < i + 4; j++)
					delta = Math.max(delta, Math.abs(left.data[j] - right.data[j]));
				if (delta > 1 || (delta && ++changed > 10)) return false;
			}
			return true;
		},
		[a.toString("base64"), b.toString("base64")],
	);
}

const client = {
	id: "notes",
	redirect: "https://client.example.test/callback",
	scopes: ["read", "draft"],
};
async function capture(browser, mf) {
	const url = String(await mf.ready);
	const cookie = await reference.seed(mf, "Yuki Mori");
	const consent = new URL("/oauth/authorize", url);
	consent.search = new URLSearchParams({
		client_id: client.id,
		redirect_uri: client.redirect,
		scope: "read draft",
		state: "example",
		code_challenge: "b".repeat(43),
		code_challenge_method: "S256",
		response_type: "code",
		resource: new URL("/api/mcp", url).href,
	});
	const approval = await fetch(consent, {
		method: "POST",
		headers: { cookie, origin: consent.origin },
		body: new URLSearchParams({ decision: "allow", read: "yes", draft: "yes" }),
	});
	assert.equal(approval.status, 200);
	const db = await mf.getD1Database("DB");
	// Match the synthetic expiry text across two sequentially started installations.
	await db
		.prepare("UPDATE tp_connections SET expires=?")
		.bind(Date.UTC(2099, 0, 1))
		.run();
	const context = await browser.newContext({
		javaScriptEnabled: false,
		reducedMotion: "reduce",
	});
	const page = await context.newPage();
	page.setDefaultTimeout(6000);
	const frames = [];
	async function snap() {
		await page.evaluate(() => document.fonts.ready);
		await page.evaluate(() =>
			Promise.all([...document.images].map((i) => i.decode())),
		);
		assert.ok(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		);
		// Wait for the native dialog and focus ring to finish painting.
		const options = { fullPage: true, animations: "disabled", caret: "hide" };
		let previous = await page.screenshot(options);
		for (let i = 0; i < 8; i++) {
			const next = await page.screenshot(options);
			if (next.equals(previous)) {
				frames.push(next);
				return;
			}
			previous = next;
		}
		throw Error("Unstable browser frame " + frames.length);
	}
	try {
		await page.goto(url);
		assert.equal(await page.locator("h1").innerText(), "Sign in");
		await snap();
		const [name, ...parts] = cookie.split("=");
		await context.addCookies([
			{ name, value: parts.join("="), url, httpOnly: true },
		]);
		for (const colorScheme of ["light", "dark"]) {
			await page.emulateMedia({ colorScheme });
			for (const width of [
				360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281, 1440,
			]) {
				await page.setViewportSize({ width, height: 800 });
				await page.goto(url);
				assert.ok(
					await page
						.locator("h1")
						.evaluate(
							(el) =>
								el.getBoundingClientRect().width > 0 &&
								parseFloat(getComputedStyle(el).fontSize) > 0,
						),
				);
				// Avoid carrying the previous dialog’s pointer hover into a keyboard capture.
				await page.mouse.move(0, 0);
				await page.keyboard.press("Tab");
				await page.waitForSelector('a[href="/account"]:focus-visible');
				await snap();
				await page.keyboard.press("Enter");
				await page.waitForURL(new URL("/account", url).href);
				await snap();
				await page.getByRole("link", { name: "Manage connected apps" }).click();
				const manage = page.getByRole("link", { name: /Manage notes/ });
				await manage.waitFor();
				await snap();
				await manage.click();
				await page.waitForSelector("h2:focus");
				await page.getByRole("link", { name: "Cancel" }).click();
				await page.waitForSelector("a[autofocus]:focus");
				await snap();
				await page.getByRole("link", { name: "Personal settings" }).click();
				for (const [label, field] of [
					["Edit profile", "Display name"],
					["Invite member", "Email address"],
				]) {
					const opener = page.getByRole("button", { name: label });
					await opener.focus();
					await page.keyboard.press("Enter");
					const dialog = page.getByRole("dialog");
					await dialog.waitFor();
					assert.ok(
						await dialog
							.getByLabel(field)
							.evaluate((el) => el === document.activeElement),
					);
					await snap();
					if (colorScheme === "dark") await dialog.getByText("Cancel").click();
					else await page.keyboard.press("Escape");
					await dialog.waitFor({ state: "hidden" });
					assert.ok(
						await opener.evaluate((el) => el === document.activeElement),
					);
				}
			}
		}
		await page.getByRole("button", { name: "Edit profile" }).click();
		await page.getByLabel("Display name").fill("Synthetic reader");
		await page.getByText("Save changes").click();
		await page.reload();
		assert.equal(
			await page.getByLabel("Display name").inputValue(),
			"Synthetic reader",
		);
		return frames;
	} finally {
		await context.close();
	}
}

export async function compareHosts(app) {
	const cwd = process.cwd();
	const browser = await chromium.launch({
		// Both hosts must rasterize the rounded focus outline in the same paint pass.
		args: [
			"--disable-gpu",
			"--disable-partial-raster",
			"--num-raster-threads=1",
			"--disable-skia-runtime-opts",
		],
		executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
	});
	try {
		const baseline = await reference.worker(false, undefined, [client]);
		let expected;
		try {
			await reference.migrate(await baseline.getD1Database("DB"));
			expected = await capture(browser, baseline);
		} finally {
			await baseline.dispose();
		}
		process.chdir(app);
		const host = await import(pathToFileURL(join(app, "local.mjs")));
		const actual = await host.worker(false, [client]);
		try {
			const frames = await capture(browser, actual);
			assert.equal(frames.length, expected.length);
			const comparator = await browser.newPage();
			for (const [index, frame] of frames.entries()) {
				const dir = join(cwd, "dist/evidence");
				mkdirSync(dir, { recursive: true });
				writeFileSync(
					join(dir, "reference-" + index + ".png"),
					expected[index],
				);
				writeFileSync(join(dir, "generated-" + index + ".png"), frame);
				if (await matches(comparator, frame, expected[index])) continue;
				assert.fail("Frame " + index + " differs");
			}
			console.log(frames.length, "matching browser captures");
		} finally {
			await actual.dispose();
		}
	} finally {
		process.chdir(cwd);
		await browser.close();
	}
}
