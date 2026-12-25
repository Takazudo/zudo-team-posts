import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import * as reference from "../../../scripts/local.mjs";

// Chromium can round antialiased edges differently between identical paints.
// Allow at most ten pixels with a single level of channel rounding.
export async function matches(page, a, b) {
	if (JSON.stringify(a.nativeLabel) !== JSON.stringify(b.nativeLabel))
		return false;
	if (a.png.equals(b.png)) return true;
	return page.evaluate(
		async ({ sources, nativeLabel }) => {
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
			let maxDelta = 0;
			let x0 = left.width;
			let y0 = left.height;
			let x1 = -1;
			let y1 = -1;
			for (let i = 0; i < left.data.length; i += 4) {
				let delta = 0;
				for (let j = i; j < i + 4; j++)
					delta = Math.max(delta, Math.abs(left.data[j] - right.data[j]));
				if (!delta) continue;
				changed++;
				maxDelta = Math.max(maxDelta, delta);
				const x = (i / 4) % left.width;
				const y = Math.floor(i / 4 / left.width);
				x0 = Math.min(x0, x);
				y0 = Math.min(y0, y);
				x1 = Math.max(x1, x);
				y1 = Math.max(y1, y);
			}
			if (maxDelta <= 1 && changed <= 10) return true;

			// Chromium can snap the same native select glyphs to adjacent
			// device-pixel rows. Require unchanged geometry and selected text,
			// no differences outside its text bounds, and an exact translation.
			if (!nativeLabel) return false;
			const { x, y, width, height } = nativeLabel;
			if (x0 < x || x1 >= x + width || y0 <= y || y1 + 1 >= y + height)
				return false;
			const pixelEqual = (dataA, dataB, i, k) =>
				dataA[i] === dataB[k] &&
				dataA[i + 1] === dataB[k + 1] &&
				dataA[i + 2] === dataB[k + 2] &&
				dataA[i + 3] === dataB[k + 3];
			const exactShift = (dy) => {
				for (let row = y; row < y + height; row++) {
					for (let col = x; col < x + width; col++) {
						const i = (row * left.width + col) * 4;
						const k = i + dy * left.width * 4;
						if (!pixelEqual(left.data, right.data, i, k)) return false;
					}
				}
				return true;
			};
			return exactShift(1) || exactShift(-1);
		},
		{
			sources: [a.png.toString("base64"), b.png.toString("base64")],
			nativeLabel: a.nativeLabel,
		},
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
	// The email preview is a separate document that names its host, so both
	// languages are compared as text. In the captures its frame keeps its place
	// and its background, whether or not it has loaded.
	const mails = await Promise.all(
		["en", "ja"].map(async (language) => {
			const mail = await fetch(new URL("/account?mail=" + language, url), {
				headers: { cookie },
			});
			assert.equal(mail.status, 200);
			const html = await mail.text();
			assert.match(html, /^<!doctype html><html lang="(?:en|ja)">/);
			return html.replaceAll(new URL(url).host, "team.example.test");
		}),
	);
	await page.route(/\/account\?mail=/, (route) =>
		route.fulfill({
			contentType: "text/html",
			body: "<!doctype html><style>html{background:#e8ebea}</style>",
		}),
	);
	const frames = [];
	async function snap(nativeSelect) {
		await page.evaluate(() => document.fonts.ready);
		// Chromium also shifts the labels of the selects that a dialog blurs. The
		// capture of the page without the dialog has compared them.
		await page.evaluate(() => {
			if (document.querySelector("dialog[open]"))
				for (const select of document.querySelectorAll("select"))
					if (!select.closest("dialog")) select.style.color = "transparent";
		});
		await page.evaluate(() =>
			Promise.all([...document.images].map((i) => i.decode())),
		);
		assert.ok(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		);
		const nativeLabel = nativeSelect
			? await nativeSelect.evaluate((select) => {
					const rect = select.getBoundingClientRect();
					const css = getComputedStyle(select);
					const text = select.selectedOptions[0]?.textContent;
					// Only the synthetic empty avatar option in Edit profile.
					if (
						select.value !== "" ||
						text !== "None" ||
						devicePixelRatio !== 1 ||
						rect.width < 100 ||
						rect.height < 30
					)
						return null;
					const font = `${css.fontSize} ${css.fontFamily}`;
					const ctx = document.createElement("canvas").getContext("2d");
					ctx.font = font;
					return {
						bounds: [rect.x, rect.y, rect.width, rect.height],
						style: [font, css.color, css.backgroundColor, css.paddingLeft],
						text,
						x: Math.floor(rect.left + scrollX) + 10,
						y: Math.floor(rect.top + scrollY + rect.height / 2) - 12,
						width: Math.ceil(ctx.measureText(text).width) + 14,
						height: 24,
					};
				})
			: null;
		// Wait for the native dialog and focus ring to finish painting.
		const options = { fullPage: true, animations: "disabled", caret: "hide" };
		let previous = await page.screenshot(options);
		for (let i = 0; i < 8; i++) {
			const next = await page.screenshot(options);
			if (next.equals(previous)) {
				frames.push({ png: next, nativeLabel });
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
			// Pages without scripts can't tell the zone, and the hosts guess apart.
			{ name: "tp-zone", value: "UTC", url },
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
				await page.waitForSelector("a.skip:focus-visible");
				await snap();
				await page.goto(new URL("/account", url).href);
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
				await page
					.getByRole("main")
					.getByRole("link", { name: "Your account" })
					.click();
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
					await snap(
						label === "Edit profile"
							? dialog.getByLabel("Profile image")
							: null,
					);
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
		return { frames, mails };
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
			const { frames, mails } = await capture(browser, actual);
			assert.deepEqual(mails, expected.mails);
			assert.equal(frames.length, expected.frames.length);
			const comparator = await browser.newPage();
			for (const [index, frame] of frames.entries()) {
				const dir = join(cwd, "dist/evidence");
				mkdirSync(dir, { recursive: true });
				writeFileSync(
					join(dir, "reference-" + index + ".png"),
					expected.frames[index].png,
				);
				writeFileSync(join(dir, "generated-" + index + ".png"), frame.png);
				if (await matches(comparator, frame, expected.frames[index])) continue;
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
