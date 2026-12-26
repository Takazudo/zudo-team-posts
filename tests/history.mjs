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
	const typed = async (page) =>
		(await page.locator("#mount .cm-line").allTextContents()).join("\n");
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
			"Unsaved changes",
			"Add print schedule",
			"Move the fold east",
			"Edited the title or summary and 2 sections",
			"Test the second proof",
			"Add the first map proof",
		]);
		const dates = await page
			.locator(".rail-scroll .date-label")
			.allTextContents();
		assert.deepEqual(dates.slice(0, 2), ["Today", "Yesterday"]);
		const live = page.locator(".event", { has: page.locator(".live") });
		assert.equal(await live.count(), 1);
		assert.match(await live.textContent(), /Version 3/);
		assert.match(
			await page.locator(".snapshot .audience").innerText(),
			/^Design\s+Only you$/,
		);
		assert.match(
			await page.locator("#historyPane .snapshot").textContent(),
			/折り目は桟橋の東側に移しました/,
		);
		// The permission change that shared the post stays out of the timeline.
		assert.equal(await page.locator(".rail-scroll .event").count(), 6);
		assert.match(
			await page.locator(".event.is-unsaved .num").textContent(),
			/\+1.*−1/,
		);
		await page.click(".event:has(.live) .point");
		await page.click(".switch >> text=Changes");
		assert.match(
			await page.locator(".legend").textContent(),
			/Test the second proof.*Edited the title or summary/,
			"a version is compared with the one before it",
		);
		await page.selectOption("#historyCompare", "draft");
		await page.click(".comparehead button");
		const legend = await page.locator(".legend").textContent();
		assert.match(legend, /Edited the title or summary and 2 sections.*Unsaved changes/);
		assert.ok((await page.locator(".dline.add").count()) > 0);
		assert.ok((await page.locator(".dline.del").count()) > 0);
		assert.match(
			await page.locator(".dline.add mark").first().textContent(),
			/shifted the crease/,
		);
		// Choose another comparison target without JavaScript.
		const target = await page
			.locator("#historyCompare option", { hasText: "Add the first map proof" })
			.getAttribute("value");
		await page.selectOption("#historyCompare", target);
		await page.click(".comparehead button");
		assert.match(
			await page.locator(".legend").textContent(),
			/Add the first map proof.*Edited the title or summary/,
		);
		assert.match(page.url(), /mode=changes/);
		await context.close();
	}

	// The "Not updated yet" link compares the newest version with the published one.
	{
		const { page, context } = await open(
			f.cookies.coeditor,
			"&compare=published",
		);
		assert.match(
			await page.locator(".legend").textContent(),
			/Edited the title or summary and 2 sections.*Add print schedule/,
		);
		await shot(page, "changes-1280");
		// Copied lines are only text, without their numbers and signs.
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await page.evaluate(() =>
			getSelection().selectAllChildren(document.querySelector(".diffbox")),
		);
		await page.keyboard.press("ControlOrMeta+c");
		const lines = await page.evaluate(() => navigator.clipboard.readText());
		assert.match(
			lines,
			/^We kept the pier where it was\.\nWe kept the pier where it was and shifted/m,
		);
		assert.doesNotMatch(lines, /^(\d+$|[+-]$|Added|Removed)/m);
		await context.close();
	}

	// Nobody sees what somebody else hasn't saved.
	{
		const { page, context } = await open(f.cookies.coeditor);
		assert.equal(await page.locator(".event.is-unsaved").count(), 0);
		assert.doesNotMatch(await page.content(), /折り目/);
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
			await visible(page, "#historyTimeline"),
			split,
			width + " px timeline",
		);
		assert.equal(
			await visible(page, ".mobileVer"),
			!split,
			width + " px strip",
		);
		if (split) {
			const rail = await page.locator("#historyTimeline").boundingBox();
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
			await page.locator("#historyTimeline").waitFor({ state: "visible" });
			assert.equal(await visible(page, "#historyPane"), false);
			await shot(page, "history-list-" + width);
			await page.click(".event:has-text('Move the fold east') .point");
			await page.waitForURL(/at=v4/);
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
			"&layout=rows&at=v4",
			{ scheme: "dark" },
		);
		assert.equal(await page.locator("#historyInline").count(), 1);
		assert.match(
			await page.locator(".event.chosen .event-note").textContent(),
			/ferry marker/,
		);
		await shot(page, "rows-dark");
		await page.click(".event.chosen .point");
		await page.waitForURL(/fold=1/);
		await page.locator("#historyInline").waitFor({ state: "detached" });
		await context.close();
	}

	// The keyboard scrolls a long version. Safari only does that for a box with a tabindex.
	for (const [name, query] of [
		["Preview", "&at=v3"],
		["Changes", "&at=v3&mode=changes"],
	]) {
		const { page, context } = await open(f.cookies.admin, query, {
			height: 360,
		});
		const text = page.getByRole("region", { name, exact: true });
		assert.equal(await text.getAttribute("tabindex"), "0");
		await text.focus();
		await page.keyboard.press("PageDown");
		await page.waitForFunction(
			() => document.querySelector("#historyBody").scrollTop > 100,
		);
		await context.close();
	}

	// A long comparison scrolls in its box and not the page, numbers stay on one
	// line, and paper shows all of it.
	{
		const lines = (word) =>
			Array.from({ length: 1100 }, (_, i) => word + " " + i).join("\n");
		const save = async (id, body, name) => {
			const { revision } = id ? await f.kit.draft(id) : { revision: 0 };
			const fields = { title: "Long", summary: "", topic: "", body };
			const saved = await f.kit.sync(id, { revision, fields, key: crypto.randomUUID() });
			const state = await f.kit.draft(saved.id);
			await f.kit.checkpoint(saved.id, {
				head: state.head,
				revision: state.revision,
				name,
				notes: "",
				key: crypto.randomUUID(),
			});
			return saved.id;
		};
		const id = await save(undefined, lines("one"), "");
		await save(id, lines("one") + "\n" + lines("two"), "版の長い名前は鉛筆に隠れません。".repeat(5));
		for (const layout of ["", "&layout=rows"]) {
			const { page, context } = await open(f.cookies.admin);
			await page.goto(f.url.href + "?view=history&id=" + id + "&mode=changes" + layout);
			assert.equal(
				await page.evaluate(() => document.documentElement.scrollHeight - innerHeight),
				0,
			);
			const heights = await page
				.locator(".dline")
				.evaluateAll((rows) => [rows[3], rows[1100], rows.at(-1)].map((row) => row.offsetHeight));
			assert.equal(new Set(heights).size, 1, String(heights));
			// The pencil lies neither on the name nor on the arrow.
			const covered = await page
				.locator(".event")
				.first()
				.evaluate((event) => {
					const pencil = event.querySelector(".add-comment svg").getBoundingClientRect();
					const name = document.createRange();
					name.selectNodeContents(event.querySelector(".event-title"));
					const arrows = [...event.querySelectorAll(".point > svg")];
					return [...name.getClientRects(), ...arrows.map((svg) => svg.getBoundingClientRect())].filter(
						(box) =>
							box.right > pencil.left &&
							box.left < pencil.right &&
							box.bottom > pencil.top &&
							box.top < pencil.bottom,
					).length;
				});
			assert.equal(covered, 0);
			await page.emulateMedia({ media: "print" });
			const cut = await page.locator("#historyBody").evaluate((body) => {
				const found = [];
				for (let box = body; box; box = box.parentElement)
					if (
						box.scrollHeight > box.clientHeight + 1 &&
						getComputedStyle(box).overflowY !== "visible"
					)
						found.push(box.id || box.className || box.tagName);
				return found;
			});
			assert.deepEqual(cut, []);
			await context.close();
		}
	}

	// Restore puts a version in the editor. Nothing is saved, and there is a way back.
	{
		const before = await f.kit.draft(f.id);
		const { page, context } = await open(f.cookies.admin);
		await page.click(".event:has-text('Test the second proof') .point");
		await page.waitForURL(/at=v2/);
		await page.locator(".checkpoint-note").waitFor();
		assert.match(
			await page.locator(".checkpoint-note").textContent(),
			/still hides the ferry stop/,
		);
		await page.click(".hist-cta");
		await page.waitForSelector(".cm-content");
		await page.locator(".toast", { hasText: "Version 2 is in the editor" }).waitFor();
		assert.doesNotMatch(page.url(), /restore=/);
		assert.equal(await typed(page), bodies.second);
		await shot(page, "restored");
		await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
		assert.equal(await typed(page), bodies.working);
		await page.waitForSelector('#backup[data-state="synced"]');
		const after = await f.kit.draft(f.id);
		assert.deepEqual(after.fields, before.fields);
		assert.equal(after.head, before.head);
		assert.equal(after.published, before.published);
		await context.close();
	}

	// The text of a version looks as it does in the post.
	{
		const { id } = await f.kit.sync(undefined, {
			revision: 0,
			fields: {
				title: "Large headings",
				summary: "",
				topic: "",
				body: "Read [the plan](https://example.test/plan).\n\n# A heading as large as they get",
			},
			key: crypto.randomUUID(),
		});
		const { head, revision } = await f.kit.draft(id);
		const key = crypto.randomUUID();
		await f.kit.checkpoint(id, { head, revision, name: "", notes: "", key });
		await f.kit.publish(id, { head: 1, key: crypto.randomUUID() });
		const { page, context } = await open(f.cookies.admin);
		const look = async (view) => {
			await page.goto(f.url.href + "?view=" + view + "&id=" + id);
			return page
				.locator(".article-body :is(a, h1)")
				.evaluateAll((nodes) =>
					nodes.map((node) => {
						const style = getComputedStyle(node);
						return [style.textDecorationLine, style.fontSize, style.fontWeight, style.margin];
					}),
				);
		};
		const post = await look("post");
		assert.equal(post[0][0], "underline");
		assert.equal(post.length, 2);
		assert.deepEqual(await look("history"), post);
		await context.close();
	}

	// Save and a comment from the history page, without JavaScript.
	{
		const { page, context } = await open(f.cookies.admin, "", { js: false });
		await page.click(".hist-cta button");
		await page.waitForURL(/notice=saved/);
		assert.match(await page.locator(".history-notice").textContent(), /Saved/);
		assert.equal(await page.locator(".event.is-unsaved").count(), 0);
		const newest = page.locator(".rail-scroll .event").first();
		assert.match(await newest.textContent(), /Edited “Print schedule”.*Version 6/);
		await newest.locator(".add-comment").click();
		await page.fill(".edit-comment input[name=name]", "日本語の一文");
		await shot(page, "history-comment");
		await page.click(".edit-comment button");
		await page.waitForURL(/notice=comment/);
		assert.equal(
			await page.locator(".rail-scroll .event-title").first().textContent(),
			"日本語の一文",
		);
		await context.close();
	}

	// With a newer version by somebody else, the editor combines the two first.
	{
		await f.edit(f.mina, bodies.working + "\n\nMina was here.");
		await f.edit(f.kit, "Kit goes first.\n\n" + bodies.working);
		const state = await f.mina.draft(f.id);
		await f.mina.checkpoint(f.id, {
			head: state.head,
			revision: state.revision,
			key: crypto.randomUUID(),
		});
		const { page, context } = await open(f.cookies.admin);
		assert.equal(await page.locator(".hist-cta").textContent(), "Combine in the editor");
		await page.click(".hist-cta");
		await page.waitForSelector(".cm-content");
		await page.click("#save");
		await page.locator(".toast", { hasText: "Saved as version 8" }).waitFor();
		const saved = await f.kit.draft(f.id);
		assert.match(saved.headFields.body, /^Kit goes first[\s\S]*Mina was here\.$/);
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
			body: "action=checkpoint&head=0&revision=0&key=k",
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
				action: "checkpoint",
				head: "8",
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
