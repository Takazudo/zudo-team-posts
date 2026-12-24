import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { bodies, historyFixture } from "./history-fixture.mjs";

const shots = process.env.HISTORY_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const f = await historyFixture();
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const errors = [];
const base = f.url.href + "?view=history&id=" + f.id;
// Where it is about noon now, so that "2 hours ago" is always today.
const ahead = 12 - new Date().getUTCHours();
const noon = "Etc/GMT" + (ahead > 0 ? "-" : "+") + Math.abs(ahead);
try {
	async function open(
		cookie,
		query = "",
		{ width = 1280, height = 860, js = true, scheme = "light" } = {},
	) {
		const context = await browser.newContext({
			viewport: { width, height },
			javaScriptEnabled: js,
			colorScheme: scheme,
			reducedMotion: "reduce",
			timezoneId: noon,
		});
		await context.addCookies([
			{
				name: cookie.split("=")[0],
				value: cookie.slice(cookie.indexOf("=") + 1),
				url: f.url.href,
				httpOnly: true,
			},
			{ name: "tp-zone", value: noon, url: f.url.href },
		]);
		const page = await context.newPage();
		page.setDefaultTimeout(5000);
		page.on("pageerror", (e) => errors.push(e.message));
		const response = await page.goto(base + query);
		return { page, context, status: response.status() };
	}
	const shot = async (page, name) => {
		if (shots)
			await page.screenshot({
				path: shots + "/" + name + ".png",
				fullPage: false,
			});
	};
	const visible = (page, selector) =>
		page.locator(selector).first().isVisible();

	// Reading history works without JavaScript.
	{
		const { page, context, status } = await open(f.cookies.admin, "", {
			js: false,
		});
		assert.equal(status, 200);
		const titles = await page
			.locator(".rail-scroll .event-title")
			.allTextContents();
		assert.deepEqual(titles, [
			"Working draft",
			"Add print schedule",
			"Move the fold east",
			"Published to team",
			"Test the second proof",
			"Add the first map proof",
		]);
		const dates = await page
			.locator(".rail-scroll .date-label")
			.allTextContents();
		assert.deepEqual(dates.slice(0, 2), ["Today", "Yesterday"]);
		assert.match(
			await page.locator(".snapshot .audience").innerText(),
			/^Design\s+Only you and co-editors$/,
		);
		assert.equal(
			await page.locator(".event.head .current").textContent(),
			"Current",
		);
		assert.equal(
			await page.locator(".event.publish .live").textContent(),
			"Published",
		);
		assert.match(
			await page.locator(".reveal").textContent(),
			/Show \d+ autosaves/,
		);
		assert.match(
			await page.locator("#historyPane .snapshot").textContent(),
			/折り目は桟橋の東側に移しました/,
		);
		// The permission change that shared the post stays out of the timeline.
		assert.equal(await page.locator(".rail-scroll .event").count(), 6);
		await page.click("text=All saves");
		assert.ok((await page.locator(".rail-scroll .event.save").count()) >= 3);
		assert.equal(await page.locator(".reveal").count(), 0);
		await page.click(".event:has-text('Published to team') .point");
		await page.click(".switch >> text=Changes");
		const legend = await page.locator(".legend").textContent();
		assert.match(legend, /Published to team.*Working draft/);
		assert.ok((await page.locator(".dline.add").count()) > 0);
		assert.ok((await page.locator(".dline.del").count()) > 0);
		assert.match(
			await page.locator(".dline.add mark").first().textContent(),
			/shifted the crease/,
		);
		// Choose another comparison target without JavaScript.
		const target = await page
			.locator("#history-compare option", { hasText: "Test the second proof" })
			.getAttribute("value");
		await page.selectOption("#history-compare", target);
		await page.click(".comparehead button");
		assert.match(
			await page.locator(".legend").textContent(),
			/Test the second proof.*Published to team/,
		);
		assert.match(page.url(), /mode=changes/);
		await context.close();
	}

	// Unpublished changes link compares the draft with the published version.
	{
		const { page, context } = await open(
			f.cookies.coeditor,
			"&compare=published",
		);
		assert.match(
			await page.locator(".legend").textContent(),
			/Published to team.*Working draft/,
		);
		await shot(page, "changes-1280");
		await context.close();
	}

	// Wide layout keeps the timeline on the right; 800 px collapses to the version strip.
	for (const [width, split] of [
		[1440, true],
		[1024, true],
		[801, true],
		[800, false],
		[390, false],
		[360, false],
	]) {
		const { page, context } = await open(f.cookies.admin, "", { width });
		const pane = await page.locator("#historyPane").boundingBox();
		assert.equal(
			await visible(page, "#timeline"),
			split,
			width + " px timeline",
		);
		assert.equal(
			await visible(page, ".mobileVer"),
			!split,
			width + " px strip",
		);
		if (split) {
			const rail = await page.locator("#timeline").boundingBox();
			assert.ok(rail.x >= pane.x + pane.width - 1, width + " px side by side");
			assert.ok(
				rail.width >= 330 && rail.width <= 386,
				width + " px rail width",
			);
		}
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - innerWidth,
		);
		assert.ok(overflow <= 0, width + " px horizontal overflow " + overflow);
		await shot(page, "history-" + width);
		if (!split) {
			await page.click(".mobileVer");
			await page.waitForURL(/list=1/);
			await page.locator("#timeline").waitFor({ state: "visible" });
			assert.equal(await visible(page, "#historyPane"), false);
			await shot(page, "history-list-" + width);
			await page.click(".event:has-text('Move the fold east') .point");
			await page.waitForURL(/at=v5/);
			await page.locator("#historyPane").waitFor({ state: "visible" });
			assert.match(
				await page.locator(".mobileVer strong").textContent(),
				/Move the fold east/,
			);
		}
		await context.close();
	}

	// Full timeline expands the selected entry inline.
	{
		const { page, context } = await open(
			f.cookies.admin,
			"&layout=rows&at=v5",
			{ scheme: "dark" },
		);
		assert.equal(await page.locator("#inline").count(), 1);
		assert.match(
			await page.locator(".event.chosen .event-note").textContent(),
			/ferry marker/,
		);
		await shot(page, "rows-dark");
		await page.click(".event.chosen .point");
		await page.waitForURL(/fold=1/);
		await page.locator("#inline").waitFor({ state: "detached" });
		await context.close();
	}

	// Restore requires confirmation, appends a draft state and leaves publication alone.
	{
		const before = await f.kit.draft(f.id);
		const { page, context } = await open(f.cookies.admin);
		await page.click(".event:has-text('Test the second proof') .point");
		await page.waitForURL(/at=v3/);
		await page.locator(".checkpoint-note").waitFor();
		assert.match(
			await page.locator(".checkpoint-note").textContent(),
			/still hides the ferry stop/,
		);
		await page.click(".hist-cta");
		await page.waitForURL(/confirm=restore/);
		await page.locator(".history-dialog").waitFor({ state: "visible" });
		await shot(page, "restore-confirm");
		assert.equal((await f.kit.draft(f.id)).revision, before.revision);
		await page.click(".history-dialog button[type=submit]");
		await page.waitForURL(/notice=restored/);
		assert.match(
			await page.locator(".history-notice").textContent(),
			/Restored/,
		);
		const after = await f.kit.draft(f.id);
		assert.equal(after.fields.body, bodies.second);
		assert.equal(after.published, before.published);
		assert.equal(after.head, before.head);
		assert.equal(after.revision, before.revision + 1);
		await page.click("text=All saves");
		await page.waitForURL(/filter=all/);
		await page.locator(".event.save").first().waitFor();
		const titles = await page
			.locator(".rail-scroll .event-title")
			.allTextContents();
		assert.ok(titles.includes("Restored “Test the second proof”"));
		// The replaced working draft is kept as an autosave that can be restored again.
		const saves = (await f.kit.timeline(f.id)).filter((e) => e.kind === "save");
		const kept = await Promise.all(
			saves.map((s) => f.kit.snapshotOf(f.id, { save: s.save })),
		);
		assert.ok(kept.some((s) => s.body === bodies.working));
		await context.close();
	}

	// A restore submitted after someone else edited is refused without changes.
	{
		const { page, context } = await open(
			f.cookies.admin,
			"&at=v1&confirm=restore",
		);
		await f.edit(f.mina, bodies.schedule + "\n\nMina was here.");
		const edited = await f.kit.draft(f.id);
		await page.click(".history-dialog button[type=submit]");
		await page.waitForURL(/notice=stale/);
		assert.match(
			await page.locator(".history-notice.warn").textContent(),
			/changed while you were looking/,
		);
		assert.deepEqual(await f.kit.draft(f.id), edited);
		await context.close();
	}

	// Checkpoint from the history page with name validation.
	{
		const { page, context } = await open(f.cookies.coeditor, "&confirm=save");
		await page.fill(".history-dialog input[name=name]", "Mina's pass");
		await page.fill(
			".history-dialog textarea[name=notes]",
			"Checked the pier.",
		);
		await page.click(".history-dialog button[type=submit]");
		await page.waitForURL(/notice=saved/);
		assert.match(await page.locator(".history-notice").textContent(), /saved/);
		assert.equal(
			await page.locator(".event.head .event-title").textContent(),
			"Mina's pass",
		);
		// Nothing new to save: the action becomes a hint instead of a doomed form.
		assert.match(
			await page.locator(".save-hint").textContent(),
			/No changes since “Mina's pass”/,
		);
		assert.equal(await page.locator("a[href*='confirm=save']").count(), 0);
		await context.close();
	}

	// Readers who are not editors cannot discover the history.
	{
		const denied = await fetch(base, { headers: { Cookie: f.cookies.reader } });
		assert.equal(denied.status, 404);
		assert.equal(await denied.text(), "");
		assert.equal((await fetch(base)).status, 401);
		const foreign = await fetch(base, {
			method: "POST",
			headers: {
				Origin: "https://example.invalid",
				Cookie: f.cookies.admin,
				"Content-Type": "application/x-www-form-urlencoded",
			},
			body: "action=restore&at=v1&revision=0&key=k",
			redirect: "manual",
		});
		assert.equal(foreign.status, 403);
		const sneaky = await fetch(base, {
			method: "POST",
			headers: {
				Origin: f.url.origin,
				Cookie: f.cookies.reader,
				"Content-Type": "application/x-www-form-urlencoded",
			},
			body: new URLSearchParams({
				action: "restore",
				at: "v1",
				revision: String((await f.kit.draft(f.id)).revision),
				key: crypto.randomUUID(),
			}),
			redirect: "manual",
		});
		assert.equal(sneaky.status, 404);
	}
	assert.deepEqual(errors, []);
	console.log("history browser checks passed");
} finally {
	await browser.close();
	await f.mf.dispose();
}
