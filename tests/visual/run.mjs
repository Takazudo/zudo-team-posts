import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { chromium } from "playwright";
import { frozen, gatePassword, closedFixture, signedIn, visualFixture } from "./fixture.mjs";
import { denied, schemes, screens } from "./screens.mjs";

// Tolerance policy (docs: tests/visual/README.md). A pixel differs when any
// channel moves by more than `channel`; a capture fails when more than
// `pixels` pixels differ or its size changes. The pinned container renders
// byte-identical captures, and one changed glyph moves about 90 pixels.
export const tolerance = { channel: 16, pixels: 8 };
const update = process.argv.includes("--update");
const root = resolve("tests/visual/baselines");
const out = resolve("dist/visual");
const known = JSON.parse(
	readFileSync(new URL("./known-issues.json", import.meta.url)),
);
const axeSource = readFileSync(
	createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
	"utf8",
);
const [shard, shards] = (process.env.VISUAL_SHARD ?? "1/1")
	.split("/")
	.map(Number);
const mine = screens.filter((_, i) => i % shards === shard - 1);
// Shards may share one output folder, so only an unsharded run clears it.
if (shards === 1) rmSync(out, { recursive: true, force: true });

const started = Date.now();
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const fixture = await visualFixture();
const report = {
	tolerance,
	shard: `${shard}/${shards}`,
	browser: browser.version(),
	captures: [],
	a11y: [],
	keyboard: [],
	denied: [],
	failures: [],
};
const fail = (message) => report.failures.push(message);
const closed = mine.some(({ server }) => server === "closed")
	? await closedFixture()
	: null;
const cookieOf = ({ role, server }) =>
	role === "guest"
		? null
		: (server === "closed" ? closed : fixture).cookies[role];
const originOf = (screen) =>
	screen.server === "gate"
		? fixture.gateUrl
		: screen.server === "closed"
			? closed.url
			: fixture.url;
const urlOf = (screen) =>
	new URL(fixture.paths[screen.path], originOf(screen)).href;
const comparer = await browser.newPage();

// Japanese falls back to system fonts, so record which one rendered the
// baselines and refuse to capture when it would draw missing-glyph boxes.
try {
	report.cjkFont = execFileSync(
		"fc-match",
		["-f", "%{family[0]} %{fontversion} %{file}", ":lang=ja"],
		{ encoding: "utf8" },
	);
} catch {
	report.cjkFont = "unknown (fc-match unavailable)";
}
const tofu = await comparer.evaluate((text) => {
	const draw = (ch) => {
		const canvas = new OffscreenCanvas(40, 40);
		const context = canvas.getContext("2d");
		context.font = "32px Inter, sans-serif";
		context.fillText(ch, 2, 32);
		return context.getImageData(0, 0, 40, 40).data.join();
	};
	const missing = draw("\u{10FFFD}");
	return [...text].filter((ch) => draw(ch) === missing);
}, "海と川を刷り分ける生成りの紙で青を二色に記録折り目は桟橋東側移空");
if (tofu.length) fail(`CJK glyphs render as missing boxes: ${tofu.join("")}`);

async function compare(actual, baseline) {
	return comparer.evaluate(
		async ({ a, b, channel }) => {
			const load = async (data) =>
				createImageBitmap(
					await (await fetch("data:image/png;base64," + data)).blob(),
				);
			const [x, y] = await Promise.all([load(a), load(b)]);
			if (x.width !== y.width || x.height !== y.height)
				return {
					size: [
						[x.width, x.height],
						[y.width, y.height],
					],
				};
			const pixels = (bitmap) => {
				const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
				const context = canvas.getContext("2d");
				context.drawImage(bitmap, 0, 0);
				return context.getImageData(0, 0, bitmap.width, bitmap.height);
			};
			const p = pixels(x),
				q = pixels(y);
			const diff = new ImageData(x.width, x.height);
			let changed = 0;
			for (let i = 0; i < p.data.length; i += 4) {
				const delta = Math.max(
					Math.abs(p.data[i] - q.data[i]),
					Math.abs(p.data[i + 1] - q.data[i + 1]),
					Math.abs(p.data[i + 2] - q.data[i + 2]),
				);
				if (delta > channel) {
					changed++;
					diff.data.set([255, 0, 80, 255], i);
				} else {
					// Faded copy of the baseline for orientation.
					const grey = (q.data[i] + q.data[i + 1] + q.data[i + 2]) / 3;
					const v = 255 - (255 - grey) * 0.25;
					diff.data.set([v, v, v, 255], i);
				}
			}
			let image = null;
			if (changed) {
				const canvas = new OffscreenCanvas(x.width, x.height);
				canvas.getContext("2d").putImageData(diff, 0, 0);
				const blob = await canvas.convertToBlob({ type: "image/png" });
				const bytes = new Uint8Array(await blob.arrayBuffer());
				let text = "";
				for (let i = 0; i < bytes.length; i += 32768)
					text += String.fromCharCode(...bytes.subarray(i, i + 32768));
				image = btoa(text);
			}
			return { changed, total: x.width * x.height, image };
		},
		{
			a: actual.toString("base64"),
			b: baseline.toString("base64"),
			channel: tolerance.channel,
		},
	);
}

async function settle(page, state) {
	await page.evaluate(async (end) => {
		await document.fonts.ready;
		// "end" shows the fixed shell as a reader sees it after scrolling.
		window.scrollTo(0, end ? document.documentElement.scrollHeight : 0);
		await new Promise((done) =>
			requestAnimationFrame(() => requestAnimationFrame(done)),
		);
	}, state === "end");
}

async function applyState(page, { state, query, layout }) {
	if (state === "search") {
		const icon = page.locator("[data-search-open]");
		if (await icon.isVisible()) await icon.click();
		await page.getByRole("textbox", { name: "Search posts" }).fill(query);
		await page.locator("[data-total]", { hasText: /post/ }).waitFor();
		if (layout)
			await page
				.locator("[data-arrange]")
				.getByRole("button", { name: layout })
				.click();
	}
	if (state === "drawer") {
		await page.getByRole("button", { name: "Open navigation" }).click();
		await page.locator("dialog[data-drawer][open]").waitFor();
	}
	if (state === "new-collection") {
		const menu = page.getByRole("button", { name: "Open navigation" });
		if (await menu.isVisible()) await menu.click();
		await page.locator("nav summary", { hasText: "New collection" }).click();
	}
	if (state === "rename-collection") {
		await page.getByRole("button", { name: "Rename", exact: true }).click();
		await page.getByRole("dialog", { name: "Rename this collection" }).waitFor();
	}
	if (state === "invite" || state === "sent-email") {
		// Invitations keep real times, which must not show in a baseline.
		await page.evaluate(() => {
			for (const time of document.querySelectorAll("time"))
				time.textContent = "12:00";
		});
		await page
			.getByRole("button", {
				name:
					state === "invite"
						? "Invite member"
						: "View email to aki@example.test",
			})
			.click();
		const dialog = page.getByRole("dialog");
		await dialog.waitFor();
		if (state === "invite") await dialog.getByLabel("日本語").check();
		// The frame loads when it is first shown.
		await page
			.frameLocator("dialog[open] .mail-view iframe:visible")
			.locator("h1")
			.waitFor();
		await page.waitForLoadState("networkidle");
	}
	if (state === "delete-post") {
		await page.getByRole("button", { name: "Delete Weekly print queue" }).click();
		await page.getByRole("dialog", { name: "Delete this post?" }).waitFor();
	}
	if (state === "delete-comment") {
		await page
			.getByRole("button", { name: "Delete the comment by Mina Sato" })
			.click();
		await page.getByRole("dialog", { name: "Delete this comment?" }).waitFor();
	}
	if (state === "more") {
		await page.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: /^Delete this post/ }).waitFor();
	}
	if (state === "revoke") {
		await page
			.getByRole("button", { name: "Revoke access for Mina Sato" })
			.click();
		await page.getByRole("dialog", { name: "Revoke access?" }).waitFor();
	}
	if (state === "transfer") {
		await page
			.getByRole("button", { name: "Transfer admin" })
			.first()
			.click();
		await page.getByRole("dialog", { name: "Transfer admin" }).waitFor();
	}
	if (state === "close") {
		await page.getByRole("button", { name: "Delete team" }).click();
		await page.getByRole("dialog", { name: "Delete this team?" }).waitFor();
	}
	if (state === "close" || state === "closed")
		// These dates follow the real clock.
		await page.evaluate(() => {
			const walker = document.createTreeWalker(
				document.querySelector("#close-dialog, main.closed"),
				NodeFilter.SHOW_TEXT,
			);
			while (walker.nextNode())
				walker.currentNode.data = walker.currentNode.data.replace(
					/\b(January|February|March|April|May|June|July|August|September|October|November|December) \d+/,
					"March 21",
				);
		});
	if (state === "leave") {
		await page.getByRole("button", { name: "Delete account" }).click();
		await page.getByRole("dialog", { name: "Delete your account?" }).waitFor();
	}
	if (state === "left") {
		await page.context().addCookies([
			{ name: "tp-left", value: "keep", url: page.url() },
		]);
		await page.reload();
		await page
			.getByRole("heading", { name: "Your account is deleted" })
			.waitFor();
		await page.evaluate(() => document.fonts.ready);
	}
	if (state === "revoked")
		// The access is revoked while the fixture is built, at the real time.
		await page.locator("#members time").evaluate((time) => {
			time.textContent = "Mar 14";
		});
	if (state === "theme") {
		await page.getByRole("button", { name: "Appearance", exact: true }).click();
		await page.getByRole("dialog", { name: "Appearance" }).waitFor();
	}
	if (state === "gate-error") {
		await page.getByLabel("Password").fill("incorrect password");
		await page.getByRole("button", { name: "Enter site" }).click();
		await page.getByRole("alert").waitFor();
	}
	if (state === "gate-logout") {
		await page.getByLabel("Password").fill(gatePassword);
		await page.getByRole("button", { name: "Enter site" }).click();
		await page.waitForURL(/\/account\?back=/);
		await page.getByRole("button", { name: "Lock site" }).click();
		await page.waitForURL(/\/__site-gate$/);
		await page.waitForLoadState("networkidle");
	}
}

async function audit(page, screen, scheme, width) {
	await page.addScriptTag({ content: axeSource });
	const result = await page.evaluate(() =>
		globalThis.axe.run(document, {
			runOnly: {
				type: "tag",
				values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
			},
			resultTypes: ["violations"],
		}),
	);
	for (const v of result.violations) {
		const key = `${screen.id}|${v.id}`;
		const entry = {
			screen: screen.id,
			scheme,
			width,
			rule: v.id,
			impact: v.impact,
			help: v.help,
			nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
			known: known.a11y[key] ?? known.a11y[`*|${v.id}`] ?? null,
		};
		report.a11y.push(entry);
		if (!entry.known)
			fail(`a11y ${key} ${scheme} ${width}: ${v.help} (${entry.nodes[0]})`);
	}
}

async function keyboard(page, screen) {
	const steps = [];
	for (let i = 0; i < 12; i++) {
		await page.keyboard.press("Tab");
		const step = await page.evaluate(() => {
			const el = document.activeElement;
			if (!el || el === document.body) return null;
			const rect = el.getBoundingClientRect();
			const style = getComputedStyle(el);
			const ring =
				(style.outlineStyle !== "none" &&
					Number.parseFloat(style.outlineWidth) > 0) ||
				style.boxShadow !== "none";
			return {
				name:
					el.tagName.toLowerCase() +
					(el.getAttribute("aria-label")
						? `[${el.getAttribute("aria-label")}]`
						: `:${(el.textContent ?? "").trim().slice(0, 24)}`),
				visible: rect.width > 0 && rect.height > 0,
				focusVisible: el.matches(":focus-visible"),
				ring,
			};
		});
		if (!step) break;
		steps.push(step);
	}
	const problems = [];
	if (!steps.length) problems.push("Tab reaches no control");
	for (const s of steps) {
		if (!s.visible) problems.push(`hidden focus target ${s.name}`);
		// Focus inside a frame is drawn by the page in it, here the browser's own ring.
		else if (!s.name.startsWith("iframe") && (!s.focusVisible || !s.ring))
			problems.push(`no focus ring on ${s.name}`);
	}
	report.keyboard.push({ screen: screen.id, steps, problems });
	for (const p of problems) {
		const key = `${screen.id}|${p}`;
		if (!known.keyboard[key]) fail(`keyboard ${key}`);
	}
}

try {
	for (const rule of denied) {
		const url = new URL(fixture.paths[rule.path], fixture.url).href;
		const response = await fetch(url, {
			headers: rule.role === "guest" ? {} : { cookie: cookieOf(rule.role) },
			redirect: "manual",
		});
		const ok = rule.status
			? rule.status.includes(response.status)
			: response.status >= 400;
		report.denied.push({ ...rule, status: response.status, ok });
		if (!ok)
			fail(`denied ${rule.role} ${rule.path} returned ${response.status}`);
	}
	for (const screen of mine) {
		const context = await signedIn(
			browser,
			originOf(screen),
			screen.path === "confirmGoogle" ? await fixture.confirmationCookie() : cookieOf(screen),
			{
				reducedMotion: "reduce",
				locale: "en-US",
				timezoneId: "UTC",
				bypassCSP: true,
			},
		);
		if (screen.theme)
			await context.addInitScript(
				(theme) => localStorage.setItem("team-posts:theme", theme),
				screen.theme + ":system",
			);
		const page = await context.newPage();
		// The mail names the site, and the fixture's port changes.
		await page.route("**/account?mail=*", async (route) => {
			const response = await route.fetch();
			const body = await response.text();
			await route.fulfill({
				response,
				body: body
					.replaceAll(fixture.url.origin, "https://team.example.test")
					.replaceAll(fixture.url.host, "team.example.test"),
			});
		});
		await page.clock.setFixedTime(new Date((frozen + 86400) * 1000));
		const errors = [];
		page.on("pageerror", (e) => errors.push(e.message));
		for (const scheme of schemes) {
			await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
			for (const width of screen.widths) {
				await page.setViewportSize({ width, height: 900 });
				const response = await page.goto(urlOf(screen), {
					waitUntil: "networkidle",
				});
				assert.equal(
					response.status(),
					screen.status ?? 200,
					`${screen.id} ${width}`,
				);
				if (screen.state) await applyState(page, screen);
				await settle(page, screen.state);
				const name = `${screen.id}/${scheme}-${width}.png`;
				const shot = await page.screenshot({
					fullPage: screen.state !== "end",
					animations: "disabled",
					caret: "hide",
				});
				const overflow = await page.evaluate(
					() => document.documentElement.scrollWidth - innerWidth,
				);
				mkdirSync(dirname(`${out}/actual/${name}`), { recursive: true });
				writeFileSync(`${out}/actual/${name}`, shot);
				const capture = {
					screen: screen.id,
					role: screen.role,
					path: screen.path,
					state: screen.state ?? null,
					scheme,
					width,
					name,
					overflow,
					status: "new",
				};
				if (overflow > 0) fail(`overflow ${name} by ${overflow}px`);
				const baseline = `${root}/${name}`;
				if (update) {
					mkdirSync(dirname(baseline), { recursive: true });
					copyFileSync(`${out}/actual/${name}`, baseline);
					capture.status = "updated";
				} else if (!existsSync(baseline)) {
					fail(`missing baseline ${name}`);
				} else {
					const result = await compare(shot, readFileSync(baseline));
					mkdirSync(dirname(`${out}/baseline/${name}`), { recursive: true });
					copyFileSync(baseline, `${out}/baseline/${name}`);
					if (result.size) {
						capture.status = "size";
						capture.size = result.size;
						fail(`size ${name} ${JSON.stringify(result.size)}`);
					} else {
						capture.changed = result.changed;
						capture.ratio = result.changed / result.total;
						capture.status =
							result.changed > tolerance.pixels
								? "changed"
								: result.changed
									? "within"
									: "same";
						if (result.image) {
							mkdirSync(dirname(`${out}/diff/${name}`), { recursive: true });
							writeFileSync(
								`${out}/diff/${name}`,
								Buffer.from(result.image, "base64"),
							);
						}
						if (capture.status === "changed")
							fail(`changed ${name}: ${result.changed} pixels`);
					}
				}
				report.captures.push(capture);
				if (width === screen.widths[0] || width === screen.widths.at(-1))
					await audit(page, screen, scheme, width);
			}
		}
		await page.emulateMedia({ colorScheme: "light" });
		await page.setViewportSize({
			width: screen.state ? screen.widths[0] : 1440,
			height: 900,
		});
		await page.goto(urlOf(screen), { waitUntil: "networkidle" });
		if (screen.state) await applyState(page, screen);
		await keyboard(page, screen);
		for (const message of errors)
			fail(`page error on ${screen.id}: ${message}`);
		await context.close();
	}
} catch (error) {
	fail("stopped early: " + error.message);
	throw error;
} finally {
	report.seconds = Math.round((Date.now() - started) / 1000);
	mkdirSync(out, { recursive: true });
	writeFileSync(
		`${out}/report-${shard}.json`,
		JSON.stringify(report, null, "\t"),
	);
	await browser.close();
	await fixture.mf.dispose();
	await fixture.gate.dispose();
	await closed?.mf.dispose();
}
console.log(
	`Visual shard ${shard}/${shards}: ${report.captures.length} captures, ${report.a11y.length} a11y findings, ${report.failures.length} failures in ${report.seconds}s`,
);
for (const f of report.failures) console.log("FAIL", f);
if (report.failures.length) process.exitCode = 1;
