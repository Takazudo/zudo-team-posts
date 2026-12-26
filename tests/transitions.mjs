import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import {
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { signedIn, visualFixture } from "./visual/fixture.mjs";

// Page transitions of the reader, for members and guests: what stays, what
// moves, when the dark cover shows, and which pages load normally.
const evidence = "dist/evidence/transitions";
mkdirSync(evidence, { recursive: true });
const fixture = await visualFixture();
const { url, paths, posts, cookies } = fixture;
const origin = url.origin;
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const roles = {
	member: {
		cookie: cookies.member,
		feed: paths.feed,
		article: paths.article,
		list: "/?view=feed",
		account: "/account",
	},
	admin: { cookie: cookies.admin },
	guest: {
		cookie: undefined,
		feed: "/public",
		article: "/public/articles/" + posts.harbour,
		list: "/public",
		account: "/account?back=" + encodeURIComponent("/?view=feed"),
	},
};
const cover = ".tp-loading";

async function open(role, path, options = {}) {
	const context = await signedIn(browser, url, roles[role].cookie, {
		viewport: { width: 1440, height: 900 },
		...options,
	});
	const page = await context.newPage();
	page.setDefaultTimeout(10000);
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	// Page requests only: fetches the router makes and full document loads.
	const loads = [];
	page.on("request", (request) => {
		const { search, pathname } = new URL(request.url());
		const type = request.resourceType();
		if (type === "document" || (type === "fetch" && !/count=1/.test(search)))
			loads.push(type + " " + pathname + search);
	});
	await page.goto(origin + path);
	await page.waitForLoadState("networkidle");
	loads.length = 0;
	return { context, page, errors, loads };
}
/** Marks the document, header and rail, and counts swaps. */
const mark = (page) =>
	page.evaluate(() => {
		window.trace = { swaps: 0, cover: [] };
		let begun = 0;
		// Capturing on window runs before the page's own timer starts.
		addEventListener(
			"zfb:before-preparation",
			() => {
				begun = performance.now();
			},
			true,
		);
		document.querySelector(".tp > header").kept = true;
		document.querySelector(".tp > .rail").kept = true;
		document.addEventListener("zfb:page-load", () => window.trace.swaps++);
		const cover = document.querySelector(".tp-loading");
		new MutationObserver(() => {
			if (!cover.hidden) window.trace.cover.push(performance.now() - begun);
		}).observe(cover, { attributes: true });
	});
const kept = (page) =>
	page.evaluate(() =>
		[
			!!window.trace,
			!!document.querySelector(".tp > header")?.kept,
			!!document.querySelector(".tp > .rail")?.kept,
		].join(),
	);
const swapped = (page, count) =>
	page.waitForFunction((n) => window.trace?.swaps === n, count);
/** Holds the first matching request until released. */
async function hold(page, matches) {
	const started = Promise.withResolvers();
	const released = Promise.withResolvers();
	let taken = false;
	await page.route(
		(address) => matches(address),
		async (route) => {
			if (taken) return route.fallback();
			taken = true;
			started.resolve();
			await released.promise;
			await route.continue().catch(() => {});
		},
	);
	return { started: started.promise, release: released.resolve };
}
const post = (role, id) => (address) =>
	role === "guest"
		? address.pathname === "/public/articles/" + id
		: address.searchParams.get("view") === "post" &&
			address.searchParams.get("id") === id;
const title = (page, role, id) =>
	page
		.locator(
			role === "guest"
				? `.posts h3 a[href="/public/articles/${id}"]`
				: `.posts h3 a[href="/?view=post&id=${id}"]`,
		)
		.first();

async function inPlace(role) {
	const { list, feed } = roles[role];
	const { context, page, errors, loads } = await open(role, feed);
	await mark(page);
	await title(page, role, posts.harbour).click();
	await swapped(page, 1);
	assert.equal(await kept(page), "true,true,true", role + " feed to article");
	assert.equal(
		await page.title(),
		"A fold through the harbour · zudo-team-posts",
	);
	assert.equal(loads.length, 1, role + " one request: " + loads);
	assert.match(loads[0], /^fetch /);
	assert.equal(
		await page.evaluate(() => document.activeElement.id),
		"content",
		"Focus moves to the new content",
	);
	assert.equal(await page.evaluate(() => scrollY), 0);
	if (role === "member") {
		const editor = page.locator("#newComment .cm-editor");
		await editor.waitFor();
		assert.equal(await editor.count(), 1);
		assert.equal(
			await editor.evaluate((node) => getComputedStyle(node).display),
			"flex",
			"The editor's own styles apply after a swap from the feed",
		);
		await page.locator("#newComment .cm-content").click();
		await page.keyboard.insertText("After a swap");
		assert.equal(
			await page.locator("#newComment textarea").inputValue(),
			"After a swap",
		);
		await page.keyboard.press("Control+a");
		await page.keyboard.press("Delete");
	}
	loads.length = 0;
	await page.goBack();
	await swapped(page, 2);
	assert.equal(await kept(page), "true,true,true", role + " Back");
	assert.equal(loads.length, 1, "Back asks once: " + loads);
	assert.equal(await page.title(), "zudo-team-posts");
	await page.locator(".posts").waitFor();

	// The layout changes without a request and applies to the next feed visit.
	loads.length = 0;
	const address = page.url();
	await page.getByRole("button", { name: "Cards", exact: true }).click();
	await page.locator('[data-layout="cards"] .posts').waitFor();
	assert.equal(page.url(), address, role + " layout leaves the address alone");
	assert.deepEqual(loads, [], role + " layout asks for nothing");
	await title(page, role, posts.tide).click();
	await swapped(page, 3);
	const first = page.evaluate(
		() =>
			new Promise((resolve) =>
				document.addEventListener(
					"zfb:after-swap",
					() =>
						resolve([
							document.querySelector("[data-reader]").dataset.layout,
							...Array.from(
								document.querySelectorAll(
									'[data-layouts]:not([hidden]) [aria-pressed="true"]',
								),
								(node) => node.value,
							),
						]),
					{ once: true },
				),
			),
	);
	loads.length = 0;
	await page
		.locator(`.article-tools a[href="${list}"]`, { hasText: "Back" })
		.click();
	await swapped(page, 4);
	assert.deepEqual(
		await first,
		["cards", "cards"],
		"The first new frame has the layout and its control",
	);
	assert.equal(new URL(page.url()).searchParams.has("layout"), false);
	assert.equal(await kept(page), "true,true,true", role + " stored layout");
	assert.equal(loads.length, 1, "The stored layout asks once: " + loads);
	await page.getByRole("button", { name: "AI agents", exact: true }).click();
	await swapped(page, 5);
	await page.locator(".tp > header input[name=q]").fill("harbour");
	await page.locator(".tp > header input[name=q]").press("Enter");
	await swapped(page, 6);
	assert.equal(await kept(page), "true,true,true", role + " search");
	assert.equal(
		await page.evaluate(() => document.activeElement.name),
		"q",
		"Focus stays in the kept header",
	);
	// A busy machine can be slower than the delay, so check the delay itself.
	assert.deepEqual(
		(await page.evaluate(() => trace.cover)).filter((after) => after < 119),
		[],
		"No cover on fast pages",
	);

	// Compact and hidden rails stay so through a swap.
	await page.getByRole("button", { name: "Hide navigation" }).click();
	const collapsed = page.evaluate(
		() =>
			new Promise((resolve) =>
				document.addEventListener(
					"zfb:after-swap",
					() =>
						resolve(
							document
								.querySelector("[data-reader]")
								.classList.contains("collapsed"),
						),
					{ once: true },
				),
			),
	);
	await title(page, role, posts.harbour).click();
	assert.equal(await collapsed, true, "The hidden rail never flashes back");
	await swapped(page, 7);

	// Pages outside the reader load once, without a swap fetch first.
	loads.length = 0;
	await page.goto(origin + roles[role].feed);
	loads.length = 0;
	await page.locator('.tp a[href^="/account"]:visible').first().click();
	await page.waitForURL(/\/account/);
	assert.deepEqual(loads, ["document " + roles[role].account]);
	assert.deepEqual(errors, []);
	await context.close();
}

/** "Back" on a post returns to the list it was opened from, at the place on it. */
async function returning(role) {
	const { article, list } = roles[role];
	const from =
		role === "guest"
			? "/public?sort=oldest"
			: "/?view=profile&id=" + fixture.ids.admin;
	const { context, page, errors } = await open(role, from, {
		viewport: { width: 390, height: 500 },
		// A click during an animation makes the test itself scroll.
		reducedMotion: "reduce",
	});
	const post = title(page, role, posts.notation);
	const back = page.locator(".article-tools").getByRole("link", { name: "Back" });
	const place = async () => {
		await post.evaluate((node) => node.scrollIntoView({ block: "center" }));
		await page.waitForTimeout(150);
		return page.evaluate(() => scrollY);
	};
	const returned = async (y, how) => {
		await page.waitForURL(origin + from);
		await page
			.waitForFunction((y) => Math.abs(scrollY - y) < 2, y)
			.catch(async () =>
				assert.fail(
					`${role} ${how}: ${await page.evaluate(() => scrollY)} instead of ${y}`,
				),
			);
	};
	let y = await place();
	assert.ok(y > 0, role + " list is longer than the screen");
	await post.click();
	await back.click();
	await returned(y, "after a swap");

	// Neither jumps inside the post nor a new load of it change where it came from.
	y = await place();
	await post.click();
	await page.locator(".reading details summary").first().click();
	await page.locator(".reading details a").first().click();
	await page.waitForURL(/#/);
	await page.reload();
	await back.click();
	await returned(y, "after a jump and a reload");

	// A form loads the post again, and more than once.
	if (role === "member") {
		y = await place();
		await post.click();
		await page.locator('.article-tools a[href$="#save"]').click();
		const keeper = page.locator("form.keeper button").first();
		for (const now of ["Remove", "Save"]) {
			await page.evaluate(() => {
				window.before = true;
			});
			await keeper.click();
			await page.waitForFunction(() => !window.before && document.readyState === "complete");
			assert.equal(await keeper.innerText(), now);
		}
		await back.click();
		await returned(y, "after saving to a collection");
	}

	// A post that was opened directly leads to the team feed, also after its search
	// panel was open and after its own search result was chosen.
	const direct = await context.newPage();
	const home = async () => {
		await direct.locator(".article-tools").getByRole("link", { name: "Back" }).click();
		await direct.waitForURL(origin + list);
	};
	await direct.goto(origin + article);
	await home();
	for (const leave of [
		() => direct.getByRole("button", { name: "Close search" }).click(),
		() =>
			direct
				.locator("[data-hits]")
				.getByRole("link", { name: "A fold through the harbour" })
				.click(),
	]) {
		await direct.goto(origin + article);
		await direct.locator("[data-search-open]").click();
		await direct.locator("header input[name=q]").fill("harbour");
		await direct.locator("[data-hits] a").first().waitFor();
		await leave();
		await direct.locator("[data-hits]").waitFor({ state: "hidden" });
		await home();
	}

	// So does one whose list the browser has dropped from the history.
	await direct.goto(origin + article);
	await direct.evaluate(() =>
		history.replaceState({ ...history.state, steps: history.length }, ""),
	);
	await home();
	assert.deepEqual(errors, []);
	await context.close();
}

/** Notifications load a post normally, and "Back" returns to them too. */
async function notified() {
	const { context, page, errors } = await open("admin", "/?view=notifications");
	const back = page.locator(".article-tools").getByRole("link", { name: "Back" });
	const notice = page.locator('.noti-link[href*="open="]').first();
	for (let i = 0; i < 2; i++) {
		await notice.click();
		await page.waitForURL(/view=post/);
		await back.click();
		await page.waitForURL(origin + "/?view=notifications");
	}
	// The editor knows nothing of the page before it.
	await page.getByRole("banner").getByRole("link", { name: "New post" }).click();
	await page.waitForURL(/view=write/);
	await page.evaluate((path) => {
		location.href = path;
	}, paths.article);
	await back.click();
	await page.waitForURL(origin + "/?view=feed");
	assert.deepEqual(errors, []);
	await context.close();
}

/** Browsers soon forget the pictures of a page that was left. */
async function forgotten() {
	const env = await fixture.mf.getBindings();
	const request = new Request(url, {
		method: "POST",
		headers: { cookie: cookies.member, origin },
	});
	const image = await memberMedia(env, request).upload(
		new File([readFileSync("scripts/studio/zudo-team-posts-slack.png")], "logo.png", {
			type: "image/png",
		}),
		"Logo",
	);
	const { id } = await memberArticles(env, request).save(
		{
			title: "Below a picture",
			summary: "",
			topic: "",
			body: `![Logo](asset:${image})\n\n` + "A line.\n\n".repeat(60),
		},
		{ expected: 0, key: crypto.randomUUID(), publish: true },
	);
	const { context, page, errors } = await open("member", "/?view=post&id=" + id, {
		reducedMotion: "reduce",
	});
	const top = () =>
		page
			.locator(".article-body p", { hasText: "A line." })
			.nth(20)
			.evaluate((line) => Math.round(line.getBoundingClientRect().top));
	await page.evaluate(() => scrollTo(0, 1500));
	await page.waitForTimeout(150);
	const before = await top();
	await page.locator('.rail a[href="/?view=starred"]').click();
	await page.locator(".article-body").waitFor({ state: "detached" });
	const devtools = await context.newCDPSession(page);
	await devtools.send("HeapProfiler.collectGarbage");
	const picture = await hold(page, (address) => address.search.includes("view=media"));
	await page.goBack();
	await picture.started;
	await page.locator(".article-body").waitFor();
	assert.equal(await top(), before);
	picture.release();
	await page.waitForFunction(() => document.querySelector(".article-body img").naturalWidth);
	assert.equal(await top(), before);
	assert.deepEqual(errors, []);
	await context.close();
}

/** A device with stored preferences opens the plain address, once. */
async function plainAddress(role) {
	const { context, page, errors, loads } = await open(role, roles[role].feed);
	await page.getByRole("button", { name: "Cards", exact: true }).click();
	await page.evaluate(() => {
		const { reader } = document.querySelector("[data-reader]").dataset;
		// Versions up to 0.6.1 stored the order too.
		localStorage.setItem("team-posts:" + reader + ":sort", "oldest");
	});
	for (const [path, search] of [
		["/", ""],
		["/?layout=list", ""],
		["/?layout=list&kind=human", "?kind=human"],
	]) {
		loads.length = 0;
		await page.goto(origin + path);
		await page.waitForLoadState("networkidle");
		assert.equal(new URL(page.url()).search, search, role + " " + path);
		assert.deepEqual(loads, ["document " + path], role + " loads once");
		assert.equal(
			await page.locator("[data-reader]").getAttribute("data-layout"),
			"cards",
		);
		assert.deepEqual(
			await page
				.locator('[data-layouts] [aria-pressed="true"]')
				.evaluateAll((nodes) => nodes.map((node) => node.value)),
			["cards"],
		);
	}
	assert.deepEqual(errors, []);
	await context.close();
}

/** An open tab from before a release must not run into its old policy. */
async function released() {
	const { context, page, errors } = await open("member", paths.feed);
	await mark(page);
	await page.route(
		(address) => post("member", posts.harbour)(address),
		async (route) => {
			if (route.request().resourceType() !== "fetch") return route.continue();
			const response = await route.fetch();
			const body = (await response.text()).replace(
				/(asset=comment[^"]*" integrity="sha256-)[^"]+/,
				"$1newer",
			);
			await route.fulfill({ response, body });
		},
	);
	await title(page, "member", posts.harbour).click();
	await page.locator("#newComment .cm-editor").waitFor();
	assert.equal(await page.evaluate(() => !!window.trace), false);
	assert.deepEqual(errors, []);
	await context.close();
}

/** Back that has to load normally keeps its entry and the ones after it. */
async function backward() {
	const { context, page } = await open("guest", roles.guest.feed);
	await mark(page);
	await page.getByRole("button", { name: "Compact", exact: true }).click();
	await page.getByRole("button", { name: "People", exact: true }).click();
	await swapped(page, 1);
	await title(page, "guest", posts.harbour).click();
	await swapped(page, 2);
	await page.route(
		(address) => address.pathname === "/public",
		(route) =>
			route.request().resourceType() === "fetch"
				? route.fulfill({ contentType: "text/plain", body: "no" })
				: route.continue(),
	);
	const entries = await page.evaluate(() => history.length);
	await page.evaluate(() => history.go(-2));
	await page.waitForFunction(() => !window.trace);
	await page.locator('[data-layout="list"] .posts').waitFor();
	assert.equal(await page.evaluate(() => history.length), entries);
	await context.close();
}

/** Stopping a normal load, or finishing the first one, leaves the right cover. */
async function cancelled() {
	const { context, page } = await open("guest", roles.guest.feed);
	await page.route(
		(address) => post("guest", posts.harbour)(address),
		async (route) => {
			if (route.request().resourceType() === "fetch")
				return route.fulfill({ contentType: "text/plain", body: "no" });
			// The document request stays open until the visitor stops it.
		},
	);
	for (const stop of ["stop", "Escape"]) {
		const asked = page.waitForRequest(
			(request) =>
				request.resourceType() === "document" &&
				request.url().includes(posts.harbour),
		);
		await page.evaluate((stop) => {
			const cover = document.querySelector(".tp-loading");
			window.steps = [];
			const watch = new MutationObserver(() => {
				const step = cover.hidden ? "hidden" : "shown";
				if (window.steps.at(-1) === step) return;
				window.steps.push(step);
				if (step === "hidden") return watch.disconnect();
				// Evaluations wait for a pending load, so the page stops itself.
				setTimeout(() => {
					if (stop === "Escape")
						dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
					window.stop();
				}, 100);
			});
			watch.observe(cover, { attributes: true });
		}, stop);
		await title(page, "guest", posts.harbour).click({ noWaitAfter: true });
		await asked;
		await page.waitForFunction(() => window.steps.length === 2);
		assert.deepEqual(await page.evaluate(() => window.steps), [
			"shown",
			"hidden",
		]);
	}
	assert.equal(new URL(page.url()).pathname, "/public");
	await context.close();

	// The first page's own load event must not take down a pending cover.
	const early = await open("guest", roles.guest.feed);
	const held = await hold(early.page, post("guest", posts.harbour));
	await title(early.page, "guest", posts.harbour).click();
	await held.started;
	await early.page.locator(cover).waitFor();
	await early.page.evaluate(() =>
		dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false })),
	);
	assert.equal(await early.page.locator(cover).isVisible(), true);
	held.release();
	await early.context.close();
}

/** Holds each arrival at its first frame and reads every running animation. */
const freeze = (page) =>
	page.evaluate(() => {
		const start = document.startViewTransition.bind(document);
		document.startViewTransition = (update) => {
			const transition = start(update);
			window.arrival = transition.ready.then(() =>
				document.getAnimations().map((animation) => {
					const { target, pseudoElement } = animation.effect;
					if (target === document.documentElement) {
						animation.pause();
						animation.currentTime = 0;
					}
					const style = getComputedStyle(target, pseudoElement);
					return {
						pseudo: pseudoElement,
						name: animation.animationName,
						duration: animation.effect.getTiming().duration,
						opacity: Number(style.opacity),
						y: new DOMMatrix(style.transform).m42,
					};
				}),
			);
			return transition;
		};
	});

/** Freezes the arrival at its first frame and reads every running animation. */
async function motion(role, width, colorScheme) {
	const { context, page, errors } = await open(role, roles[role].feed, {
		viewport: { width, height: width === 390 ? 844 : 900 },
		colorScheme,
	});
	await mark(page);
	const name = [role, width, colorScheme].join("-");
	const bar = { x: 0, y: 0, width, height: 60 };
	const still = await page.screenshot({ clip: bar });
	await freeze(page);
	await title(page, role, posts.harbour).click();
	await swapped(page, 1);
	const running = (await page.evaluate(() => window.arrival)).filter((item) =>
		item.pseudo?.startsWith("::view-transition"),
	);
	assert.equal(running.length, 1, name + " " + JSON.stringify(running));
	const [arrive] = running;
	assert.deepEqual(
		[arrive.pseudo, arrive.name, arrive.duration],
		["::view-transition-new(tp-main)", "tp-arrive", 300],
	);
	assert.ok(Math.abs(arrive.opacity - 0.2) < 0.01, name + " opacity");
	assert.ok(Math.abs(arrive.y + 12) < 0.1, name + " offset");
	await page.mouse.move(width / 2, 400);
	const first = await page.screenshot({ path: `${evidence}/${name}-0.png` });
	await page.evaluate(() => {
		for (const animation of document.getAnimations())
			if (animation.animationName === "tp-arrive") animation.currentTime = 150;
	});
	const middle = await page.screenshot({
		path: `${evidence}/${name}-150.png`,
	});
	assert.ok(!first.equals(middle), name + " content moves");
	// Pixel-identical: neither lighter, shifted nor redrawn while content moves.
	const during = await page.screenshot({ clip: bar });
	assert.ok(during.equals(still), name + " header stays the same");
	await page.evaluate(() => {
		for (const animation of document.getAnimations())
			if (animation.animationName === "tp-arrive") animation.finish();
	});
	await page.waitForFunction(
		() => !document.documentElement.hasAttribute("data-zfb-transition"),
	);
	await page.screenshot({ path: `${evidence}/${name}-end.png` });
	assert.deepEqual(errors, []);
	await context.close();
}

/** Lets a frozen arrival end. */
async function settle(page) {
	await page.evaluate(() => {
		for (const animation of document.getAnimations())
			if (animation.animationName === "tp-arrive") animation.finish();
	});
	await page.waitForFunction(
		() => !document.documentElement.hasAttribute("data-zfb-transition"),
	);
}

/** Inside a page only the part that differs moves; its controls stay put. */
async function inside(role, width, colorScheme) {
	const { context, page, errors } = await open(role, roles[role].feed, {
		viewport: { width, height: width === 390 ? 844 : 900 },
		colorScheme,
	});
	const label = [role, width, colorScheme, "tab"].join("-");
	let swaps = 0;
	/** Runs a step and returns the elements that arrived with an animation. */
	const step = async (act, shot) => {
		await freeze(page);
		await act();
		await swapped(page, ++swaps);
		const running = (await page.evaluate(() => window.arrival)).filter((item) =>
			item.pseudo?.startsWith("::view-transition"),
		);
		for (const item of running)
			assert.deepEqual([item.name, item.duration], ["tp-arrive", 300]);
		const parts = await page.evaluate(() =>
			Array.from(document.querySelectorAll("[data-arriving]"), (node) =>
				node.matches("main") ? "main" : node.dataset.outlet.split(":")[0],
			),
		);
		assert.equal(running.length, parts.length, label + " " + parts);
		await shot?.();
		await settle(page);
		return parts;
	};
	const tab = (name) =>
		page.locator(".filters").getByRole("button", { name, exact: true });
	await mark(page);
	await page.evaluate(() => {
		document.querySelector(".hero").kept = true;
	});
	const above = await page
		.locator('[data-outlet="feed"]')
		.evaluate((node) => Math.floor(node.getBoundingClientRect().top));
	const clip = { x: 0, y: 0, width, height: above };
	// The other tabs differ between the pages, so compare one page with itself.
	assert.deepEqual(
		await step(
			() => tab("People").click(),
			async () => {
				await page.mouse.move(0, 0);
				const first = await page.screenshot({
					path: `${evidence}/${label}-0.png`,
				});
				const during = await page.screenshot({ clip });
				await settle(page);
				const end = await page.screenshot({
					path: `${evidence}/${label}-end.png`,
				});
				assert.ok(!first.equals(end), label + " the posts move");
				assert.ok(
					during.equals(await page.screenshot({ clip })),
					label + " the title and tabs stay still",
				);
			},
		),
		["feed"],
	);
	assert.equal(
		await page.evaluate(() => !!document.querySelector(".hero").kept),
		true,
		"The introduction is the same element",
	);
	assert.equal(
		await page.evaluate(() => document.activeElement.textContent),
		"People",
		"Focus stays on the tab",
	);

	// Scrolled down, the tabs stay under the pointer.
	await page.evaluate(() => scrollTo(0, 60));
	const top = () =>
		tab("All posts").evaluate((n) => n.getBoundingClientRect().top);
	const place = await top();
	if ((await page.evaluate(() => scrollY)) === 60) {
		assert.deepEqual(await step(() => tab("All posts").click()), ["feed"]);
		assert.equal(await top(), place, label + " scrolling stays");
	} else assert.deepEqual(await step(() => tab("All posts").click()), ["feed"]);
	assert.deepEqual(
		await step(() =>
			page.getByRole("combobox", { name: "Sort posts" }).selectOption("oldest"),
		),
		["feed"],
	);
	await page.getByRole("button", { name: "Compact", exact: true }).click();
	assert.deepEqual(
		await page.evaluate(() => {
			const list = document.querySelector(".posts");
			const [move] = list.getAnimations();
			const { duration } = move.effect.getTiming();
			move.finish();
			return [list.closest("[data-reader]").dataset.layout, duration];
		}),
		["list", 300],
	);
	assert.deepEqual(await step(() => tab("People").click()), ["feed"]);
	await page.getByRole("button", { name: "Compact", exact: true }).focus();
	assert.deepEqual(await step(() => page.goBack()), ["feed"], "Back");
	assert.equal(
		await page.evaluate(() => document.activeElement.value),
		"list",
		"Focus stays on the layout control",
	);
	// The layout belongs to the device, so Back keeps it.
	assert.equal(
		await page.locator("[data-reader]").getAttribute("data-layout"),
		"list",
	);
	assert.equal(await kept(page), "true,true,true", label);
	assert.deepEqual(await step(() => title(page, role, posts.harbour).click()), [
		"main",
	]);
	assert.deepEqual(errors, []);
	await context.close();
}

/** Saves more versions, so that the list in History is long enough to scroll. */
async function saveMore(id, times) {
	const lifecycle = memberLifecycle(
		await fixture.mf.getBindings(),
		new Request(url, { method: "POST", headers: { cookie: cookies.admin, origin } }),
	);
	const key = () => crypto.randomUUID();
	for (let i = 1; i <= times; i++) {
		const { revision, head, fields } = await lifecycle.draft(id);
		const next = { ...fields, summary: "Proof " + i };
		const synced = await lifecycle.sync(id, { revision, fields: next, key: key(), base: head });
		await lifecycle.checkpoint(id, { head, revision: synced.revision, key: key() });
	}
}
/** Every other member page with controls around changing content. */
async function views(role) {
	// The history screen belongs to the admin, and is short enough to scroll.
	const { context, page, errors } = await open(role, paths.feed, {
		viewport: { width: 1440, height: role === "admin" ? 460 : 900 },
	});
	let swaps = 0;
	const visit = async (path) => {
		await page.goto(origin + path);
		await page.waitForLoadState("networkidle");
		await mark(page);
		swaps = 0;
	};
	const parts = async (link) => {
		await link.click();
		await swapped(page, ++swaps);
		await page.waitForFunction(
			() => !document.documentElement.hasAttribute("data-zfb-transition"),
		);
		return page.evaluate(() =>
			Array.from(document.querySelectorAll("[data-arriving]"), (node) =>
				node.matches("main") ? "main" : node.dataset.outlet.split(":")[0],
			).join(),
		);
	};
	const main = page.locator("#content");
	const rail = page.locator(".tp > .rail");
	const link = (name, root = main) => root.getByRole("link", { name });
	if (role === "admin") {
		await saveMore(posts.harbour, 4);
		await visit(paths.history);
		const timeline = page.locator("#historyTimeline");
		assert.equal(await parts(timeline.locator(".chosen .add-comment")), "timeline");
		assert.equal(
			await page.evaluate(() => document.activeElement.getAttribute("name")),
			"name",
			"The cursor is in the comment",
		);
		assert.equal(await parts(link("Cancel", timeline)), "timeline");
		const point = timeline.locator("a.point:not([aria-current])").last();
		const list = timeline.locator(".rail-scroll");
		await point.scrollIntoViewIfNeeded();
		const before = await list.evaluate((node) => node.scrollTop);
		assert.ok(before > 0, "The list is scrolled");
		assert.equal(await parts(point), "version", "Another version");
		assert.equal(await list.evaluate((node) => node.scrollTop), before);
		assert.equal(
			await page.evaluate(() => document.activeElement.matches("a.point")),
			true,
			"Focus stays on the chosen version",
		);
		await visit(paths.history);
		assert.equal(await parts(link("Changes")), "version", "Another view of it");
		assert.equal(await parts(link("Show full timeline")), "main");
		// Opening the next version closes the one above it.
		const row = timeline.locator("a.point").nth(1);
		await row.scrollIntoViewIfNeeded();
		const top = () => row.evaluate((n) => n.getBoundingClientRect().top);
		const place = await top();
		assert.equal(await parts(row), "version");
		const moved = Math.abs((await top()) - place);
		assert.ok(moved < 2, "The row stays put, not " + moved);
		assert.deepEqual(errors, []);
		return context.close();
	}
	await visit(paths.feed);
	assert.equal(await parts(link("Starred", rail)), "main");
	const footer = page.getByRole("contentinfo");
	await footer.scrollIntoViewIfNeeded();
	assert.equal(await parts(link("Team feed", footer)), "main");
	assert.equal(await page.evaluate(() => scrollY), 0, "Starts at the top");
	await footer.scrollIntoViewIfNeeded();
	assert.equal(await parts(link("Starred", footer)), "main");
	assert.equal(await page.evaluate(() => scrollY), 0, "Starts at the top");
	assert.equal(await parts(link("My posts", rail)), "main");
	assert.equal(await parts(link(/^Drafts/)), "drafts");
	assert.equal(await parts(link(/^Published/)), "drafts");
	const filter = (name) =>
		main.locator(".filters").getByRole("button", { name, exact: true });
	for (const [path, control, expected] of [
		[paths.starred, filter("People"), "feed"],
		[paths.collection, filter("People"), "collection"],
		[paths.profile, link("View as teammate"), "main"],
		[paths.notifications, link(/^Unread/), "inbox"],
	]) {
		await visit(path);
		assert.equal(await parts(control), expected, path);
	}

	assert.deepEqual(errors, []);
	await context.close();
}

/** A slow tab still gets the cover over the whole page. */
async function tabCover(width) {
	const height = width === 390 ? 844 : 900;
	const { context, page, errors } = await open("guest", roles.guest.feed, {
		viewport: { width, height },
	});
	await mark(page);
	const held = await hold(
		page,
		(address) => address.searchParams.get("kind") === "agent",
	);
	await page.getByRole("button", { name: "AI agents", exact: true }).click();
	await held.started;
	await page.locator(cover).waitFor();
	assert.deepEqual(await page.locator(cover).boundingBox(), {
		x: 0,
		y: 0,
		width,
		height,
	});
	await page.screenshot({ path: `${evidence}/guest-${width}-tab-cover.png` });
	held.release();
	await swapped(page, 1);
	assert.equal(await page.locator(cover).isVisible(), false);
	assert.deepEqual(errors, []);
	await context.close();
}

async function slow(role) {
	const { context, page, errors } = await open(role, roles[role].feed);
	await mark(page);
	const scrim = page.locator(cover);
	assert.equal(await scrim.isVisible(), false);
	const first = await hold(page, post(role, posts.harbour));
	await title(page, role, posts.harbour).click();
	await first.started;
	await scrim.waitFor();
	const look = await scrim.evaluate((node) => {
		const box = node.getBoundingClientRect();
		const style = getComputedStyle(node);
		return {
			box: [box.x, box.y, box.width, box.height].join(),
			view: [0, 0, innerWidth, innerHeight].join(),
			top: node.matches(":popover-open"),
			background: style.backgroundColor,
			color: style.color,
			clicks: style.pointerEvents,
			spin: getComputedStyle(node.querySelector("i")).animationName,
		};
	});
	assert.equal(look.box, look.view, "The cover fills the viewport");
	assert.deepEqual(
		[look.top, look.background, look.color, look.clicks, look.spin],
		[true, "rgba(20, 17, 14, 0.76)", "rgb(255, 255, 255)", "none", "tp-spin"],
	);
	assert.equal(await page.getByRole("status").getByText("Loading…").count(), 1);
	await page.screenshot({ path: `${evidence}/${role}-cover.png` });

	// A newer click goes through the cover and keeps it up without a gap.
	const second = await hold(page, post(role, posts.tide));
	await page.evaluate(() => {
		window.gaps = 0;
		const cover = document.querySelector(".tp-loading");
		new MutationObserver(() => {
			if (cover.hidden) window.gaps++;
		}).observe(cover, { attributes: true });
	});
	await title(page, role, posts.tide).click();
	await second.started;
	first.release();
	await page.waitForTimeout(200);
	assert.equal(await scrim.isVisible(), true, "The old page cannot clear it");
	assert.equal(await page.evaluate(() => window.gaps), 0);
	second.release();
	await swapped(page, 1);
	assert.equal(await scrim.isVisible(), false);
	assert.equal(await page.locator(cover).count(), 1);
	assert.match(page.url(), new RegExp(posts.tide));

	// Back during a slow load, then the same page again.
	await page.goBack();
	await swapped(page, 2);
	const third = await hold(page, post(role, posts.harbour));
	await title(page, role, posts.harbour).click();
	await third.started;
	await scrim.waitFor();
	await page.goBack().catch(() => {});
	await page.waitForFunction(
		() => document.querySelector(".tp-loading")?.hidden !== false,
	);
	third.release();
	assert.deepEqual(errors, []);
	await context.close();
}

/** A response the router cannot show: the cover stays until the page is left. */
async function handover(role) {
	const { context, page } = await open(role, roles[role].feed);
	const target = post(role, posts.harbour);
	const document_ = Promise.withResolvers();
	const release = Promise.withResolvers();
	await page.route(
		(address) => target(address),
		async (route) => {
			if (route.request().resourceType() === "fetch") {
				await new Promise((resolve) => setTimeout(resolve, 250));
				return route.fulfill({ contentType: "text/plain", body: "no" });
			}
			document_.resolve();
			await release.promise;
			await route.continue();
		},
	);
	// Evaluations wait for a pending document load, so the page reports itself.
	let shown;
	page.on("console", (message) => {
		if (message.text().startsWith("cover ")) shown = message.text();
	});
	await page.evaluate(() =>
		setInterval(() => {
			const cover = document.querySelector(".tp-loading");
			console.log("cover " + (cover.hidden ? "hidden" : "shown"));
		}, 20),
	);
	await title(page, role, posts.harbour).click({ noWaitAfter: true });
	await document_.promise;
	shown = undefined;
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.equal(shown, "cover shown", role + " keeps it until the page is left");
	release.resolve();
	await page.locator(".article-tools").waitFor();
	// The page script adds the cover, so an absent one proves nothing yet.
	await page.locator(cover).waitFor({ state: "attached" });
	assert.equal(await page.locator(cover).isVisible(), false);
	await page.goBack();
	await page.locator(".posts").waitFor();
	await page.locator(cover).waitFor({ state: "attached" });
	assert.equal(await page.locator(cover).isVisible(), false, "Back is clear");
	// The browser may also restore the page as it was left.
	await page.evaluate(() => {
		document.querySelector(".tp-loading").hidden = false;
		dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
	});
	assert.equal(await page.locator(cover).isVisible(), false);
	await context.close();
}

async function preferences() {
	const reduced = await open("guest", roles.guest.feed, {
		reducedMotion: "reduce",
	});
	await mark(reduced.page);
	const held = await hold(reduced.page, post("guest", posts.harbour));
	await title(reduced.page, "guest", posts.harbour).click();
	await held.started;
	await reduced.page.locator(cover).waitFor();
	assert.equal(
		await reduced.page
			.locator(cover + " i")
			.evaluate((node) => getComputedStyle(node).animationName),
		"none",
		"Reduced motion shows a still ring",
	);
	await reduced.page.evaluate(() => {
		const start = document.startViewTransition.bind(document);
		document.startViewTransition = (update) => {
			const transition = start(update);
			window.arrival = transition.ready.then(
				() => document.getAnimations().length,
			);
			return transition;
		};
	});
	held.release();
	await swapped(reduced.page, 1);
	assert.equal(await reduced.page.evaluate(() => window.arrival), 0);
	assert.deepEqual(reduced.errors, []);
	await reduced.context.close();

	const forced = await open("guest", roles.guest.feed, {
		forcedColors: "active",
	});
	const busy = await hold(forced.page, post("guest", posts.harbour));
	await title(forced.page, "guest", posts.harbour).click();
	await busy.started;
	await forced.page.locator(cover).waitFor();
	const colors = await forced.page.locator(cover).evaluate((node) => {
		const style = getComputedStyle(node);
		return [style.color, style.backgroundColor];
	});
	assert.notEqual(colors[0], colors[1]);
	busy.release();
	await forced.context.close();

	const context = await signedIn(browser, url, undefined);
	await context.addInitScript(() =>
		Object.defineProperty(document, "startViewTransition", {
			value: undefined,
		}),
	);
	const page = await context.newPage();
	await page.goto(origin + roles.guest.feed);
	await mark(page);
	await title(page, "guest", posts.harbour).click();
	await swapped(page, 1);
	assert.equal(await kept(page), "true,true,true", "Swaps without the API");
	await context.close();

	const plain = await signedIn(browser, url, undefined, {
		javaScriptEnabled: false,
	});
	const reader = await plain.newPage();
	await reader.goto(origin + roles.guest.feed);
	await title(reader, "guest", posts.harbour).click();
	await reader.locator(".article-tools").waitFor();
	await plain.close();
}

/** The phone drawer is a modal dialog; the cover must still be above it. */
async function drawer() {
	const { context, page, errors } = await open("member", paths.feed, {
		viewport: { width: 390, height: 844 },
	});
	await mark(page);
	const held = await hold(
		page,
		(address) => address.searchParams.get("view") === "starred",
	);
	await page.getByRole("button", { name: "Open navigation" }).click();
	await page
		.locator("[data-drawer]")
		.getByRole("link", { name: "Starred", exact: true })
		.click();
	await held.started;
	await page.locator(cover).waitFor();
	await page.screenshot({ path: `${evidence}/member-drawer-cover.png` });
	held.release();
	await swapped(page, 1);
	assert.equal(await page.locator("[data-drawer]").getAttribute("open"), null);
	assert.equal(
		await page.evaluate(() => document.activeElement?.isConnected),
		true,
	);
	assert.deepEqual(errors, []);
	await context.close();
}

/** Comment links from the feed land on their target after a swap. */
async function targets() {
	const { context, page, errors } = await open("member", paths.feed);
	await mark(page);
	await page
		.locator(
			`.posts a.reaction[href="/?view=post&id=${posts.harbour}#postComments"]`,
		)
		.first()
		.click();
	await swapped(page, 1);
	assert.match(page.url(), /#postComments$/);
	await page.waitForFunction(() => {
		const { top } = document.querySelector("#postComments").getBoundingClientRect();
		return top >= 0 && top < innerHeight;
	});
	assert.equal(await kept(page), "true,true,true");
	assert.deepEqual(errors, []);
	await context.close();
}

/** The number of the bell changes while the next page loads. */
async function bell() {
	const { context, page, errors } = await open("admin", paths.feed);
	await mark(page);
	const number = () => page.locator("[data-bell] .badge").innerText();
	const before = Number(await number());
	const starred = await hold(page, (address) => address.search === "?view=starred");
	await page.locator('.rail a[href="/?view=starred"]').click();
	await starred.started;
	await page.locator(".tp > header input[name=q]").click();
	await page.keyboard.type("harb");
	await memberLifecycle(
		await fixture.mf.getBindings(),
		new Request(url, { method: "POST", headers: { cookie: cookies.member, origin } }),
	).comment(posts.harbour, { body: "Come and see.", key: crypto.randomUUID() });
	starred.release();
	await swapped(page, 1);
	assert.equal(await kept(page), "true,true,true");
	await page.keyboard.type("our");
	assert.equal(await page.locator(".tp > header input[name=q]").inputValue(), "harbour");
	await page.waitForFunction(
		(count) => document.querySelector("[data-bell] .badge").textContent === count,
		String(before + 1),
	);
	assert.deepEqual(errors, []);
	await context.close();
}

/** Who is reading changes while a page is open. */
async function access() {
	const guest = await open("guest", "/public");
	const member = await open("member", paths.feed);
	const author = await open("member", paths.feed);
	await mark(guest.page);
	await mark(member.page);
	await mark(author.page);
	// A guest document must not show a member page under the guest policy.
	await guest.context.addCookies([
		{
			name: cookies.member.split("=")[0],
			value: cookies.member.slice(cookies.member.indexOf("=") + 1),
			url: origin,
			httpOnly: true,
		},
	]);
	await guest.page.evaluate(() => {
		const link = document.createElement("a");
		link.href = "/";
		link.id = "probe";
		link.textContent = "home";
		document.querySelector("main").prepend(link);
	});
	await guest.page.locator("#probe").click();
	await guest.page.locator("[data-reader]:not([data-reader=guest])").waitFor();
	assert.equal(await guest.page.evaluate(() => !!window.trace), false);
	await guest.context.clearCookies();

	// Signed out, a public post still opens, as the page that guests get.
	await member.context.clearCookies();
	await title(member.page, "member", posts.harbour).click();
	await member.page.waitForURL(/\/public\/articles\//);
	await member.page.locator("[data-reader=guest]").waitFor();
	assert.equal(await member.page.evaluate(() => !!window.trace), false);
	await member.context.close();
	await author.context.clearCookies();
	await author.page.locator('a[href="/?view=starred"]').first().click();
	await author.page.waitForURL(/\/account\?back=/);
	assert.equal(await author.page.locator("[data-reader]").count(), 0);
	await author.context.close();

	await guest.page.goto(origin + "/public");
	await guest.page.waitForLoadState("networkidle");
	await title(guest.page, "guest", posts.harbour).click();
	await guest.page.locator(".article-tools").waitFor();
	await guest.page.waitForFunction(() => location.pathname !== "/public");
	const db = await fixture.mf.getD1Database("DB");
	await db.prepare("UPDATE tp_public_site SET enabled=0").run();
	await guest.page.goBack();
	await guest.page.getByRole("heading", { name: "Not found" }).waitFor();
	assert.equal(await guest.page.locator("[data-reader]").count(), 0);
	assert.doesNotMatch(await guest.page.innerText("body"), /harbour/i);
	await guest.context.close();
}

try {
	await Promise.all([inPlace("member"), inPlace("guest")]);
	await Promise.all([returning("member"), returning("guest"), notified(), forgotten()]);
	await Promise.all([plainAddress("member"), plainAddress("guest")]);
	for (const role of ["member", "guest"])
		await Promise.all(
			[1440, 390].flatMap((width) =>
				["light", "dark"].map((scheme) => motion(role, width, scheme)),
			),
		);
	for (const role of ["member", "guest"])
		await Promise.all(
			[1440, 390].flatMap((width) =>
				["light", "dark"].map((scheme) => inside(role, width, scheme)),
			),
		);
	await Promise.all([
		views("member"),
		views("admin"),
		tabCover(1440),
		tabCover(390),
	]);
	await Promise.all([slow("member"), slow("guest")]);
	await Promise.all([handover("member"), handover("guest")]);
	await Promise.all([preferences(), drawer(), targets()]);
	await Promise.all([released(), cancelled(), backward(), bell()]);
	await access();
	console.log("Page transitions, loading cover and reader boundaries passed");
} finally {
	await browser.close();
	await fixture.mf.dispose();
	await fixture.gate.dispose();
}
