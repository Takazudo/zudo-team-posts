import assert from "node:assert/strict";
import { memberArticles } from "../packages/zudo-team-posts/dist/server.js";
export async function exerciseReading(mf, context, cookie) {
	const url = await mf.ready;
	const articles = memberArticles(
		await mf.getBindings(),
		new Request(url, {
			method: "POST",
			headers: { origin: url.origin, cookie },
		}),
	);
	await articles.save(
		{
			title: "Team updates · 読書",
			body: "## 更新\nThis week",
			topic: "Notes",
		},
		{ expected: 0, key: "week", publish: true },
	);
	const page = await context.newPage();
	await page.goto(url.href + "?view=feed");
	for (const width of [
		360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281, 1440,
	]) {
		await page.setViewportSize({ width, height: 900 });
		assert.equal(
			await page.evaluate(() => document.documentElement.scrollWidth),
			width,
		);
		const sizes = await page.evaluate(() =>
			[".hero h1", ".posts h3"].map((selector) =>
				parseFloat(getComputedStyle(document.querySelector(selector)).fontSize),
			),
		);
		const hero =
			width <= 740
				? 29.6
				: width < 1024
					? 32
					: Math.min(52, Math.max(36.8, width * 0.0355));
		const title =
			width <= 740 ? 18.72 : Math.min(23.84, Math.max(19.2, width * 0.0167));
		assert.ok(Math.abs(sizes[0] - hero) < 0.01, "Hero type at " + width);
		assert.ok(Math.abs(sizes[1] - title) < 0.01, "Blog type at " + width);
	}
	// Without scripting nothing could remember a layout, so there is no control.
	assert.equal(await page.locator("[data-layouts]").isVisible(), false);
	await page.locator('[data-layout="blog"] article').first().waitFor();
	await page.getByRole("button", { name: "Star · 0", exact: true }).click();
	await page.getByRole("button", { name: "Unstar · 1", exact: true }).waitFor();
	await page
		.getByRole("link", { name: "Team updates · 読書", exact: true })
		.click();
	await page.getByRole("link", { name: "更新", exact: true }).click();
	assert.equal(decodeURIComponent(new URL(page.url()).hash), "#更新");
	await page.getByRole("banner").getByRole("link", { name: "My profile" }).click();
	await page.locator("main summary").first().click();
	await page.locator("main input[name=name]").fill("Reading");
	await page.locator("main button[value=create]").click();
	await page.getByRole("button", { name: "Make private" }).click();
	await page.getByRole("button", { name: "Share with team" }).waitFor();
	await page.getByRole("banner").getByRole("link", { name: "My profile" }).click();
	await page.getByRole("link", { name: "View as teammate" }).click();
	assert.equal(await page.locator("main [data-private=true]").count(), 0);
	await page.getByRole("link", { name: "Exit preview" }).click();
	assert.equal(await page.locator("main [data-private=true]").count(), 1);
	await page.getByRole("link", { name: "Images", exact: true }).click();
	await page.getByText("No images yet.").waitFor();
	await page.locator("input[name=label]").fill("Team icon");
	await page
		.locator("input[type=file]")
		.setInputFiles("scripts/studio/zudo-team-posts-slack.png");
	await page.getByRole("button", { name: "Upload PNG" }).click();
	await page.getByAltText("Team icon").evaluate((img) => img.decode());
	// The list shows its small copy.
	assert.equal(
		await page.getByAltText("Team icon").evaluate((img) => img.naturalWidth),
		192,
	);
	await page
		.getByRole("article")
		.filter({ hasText: "Team icon" })
		.getByText("Not used")
		.waitFor();
	assert.equal(await page.getByText("No images yet.").count(), 0);
	// Missing and hidden views share a not-found page inside the reader shell (#74).
	const missing = await page.goto(url.href + "?view=collection&id=missing");
	assert.equal(missing.status(), 404);
	await page.getByRole("heading", { name: "Not available" }).waitFor();
	await page.getByRole("banner").getByRole("link", { name: "My profile" }).waitFor();
	await page
		.locator("main")
		.getByRole("link", { name: "Team feed" })
		.first()
		.click();
	await page.waitForURL(/view=feed/);
	await page.close();
	await exerciseNavigation(context, url);
	await exerciseEnhancements(context, articles, url);
	console.log("Packaged reading, collection and media forms passed");
}

async function exerciseNavigation(context, url) {
	const enabled = await context.browser().newContext({
		storageState: await context.storageState(),
	});
	const page = await enabled.newPage();
	page.setDefaultTimeout(8000);
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto(url.href + "?view=feed");
	await page.evaluate(() => {
		window.tpSameDocument = true;
		document.querySelector(".tp > header").tpMarker = true;
		document.querySelector(".tp > .rail").tpMarker = true;
	});
	const persisted = () =>
		page.evaluate(() => ({
			document: window.tpSameDocument === true,
			header: document.querySelector(".tp > header").tpMarker === true,
			rail: document.querySelector(".tp > .rail").tpMarker === true,
			current: document
				.querySelector('.rail a[aria-current="page"]')
				?.getAttribute("href"),
			labels: document.querySelectorAll(".rail a > .nav-label").length,
			links: document.querySelectorAll(".rail a").length,
		}));
	const rail = page.locator(".tp > .rail");
	await rail.getByRole("link", { name: "Starred", exact: true }).click();
	await page.waitForURL(/view=starred/);
	await page
		.locator('.rail a[aria-current="page"][href="/?view=starred"]')
		.waitFor();
	let state = await persisted();
	assert.deepEqual(
		[state.document, state.header, state.rail, state.current],
		[true, true, true, "/?view=starred"],
		"Header and rail persist across a swap",
	);
	assert.equal(state.labels, state.links, "Rail labels wrap exactly once");
	await page.getByRole("button", { name: "Compact navigation" }).click();
	assert.equal(
		await page
			.locator("[data-reader]")
			.evaluate((el) => el.classList.contains("icons")),
		true,
		"Rail controls answer once after a swap",
	);
	await page.getByRole("button", { name: "Expand navigation" }).click();
	await page.goBack();
	await page.waitForURL(/view=feed/);
	await page
		.locator('.rail a[aria-current="page"][href="/?view=feed"]')
		.waitFor();
	state = await persisted();
	assert.equal(state.document, true, "Back stays in the same document");
	await page.locator(".tp > header input[name=q]").fill("Team");
	await page.locator(".tp > header input[name=q]").press("Enter");
	await page.waitForURL(/q=Team/);
	assert.equal((await persisted()).document, true, "Search swaps in place");
	assert.equal(
		await page.locator(".tp > header input[name=q]").inputValue(),
		"Team",
	);
	await page.setViewportSize({ width: 390, height: 780 });
	await page.getByRole("button", { name: "Open navigation" }).click();
	await page
		.locator("[data-drawer]")
		.getByRole("link", { name: "Starred", exact: true })
		.click();
	await page.waitForURL(/view=starred/);
	await page
		.locator('.rail a[aria-current="page"][href="/?view=starred"]')
		.waitFor({ state: "attached" });
	state = await persisted();
	assert.equal(state.document, true, "Drawer links swap in place");
	assert.equal(
		await page.evaluate(() =>
			[
				document.querySelector("[data-drawer]").open,
				document.querySelectorAll(".tp > .rail > nav").length,
			].join(),
		),
		"false,1",
		"The drawer returns its navigation before a swap",
	);
	await page.getByRole("button", { name: "Open navigation" }).click();
	await page.keyboard.press("Escape");
	await page.waitForFunction(
		() => document.querySelectorAll(".tp > .rail > nav").length === 1,
	);
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.getByRole("link", { name: "Your account" }).first().click();
	await page.waitForURL(/\/account/);
	assert.equal(
		await page.evaluate(() => window.tpSameDocument === true),
		false,
		"Pages outside the reader load in full",
	);
	await page.goto(url.href + "?view=feed");
	await page.evaluate(() => {
		window.tpSameDocument = true;
	});
	await page.getByRole("banner").getByRole("link", { name: "New post" }).click();
	await page.waitForURL(/view=write/);
	await page.locator("#mount").waitFor({ state: "attached" });
	assert.equal(
		await page.evaluate(() => window.tpSameDocument === true),
		false,
		"The writer loads in full",
	);
	assert.deepEqual(errors, []);
	await enabled.close();
}

async function exerciseEnhancements(context, articles, url) {
	for (let n = 1; n <= 12; n++)
		await articles.save(
			{ title: "Paging " + n, topic: "Paging", body: "A short note." },
			{ expected: 0, key: "paging-" + n, publish: true },
		);
	const path = url.href + "?view=feed&topic=Paging&kind=human&sort=oldest";
	const fallback = await context.newPage();
	await fallback.goto(path);
	const link = fallback.getByRole("link", { name: "Load more" });
	await link.focus();
	await fallback.keyboard.press("Enter");
	await fallback.getByText("Paging 11", { exact: true }).waitFor();
	assert.ok(new URL(fallback.url()).searchParams.has("cursor"));
	assert.equal(await fallback.locator(".posts article").count(), 2);
	await fallback.close();
	const enabled = await context.browser().newContext({
		storageState: await context.storageState(),
		viewport: { width: 390, height: 780 },
	});
	try {
		const page = await enabled.newPage();
		page.setDefaultTimeout(8000);
		const errors = [];
		page.on("pageerror", (error) => errors.push(error.message));
		const res = await page.goto(path);
		const csp = res.headers()["content-security-policy"];
		assert.match(
			csp,
			/script-src(?: 'sha256-[A-Za-z0-9+/]+=*'){6}; connect-src 'self'; style-src-elem 'self' 'unsafe-inline'$/,
		);
		assert.doesNotMatch(csp.replace(/style-src-elem[^;]+/, ""), /unsafe-/);
		await page.evaluate(() => document.fonts.ready);
		assert.equal(
			await page.evaluate(() =>
				Array.from(document.fonts).some(
					(f) => f.family === "Inter" && f.status === "loaded",
				),
			),
			true,
		);
		const opener = page.getByRole("button", { name: "Open navigation" });
		await opener.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("dialog", { name: "Navigation" }).waitFor();
		await page.keyboard.press("Escape");
		await page.locator("[data-menu]:focus").waitFor();
		const more = page.getByRole("link", { name: "Load more" });
		const auto = page.getByLabel("Load automatically");
		assert.equal(await auto.isChecked(), true);
		await more.scrollIntoViewIfNeeded();
		const end = page.getByRole("link", { name: "Paging 12", exact: true });
		await end.waitFor();
		assert.equal(await page.locator(".posts article").count(), 12);
		assert.equal(await auto.isVisible(), false, "nothing more to load");
		await end.focus();
		const y = await page.evaluate(() => scrollY);
		assert.ok(y > 0);
		await page.keyboard.press("Enter");
		await page.getByRole("heading", { name: "Paging 12", level: 1 }).waitFor();
		assert.equal(await page.locator("aside,[data-action=outline]").count(), 0);
		assert.equal(
			await page.locator("[data-reader]").getAttribute("data-outline"),
			"false",
		);
		await page.goBack();
		await end.waitFor();
		await page.waitForFunction((y) => Math.abs(scrollY - y) < 5, y);
		// Safari before 26.2 doesn't say when a scroll ends.
		await page.addInitScript(() => {
			delete window.onscrollend;
			addEventListener("scrollend", (event) => event.stopImmediatePropagation(), true);
		});
		const starred = page.locator("main").getByRole("heading", { level: 1, name: "Starred" });
		await page.goto(url.href + "?view=starred");
		await starred.waitFor();
		await page.goto(path);
		await more.scrollIntoViewIfNeeded();
		await end.waitFor();
		await page.getByRole("button", { name: "Open navigation" }).click();
		await page
			.locator("[data-drawer]")
			.getByRole("link", { name: "Starred", exact: true })
			.click();
		await starred.waitFor();
		await page.goBack();
		await end.waitFor();
		await page.waitForTimeout(150);
		await page.evaluate(() => scrollTo(0, 700));
		await page.waitForTimeout(300);
		await page.goForward();
		await starred.waitFor();
		await page.waitForTimeout(100);
		await page.goBack();
		await end.waitFor();
		await page.waitForFunction(() => Math.abs(scrollY - 700) < 5);
		const oldest = url.href + "?view=feed&topic=Paging&sort=oldest";
		await page.goto(oldest);
		await auto.uncheck();
		await page.goto(oldest);
		assert.equal(await auto.isChecked(), false);
		await more.focus();
		assert.equal(await page.locator(".posts article").count(), 10);
		await page.keyboard.press("Enter");
		await end.waitFor();
		assert.equal(await page.locator(".posts article").count(), 2);
		await page.goto(path);
		await page.route("**/*cursor=*", (r) => r.abort(), { times: 1 });
		await auto.check();
		await more.scrollIntoViewIfNeeded();
		await page.getByText(/Automatic loading stopped/).waitFor();
		await more.click();
		await end.waitFor();
		assert.equal(await page.locator(".posts article").count(), 2);
		await page.locator("[data-saved]").first().click();
		await page.locator("details[open] #save").waitFor();
		await page.getByRole("link", { name: "Images", exact: true }).click();
		for (const [type, stored] of [
			["jpeg", "image/jpeg"],
			["webp", "image/png"],
		]) {
			const mimeType = "image/" + type;
			const data = await page.evaluate((mime) => {
				const canvas = document.createElement("canvas");
				canvas.width = 48;
				canvas.height = 32;
				canvas.getContext("2d").fillRect(0, 0, 24, 16);
				return canvas.toDataURL(mime);
			}, mimeType);
			assert.ok(data.startsWith("data:" + mimeType + ";"));
			await page.getByLabel("Image label").fill(type);
			await page.getByLabel("Choose image").setInputFiles({
				name: "fixture." + type,
				mimeType,
				buffer: Buffer.from(data.split(",")[1], "base64"),
			});
			await page.getByRole("button", { name: "Upload image" }).click();
			const image = page.getByAltText(type, { exact: true });
			await image.evaluate((img) => img.decode());
			assert.equal(await image.evaluate((img) => img.naturalWidth), 48);
			const bytes = await enabled.request.get(
				new URL(await image.getAttribute("src"), url).href,
			);
			assert.equal(bytes.headers()["content-type"], stored);
			assert.match(bytes.headers()["cache-control"], /private, no-store/);
		}
		await exercisePanels(page, articles, url);
		await exerciseOptOut(page, path, oldest);
		assert.deepEqual(errors, []);
		console.log(
			"Reader CSP, Inter, cursor fallback, resume, keyboard, JPEG and WebP passed",
		);
	} finally {
		await enabled.close();
	}
}

/** Control delivery of the observer callback and the first real cursor response. */
async function exerciseOptOut(page, path, oldest) {
	await page.addInitScript(() => {
		window.IntersectionObserver = class extends IntersectionObserver {
			constructor(notify, options) {
				super(notify, options);
				this.notify = notify;
			}
			observe(target) {
				if (!target.matches("[data-more]")) return super.observe(target);
				window.showMore = () => this.notify([{ target, isIntersecting: true }], this);
			}
		};
	});
	await page.goto(path);
	const auto = page.getByLabel("Load automatically");
	const more = page.getByRole("link", { name: "Load more" });
	const posts = page.locator(".posts article");
	await auto.check();
	const next = await more.evaluate((link) => link.href);
	await page.evaluate((next) => {
		const original = window.fetch;
		window.requests = 0;
		window.fetch = async (url, options) => {
			if (url !== next || ++window.requests !== 1) return original(url, options);
			const response = await original(url, options);
			const body = await response.text();
			response.text = () => new Promise((resolve) => {
				window.release = () => resolve(body);
			});
			return response;
		};
		window.queued = window.showMore;
		window.showMore();
	}, next);
	await page.waitForFunction(() => window.release !== undefined);
	await auto.uncheck();
	await page.evaluate(() => {
		window.release();
		return new Promise(requestAnimationFrame);
	});
	assert.equal(await posts.count(), 10);
	assert.equal(await more.isVisible(), true);
	assert.equal(await page.locator("[data-progress]").textContent(), "");
	assert.equal(await page.evaluate(() => history.state?.trail?.length ?? 0), 0);
	// A callback from the old observer stays stale even after re-enabling.
	await page.evaluate(() => window.queued());
	await auto.check();
	await page.evaluate(() => window.queued());
	assert.equal(await page.evaluate(() => window.requests), 1);
	// The link still works manually after cancellation.
	const end = page.getByRole("link", { name: "Paging 12", exact: true });
	await auto.uncheck();
	await more.click();
	await end.waitFor();
	assert.equal(await posts.count(), 2);
	await page.goBack();
	await more.waitFor();

	// The new observer can load and save a real page.
	await auto.check();
	await page.evaluate(() => window.showMore());
	await end.waitFor();
	assert.deepEqual(await page.evaluate(() => history.state.trail), [next]);

	// Opt out on a different feed, then restore the first feed.
	await page.goto(oldest);
	await auto.uncheck();
	await page.goBack();
	await page.waitForURL(path);
	await end.waitFor();
	assert.equal(await posts.count(), 12);
	assert.equal(
		await page.evaluate(() => localStorage.getItem("team-posts:" + document.querySelector("[data-reader]").dataset.reader + ":auto")),
		"off",
	);
	// Back can restore the old checkbox value. A fresh document reads the preference.
	await page.reload();
	await end.waitFor();
	assert.equal(await auto.isChecked(), false);
	assert.equal(await posts.count(), 12);
}

/** Links to headings in tabs that aren't selected. */
async function exerciseTabLinks(page, articles, url) {
	const tabs = (one, two) => [
		'<Tabs groupId="way">',
		'<TabItem label="One">',
		"### " + one,
		"</TabItem>",
		'<TabItem label="Two">',
		"### " + two,
		"</TabItem>",
		"</Tabs>",
	];
	const { id } = await articles.save(
		{
			title: "Places in tabs",
			topic: "Read",
			body: [
				"[Second](#second)",
				...tabs("First", "Second"),
				...Array(40).fill("Synthetic reading paragraph.\n"),
				...tabs("Third", "Fourth"),
				...Array(40).fill("Second paragraph.\n"),
			].join("\n"),
		},
		{ expected: 0, key: "tab-links", publish: true },
	);
	const reached = (heading, tab = 1) =>
		page.waitForFunction(
			([id, tab]) => {
				const { top, height } = document.getElementById(id).getBoundingClientRect();
				const open = document.querySelectorAll(
					`[role="tab"][id$=":${tab}"][aria-selected="true"]`,
				);
				return height > 0 && top > 0 && top < 200 && open.length === 2;
			},
			[heading, tab],
		);
	await page.goto(url.href + "?view=post&id=" + id + "#fourth");
	await reached("fourth");
	const link = page.getByRole("link", { name: "Second", exact: true });
	for (const press of [1, 2]) {
		await page.evaluate(() => scrollTo(0, 0));
		await page.getByRole("tab", { name: "One" }).first().click();
		assert.equal(await page.locator("#fourth").isVisible(), false, "press " + press);
		// A member can paste the whole address too.
		if (press === 2) await link.evaluate((a) => a.setAttribute("href", a.href));
		await link.click();
		await reached("second");
	}
	await page.reload();
	await page.locator("#second").waitFor();
	// Back shows the tabs that the reader left.
	await page.getByRole("tab", { name: "Two" }).first().click();
	await page.goBack();
	await page.waitForFunction(() => location.hash === "#fourth" && scrollY === 0);
	assert.equal(await page.locator("#fourth").isVisible(), false);
	// An entry that the browser made keeps none, so Back opens the tab of the heading in its address.
	await page.evaluate(() => {
		location.hash = "#third";
	});
	await reached("third", 0);
	await link.click();
	await reached("second");
	await page.goBack();
	await page.locator("#third").waitFor();
}

/** Back leads to the tab that was open, and to the same line in it. */
async function exerciseOpenTabs(page, articles, url) {
	const { id } = await articles.save(
		{
			title: "Open tabs",
			topic: "Read",
			body: [
				"[To the plan](#plan)",
				"<Tabs>",
				'<TabItem label="Short">',
				"One line.",
				"</TabItem>",
				'<TabItem label="Long">',
				...Array(30).fill("Paragraph of the long tab.\n"),
				"### Plan",
				...Array(30).fill("Paragraph of the plan.\n"),
				"</TabItem>",
				"</Tabs>",
				...Array(10).fill("Paragraph after the tabs.\n"),
				"[Further up](#plan)",
				...Array(40).fill("Paragraph after the link.\n"),
			].join("\n"),
		},
		{ expected: 0, key: "open-tabs", publish: true },
	);
	const long = page.getByRole("tab", { name: "Long" });
	const place = () => page.evaluate(() => Math.round(scrollY));
	const returned = async (y) => {
		await page.locator(".rail").getByRole("link", { name: "Starred" }).click();
		await page.locator("main").getByRole("heading", { level: 1, name: "Starred" }).waitFor();
		// Its own scroll to the top is over then, and doesn't count for the page before it.
		await page.evaluate(
			() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
		);
		await page.goBack();
		await page.locator('[role="tab"]', { hasText: "Long" }).waitFor();
		await page.waitForFunction((y) => Math.abs(scrollY - y) < 2, y);
		assert.equal(await long.getAttribute("aria-selected"), "true");
	};
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(url.href + "?view=post&id=" + id);
	await long.click();
	await page.evaluate(() => scrollTo(0, 1200));
	await returned(1200);
	// The same after a link to a heading, which leads there only the first time.
	for (const whole of [false, true]) {
		await page.goto(url.href + "?view=post&id=" + id);
		const link = page.getByRole("link", { name: "To the plan" });
		// A member can paste the whole address too.
		if (whole) await link.evaluate((a) => a.setAttribute("href", a.href));
		await link.click();
		await page.waitForFunction(() => {
			const { top, height } = document.getElementById("plan").getBoundingClientRect();
			return height > 0 && top > 0 && top < 200;
		});
		const y = (await place()) + 300;
		await page.evaluate((y) => scrollTo(0, y), y);
		await returned(y);
	}
	await page.goto(url.href + "?view=starred");
	await page.goto(url.href + "?view=post&id=" + id + "#plan");
	await page.waitForFunction(() => scrollY > 300);
	const y = (await place()) + 300;
	await page.evaluate((y) => scrollTo(0, y), y);
	await returned(y);
	// Within the page, Back closes the tab that a link opened further up,
	// also if the link was there before the page was complete.
	await page.goto(url.href + "?view=feed");
	await page.evaluate(() =>
		addEventListener("zfb:page-load", (event) => event.stopPropagation(), {
			capture: true,
			once: true,
		}),
	);
	const open = () =>
		page.locator("main").getByRole("link", { name: "Open tabs", exact: true }).first().click();
	await open();
	const link = page.getByRole("link", { name: "Further up" });
	// A click during the page change would scroll first, away from the place below.
	await link.click({ trial: true });
	await link.evaluate((a) => a.scrollIntoView({ block: "center" }));
	const left = await place();
	for (const press of [1, 2]) {
		await link.click();
		await page.waitForFunction(() => {
			const { top, height } = document.getElementById("plan").getBoundingClientRect();
			return height > 0 && top > 0 && top < 200;
		});
		await page.goBack();
		await page.waitForFunction((y) => Math.abs(scrollY - y) < 2, left);
		assert.equal(await long.getAttribute("aria-selected"), "false", "press " + press);
	}
	// A link that opens elsewhere changes nothing here.
	await link.click();
	await page.getByRole("tab", { name: "Short" }).click();
	const [other] = await Promise.all([
		page.context().waitForEvent("page"),
		link.click({ modifiers: ["ControlOrMeta"] }),
	]);
	await other.close();
	assert.equal(await long.getAttribute("aria-selected"), "false");
	// A link to the post itself begins at its top again.
	await page.goto(url.href + "?view=post&id=" + id);
	await long.click();
	await link.evaluate((a) => {
		a.href = location.href;
		a.scrollIntoView({ block: "center" });
	});
	await link.click();
	const top = async () => {
		await page.waitForFunction(() => scrollY === 0);
		assert.equal(await long.getAttribute("aria-selected"), "false");
	};
	await top();
	// Its other entries keep what they have.
	await page.getByRole("link", { name: "To the plan" }).click();
	await page.waitForFunction(() => scrollY > 300);
	const heading = (await place()) + 300;
	await page.evaluate((y) => scrollTo(0, y), heading);
	await page.evaluate(() => {
		const link = document.querySelector('a[href="#plan"]');
		link.href = location.href.split("#")[0];
		link.click();
	});
	await top();
	await page.goBack();
	await page.waitForFunction((y) => Math.abs(scrollY - y) < 2, heading);
	assert.equal(await long.getAttribute("aria-selected"), "true");
	// The search leads to the article that is open by closing its panel.
	await page.locator("[data-search] [name=q]").fill("Open tabs");
	await page.locator("[data-hits] h3 a").first().click();
	await returned(heading);
	// Two entries of the article can follow each other without a load between them.
	await page.goto(url.href + "?view=post&id=" + id);
	await long.click();
	await page.evaluate(() => scrollTo(0, 1200));
	await page.locator(".rail").getByRole("link", { name: "Team feed" }).click();
	await open();
	await long.waitFor();
	await top();
	await page.evaluate(() => history.go(-2));
	await page.waitForFunction(() => Math.abs(scrollY - 1200) < 2);
	assert.equal(await long.getAttribute("aria-selected"), "true");
	// Another post stays as it is while Back still loads this one.
	await page.locator(".rail").getByRole("link", { name: "Team feed" }).click();
	await page.locator("main").getByRole("link", { name: "Places in tabs", exact: true }).first().click();
	const first = page.getByRole("tab", { name: "One" }).first();
	await first.waitFor();
	const [asked, answer] = [Promise.withResolvers(), Promise.withResolvers()];
	await page.route("**/?view=post&id=" + id, async (route) => {
		asked.resolve();
		await answer.promise;
		await route.continue();
	});
	await page.evaluate(() => history.go(-2));
	await asked.promise;
	assert.equal(await first.getAttribute("aria-selected"), "true");
	assert.equal(await place(), 0);
	answer.resolve();
	await long.waitFor();
	await page.waitForFunction(() => Math.abs(scrollY - 1200) < 2);
	await page.unroute("**/?view=post&id=" + id);
}

/** The last sections of a post can be too short to reach the top of the window. */
async function exerciseShortEnd(page, articles, url) {
	const { id } = await articles.save(
		{
			title: "Short last sections",
			topic: "Read",
			body: [
				"## Plan",
				...Array(40).fill("Synthetic reading paragraph.\n"),
				"## Risks",
				"One line.",
				"## Next steps",
				"One line.",
			].join("\n"),
		},
		{ expected: 0, key: "short-end", publish: true },
	);
	const marked = (name) =>
		page
			.locator('aside a[aria-current="location"]')
			.getByText(name, { exact: true })
			.waitFor();
	await page.setViewportSize({ width: 1440, height: 1600 });
	await page.goto(url.href + "?view=post&id=" + id);
	await marked("Plan");
	await page.keyboard.press("End");
	await marked("Next steps");
	await page.locator('aside a[href="#risks"]').click();
	await marked("Risks");
	await page.locator('aside a[href="#next-steps"]').click();
	await marked("Next steps");
	await page.goBack();
	await marked("Risks");
	await page.keyboard.press("Home");
	await marked("Plan");
}

async function exercisePanels(page, articles, url) {
	const item = await articles.save(
		{
			title: "Outline test",
			summary:
				"A roundup of the fixes, experiments, and open questions from our latest sprint.",
			topic: "Read",
			body: [
				"## Alpha",
				'<Tabs groupId="pm">',
				'<TabItem label="npm">Run `npm install`.</TabItem>',
				'<TabItem label="pnpm" default>Run `pnpm add`.</TabItem>',
				"</Tabs>",
				"### 日本語",
				...Array(40).fill("Synthetic reading paragraph."),
				"## Beta",
				...Array(40).fill("Second paragraph."),
			].join("\n"),
		},
		{ expected: 0, key: "outline", publish: true },
	);
	await page.goto(url.href + "?view=post&id=" + item.id);
	const intro = page.locator(".reading .intro");
	await page.evaluate(() => document.fonts.ready);
	assert.equal(
		await intro.evaluate((el) => getComputedStyle(el).fontSize),
		"16.5px",
	);
	await page.setViewportSize({ width: 1280, height: 900 });
	const metrics = await intro.evaluate((el) => {
		const style = getComputedStyle(el);
		return [
			parseFloat(style.fontSize),
			Math.round(parseFloat(style.lineHeight)),
			el.offsetHeight,
		];
	});
	assert.deepEqual(metrics, [18.88, 31, 62]);
	await page.setViewportSize({ width: 390, height: 780 });
	await page
		.getByText("On this page", { exact: true })
		.filter({ visible: true })
		.click();
	await page.locator('details a[href="#alpha-日本語"]').focus();
	await page.keyboard.press("Enter");
	await page.locator('[id="alpha-日本語"]:focus').waitFor();
	assert.equal(await page.locator(".reading details[open]").count(), 0);
	await page.setViewportSize({ width: 1440, height: 800 });
	await page
		.locator('aside a[aria-current="location"][href="#alpha-日本語"]')
		.waitFor();
	const active = page.locator('[id="alpha-日本語"]');
	await page.waitForFunction(() => {
		const y = document
			.getElementById("alpha-日本語")
			.getBoundingClientRect().top;
		return y >= 68 && y <= 100;
	});
	const top = await active.evaluate((h) => h.getBoundingClientRect().top);
	assert.ok(top >= 68 && top <= 100);
	for (const label of [
		"Hide outline",
		"Compact navigation",
		"Hide navigation",
		"Show navigation",
		"Show outline",
	]) {
		await page.getByRole("button", { name: label, exact: true }).click();
	}
	assert.ok(
		Math.abs(
			(await active.evaluate((h) => h.getBoundingClientRect().top)) - top,
		) < 3,
	);
	await page.getByRole("button", { name: "Expand navigation" }).click();
	const pm = page.getByRole("tab", { name: "pnpm", exact: true });
	assert.equal(await pm.getAttribute("aria-selected"), "true");
	await pm.focus();
	await page.keyboard.press("ArrowLeft");
	assert.equal(
		await page.getByRole("tabpanel").innerText(),
		"Run npm install.",
	);
	// With Alt or Command the browser goes back and forward.
	for (const keys of ["Alt+ArrowLeft", "Meta+ArrowLeft"])
		await page.keyboard.press(keys);
	assert.equal(await pm.getAttribute("aria-selected"), "false");
	await page.locator('aside a[href="#beta"]').click();
	await page
		.locator('aside a[href="#beta"][aria-current="location"]')
		.waitFor();
	await exerciseTabLinks(page, articles, url);
	await exerciseOpenTabs(page, articles, url);
	await exerciseShortEnd(page, articles, url);
	await page.goto(url.href + "?view=feed");
	assert.equal(await page.getByLabel("Sort posts").inputValue(), "latest");
	await page.getByLabel("Sort posts").selectOption("stars");
	await page.waitForURL(/sort=stars/);
	await page.getByRole("button", { name: "Cards", exact: true }).click();
	await page.locator('[data-layout="cards"]').waitFor();
	assert.equal(
		await page.locator(".posts h3").first().innerText(),
		"Team updates · 読書",
	);
	await page.goto(url.href);
	await page.locator('[data-layout="cards"]').waitFor();
	assert.equal(page.url(), url.href, "Preferences stay out of the address");
	assert.equal(await page.getByLabel("Sort posts").inputValue(), "latest");
	console.log(
		"Section keyboard focus, independent panels, tabs and saved layout passed",
	);
}
