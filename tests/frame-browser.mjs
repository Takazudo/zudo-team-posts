// What surrounds every page: the focus outline in the menu, the footer and the
// zone of all times. Also the Starred page, whose heading takes the place of
// the team's.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { memberArticles } from "../packages/zudo-team-posts/dist/server.js";
import { post } from "../scripts/local.mjs";
import { signedIn, visualFixture } from "./visual/fixture.mjs";

const fixture = await visualFixture();
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const { paths, mf } = fixture;
const { origin } = fixture.url;
const problems = [];

async function open(who, path, options = {}) {
	const context = await signedIn(browser, fixture.url, fixture.cookies[who], {
		reducedMotion: "reduce",
		locale: "en-US",
		viewport: { width: 1280, height: 900 },
		...options,
	});
	const page = await context.newPage();
	page.setDefaultTimeout(5000);
	page.on("pageerror", (error) => problems.push(error.message));
	await page.goto(origin + path);
	await page.waitForLoadState("networkidle");
	return page;
}
const footer = (page) => page.getByRole("contentinfo");
const heading = (page) => page.getByRole("heading", { level: 1 }).innerText();
const rows = (page) => page.locator(".posts > article").count();
/** Waits until a scroll has ended and is remembered with the page. */
const settled = (page) =>
	page.waitForFunction(() => history.state?.y === scrollY);
/** Publishes short posts, so that a list is longer than one page. */
async function publish(who, topic, count) {
	const api = memberArticles(
		await mf.getBindings(),
		new Request(origin, {
			method: "POST",
			headers: { origin, cookie: fixture.cookies[who] },
		}),
	);
	const ids = [];
	for (let i = 0; i < count; i++) {
		const { id } = await api.save(
			{ title: topic + " " + i, summary: "Synthetic", body: "Text", topic },
			{ expected: 0, key: crypto.randomUUID(), publish: true },
		);
		ids.push(id);
	}
	return { api, ids };
}

/** Focuses each control of a menu and lists the outlines its scroller cuts off. */
const outlines = (page, menu) =>
	page.locator(menu).evaluate((nav) => {
		const controls = Array.from(
			nav.querySelectorAll("a, button, summary"),
		).filter((node) => node.checkVisibility());
		const box = nav.getBoundingClientRect();
		// A control that has the focus from a click would keep it without a ring.
		document.activeElement.blur();
		const cut = controls.filter((node) => {
			node.focus({ focusVisible: true });
			const style = getComputedStyle(node);
			const width = Number.parseFloat(style.outlineWidth);
			if (style.outlineStyle === "none" || width < 2) return true;
			const reach = width + Number.parseFloat(style.outlineOffset);
			const { left, right, top, bottom } = node.getBoundingClientRect();
			return (
				left - reach < box.left ||
				right + reach > box.left + nav.clientWidth ||
				top - reach < box.top ||
				bottom + reach > box.top + nav.clientHeight
			);
		});
		return {
			controls: controls.length,
			scrolls: nav.scrollHeight > nav.clientHeight,
			cut: cut.map((node) => node.textContent.trim() || node.ariaLabel),
		};
	});

const tests = {
	async "the skip link shows its whole focus outline"() {
		for (const [who, path] of [
			["admin", paths.feed],
			[undefined, paths.guestArticle],
		]) {
			for (const width of [390, 1280]) {
				for (const colorScheme of ["light", "dark"]) {
					const page = await open(who, path, {
						viewport: { width, height: 900 },
						colorScheme,
					});
					await page.keyboard.press("Tab");
					const skip = page.getByRole("link", { name: "Skip to content" });
					const outline = await skip.evaluate((link) => {
						const rect = link.getBoundingClientRect();
						const style = getComputedStyle(link);
						const outlineWidth = Number.parseFloat(style.outlineWidth);
						const reach = outlineWidth + Number.parseFloat(style.outlineOffset);
						return {
							visible:
								link.matches(":focus-visible") &&
								style.outlineStyle !== "none" &&
								outlineWidth > 0,
							clipped:
								rect.left < reach ||
								rect.right + reach > innerWidth ||
								rect.top < reach ||
								rect.bottom + reach > innerHeight,
						};
					});
					assert.deepEqual(
						outline,
						{ visible: true, clipped: false },
						`${who ?? "guest"} at ${width}px in ${colorScheme}`,
					);
					await page.keyboard.press("Enter");
					await page.waitForURL(/#content$/);
					assert.equal(await page.locator("main:target").count(), 1);
					await page.context().close();
				}
			}
		}
	},

	async "the menu shows the whole focus outline"() {
		// The low window makes the menu scroll.
		for (const height of [900, 330]) {
			const page = await open("admin", paths.feed, {
				viewport: { width: 1280, height },
			});
			const wide = await outlines(page, ".rail nav");
			assert.deepEqual([wide.cut, wide.scrolls], [[], height === 330]);
			assert.ok(wide.controls > 7);
			await page.getByRole("button", { name: "Compact navigation" }).click();
			const compact = await outlines(page, ".rail nav");
			assert.deepEqual(compact.cut, []);
			assert.ok(compact.controls > 6);
			await page.setViewportSize({ width: 390, height });
			await page.getByRole("button", { name: "Open navigation" }).click();
			const drawer = await outlines(page, "[data-drawer] nav");
			assert.deepEqual(drawer.cut, []);
			assert.ok(drawer.controls > 6);
		}
	},

	async "dialogs open and close in a browser that doesn't know commandfor"() {
		const page = await open("member", paths.account);
		await page.addInitScript(() => {
			delete HTMLButtonElement.prototype.commandForElement;
			const ignore = (event) => event.target.closest("[commandfor]") && event.preventDefault();
			addEventListener("click", ignore, true);
		});
		await page.reload();
		const profile = page.getByRole("button", { name: "Edit profile" });
		const dialog = page.getByRole("dialog");
		await profile.focus();
		await page.keyboard.press("Enter");
		await dialog.getByLabel("Display name").waitFor();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await dialog.waitFor({ state: "hidden" });
		assert.equal(await page.locator(":focus").innerText(), "Edit profile");
	},

	async "everybody sees the links they can open"() {
		const site = "https://zudo-team-posts.zudolab.dev/";
		const source = "https://github.com/Takazudo/zudo-team-posts";
		const license =
			source + "/blob/main/packages/zudo-team-posts/LICENSE";
		const help = [site, site + "notation", source, site, license];
		const member = (id, ...admin) => [
			"/?view=feed",
			"/?view=feed",
			"/?view=starred",
			"/?view=drafts",
			"/?view=write",
			...admin,
			"/?view=assets#companions",
			"/?view=profile&id=" + id,
			"/account",
			"/connections",
			"/?view=settings",
			...help,
		];
		const { ids } = fixture;
		for (const [who, path, expected] of [
			[
				"admin",
				paths.feed,
				member(ids.admin, "/?view=team", "/account#members"),
			],
			["admin", paths.account, member(ids.admin, "/?view=team", "/account#members")],
			["member", paths.article, member(ids.member)],
			[
				"guest",
				"/",
				[
					"/public",
					"/public",
					"/account?back=" + encodeURIComponent(paths.feed),
					...help,
				],
			],
		]) {
			const page = await open(who, path);
			const links = await footer(page)
				.locator("a")
				.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href")));
			assert.deepEqual(links, expected, who + " " + path);
			for (const link of new Set(links.filter((href) => href[0] === "/"))) {
				const answer = await page.request.get(origin + link);
				assert.equal(answer.status(), 200, who + " " + link);
			}
		}
		const [, year] = readFileSync(
			new URL("../packages/zudo-team-posts/LICENSE", import.meta.url),
			"utf8",
		).match(/Copyright \(c\) (\d{4})/);
		const page = await open("guest", "/");
		await footer(page).getByText(`zudo-team-posts © ${year} Takazudo`).waitFor();
	},

	async "the navigation drawer works by keyboard and returns the focus"() {
		const page = await open("member", paths.feed, {
			viewport: { width: 390, height: 720 },
		});
		await page.evaluate(() => {
			window.sameDocument = true;
			window.openings = 0;
			const { showModal } = HTMLDialogElement.prototype;
			HTMLDialogElement.prototype.showModal = function () {
				window.openings++;
				showModal.call(this);
			};
		});
		const menu = page.getByRole("button", { name: "Open navigation" });
		const drawer = page.getByRole("dialog", { name: "Navigation" });
		const close = drawer.getByRole("button", { name: "Close navigation" });
		const links = drawer.getByRole("navigation", { name: "Team" }).getByRole("link");
		const focused = (locator) =>
			locator.evaluate((node) => node === document.activeElement);
		let opened = 0;
		const openDrawer = async () => {
			assert.equal(await focused(menu), true);
			await page.keyboard.press("Enter");
			await drawer.waitFor();
			// A second listener would open it twice.
			assert.equal(await page.evaluate(() => window.openings), ++opened);
			assert.equal(await drawer.locator("nav").count(), 1);
			assert.equal(await focused(close), true);
		};
		const closed = async () => {
			await drawer.waitFor({ state: "hidden" });
			// The menu goes back to its place in the "close" event, a moment later.
			await page.locator(".rail > nav").waitFor({ state: "attached" });
			assert.equal(await focused(menu), true);
		};

		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		await openDrawer();
		const expected = await links.evaluateAll((nodes) => nodes.map((node) => node.href));
		assert.ok(expected.length > 4);
		const reached = [];
		for (let stop = 0; stop < expected.length; stop++) {
			await page.keyboard.press("Tab");
			reached.push(
				await drawer.evaluate(
					(dialog) =>
						dialog.contains(document.activeElement) &&
						document.activeElement.checkVisibility() &&
						document.activeElement.href,
				),
			);
		}
		assert.deepEqual(reached, expected);
		await page.keyboard.press("Escape");
		await closed();

		await openDrawer();
		await page.keyboard.press("Enter");
		await closed();

		// The header stays when the page is swapped, but the script runs again.
		await openDrawer();
		await drawer.getByRole("link", { name: "Starred", exact: true }).press("Enter");
		await page.getByRole("heading", { name: "Starred", level: 1 }).waitFor();
		assert.equal(await page.evaluate(() => window.sameDocument), true);
		await drawer.waitFor({ state: "hidden" });
		await menu.focus();
		await openDrawer();
		await page.keyboard.press("Escape");
		await closed();
	},

	async "the menu leads to the companions, below the images"() {
		// Enough images to push the companions out of the window.
		const db = await mf.getD1Database("DB");
		await db
			.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<12)
 INSERT INTO tp_assets(id,owner,label,folder,mime,bytes,purpose) SELECT 'many-'||i,?,'Many '||i,'','image/png',1,'article' FROM n`)
			.bind(fixture.ids.member)
			.run();
		for (const width of [1280, 390]) {
			const page = await open("member", paths.feed, {
				viewport: { width, height: 800 },
			});
			const inView = (expected) =>
				page.waitForFunction((expected) => {
					const part = document.querySelector("#companions");
					if (!part) return false;
					const { top, bottom } = part.getBoundingClientRect();
					const bar = document.querySelector(".tp > header");
					return (
						expected ===
						(top >= bar.getBoundingClientRect().bottom &&
							bottom <= innerHeight)
					);
				}, expected);
			const follow = async () => {
				if (width === 390)
					await page.getByRole("button", { name: "Open navigation" }).click();
				await page
					.getByRole("navigation", { name: "Team" })
					.getByRole("link", { name: "AI companions" })
					.click();
			};
			await follow();
			await inView(true);
			// The images start at the top, also from the same page.
			await page
				.getByRole("banner")
				.getByRole("link", { name: "Images", exact: true })
				.click();
			await page.waitForFunction(() => scrollY === 0);
			await inView(false);
			await follow();
			await inView(true);
			await footer(page).getByRole("link", { name: "AI companions" }).click();
			await inView(true);
		}
		await db.prepare("DELETE FROM tp_assets WHERE id LIKE 'many-%'").run();
	},

	async "the header covers neither the focus nor what a link leads to"() {
		const db = await mf.getD1Database("DB");
		const comment = await db
			.prepare("SELECT id FROM tp_comments WHERE post=? ORDER BY recorded LIMIT 1")
			.bind(fixture.posts.harbour)
			.first();
		for (const width of [1280, 390]) {
			const page = await open("member", paths.feed, {
				viewport: { width, height: 500 },
			});
			const covered = (selector) =>
				page.evaluate((selector) => {
					const node = document.querySelector(selector);
					const bar = document.querySelector(".tp > header");
					return (
						!bar.contains(node) &&
						node.getBoundingClientRect().top < bar.getBoundingClientRect().bottom
					);
				}, selector);
			await footer(page).getByRole("link").last().focus();
			let stops = 0;
			while (!(await page.locator(".tp > header :focus").count())) {
				await page.keyboard.press("Shift+Tab");
				assert.equal(await covered(":focus"), false, `stop ${stops++} at ${width}`);
			}
			assert.ok(stops > 20);
			const address = paths.article + "#comment-" + comment.id;
			await page.goto(origin + address);
			await page.locator(".message:target").waitFor();
			assert.equal(await covered(".message:target"), false, `loaded at ${width}`);
			// The same link inside the app, as from a notification.
			await page.goto(origin + paths.notifications);
			await page.evaluate((href) => {
				const link = document.createElement("a");
				link.href = href;
				document.querySelector("main").append(link);
				link.click();
			}, address);
			await page.locator(".message:target").waitFor();
			await page.waitForFunction(() => scrollY > 0);
			assert.equal(await covered(".message:target"), false, `followed at ${width}`);
		}
	},

	async "a printed post has no header over its text"() {
		const page = await open("member", paths.notation);
		await page.evaluate(() => {
			document.documentElement.dataset.colorMode = "dark";
		});
		await page.emulateMedia({ media: "print" });
		assert.equal(await page.locator(".tp > header").isVisible(), false);
		assert.equal(await page.locator(".tp > .rail").isVisible(), false);
		assert.equal(await page.locator(".article-body").isVisible(), true);
		assert.equal(
			await page.evaluate(
				() => getComputedStyle(document.documentElement).colorScheme,
			),
			"light",
		);
		// No title is alone at the end of a page.
		assert.deepEqual(
			await page
				.locator(".article-body :is(h2, figcaption, .admonition-title)")
				.evaluateAll((titles) => [
					...new Set(titles.map((title) => getComputedStyle(title).breakAfter)),
				]),
			["avoid"],
		);
		// Long lines of code wrap, because paper doesn't scroll sideways.
		assert.deepEqual(
			await page.locator(".code-block pre").evaluateAll((blocks) =>
				blocks.filter((pre) => pre.scrollWidth > pre.clientWidth).length,
			),
			0,
		);
		// Nor are the last columns of a wide table cut off.
		assert.deepEqual(
			await page
				.locator(".table-scroll")
				.evaluateAll((boxes) => [
					...new Set(boxes.map((box) => getComputedStyle(box).overflowX)),
				]),
			["visible"],
		);
	},

	async "a switch shows whether it is on in high contrast themes"() {
		for (const path of [paths.account, paths.settings]) {
			const page = await open("member", path, {
				forcedColors: "active",
				colorScheme: "dark",
			});
			const colors = await page
				.locator("main input[type=checkbox]")
				.first()
				.evaluate((input) => [
					getComputedStyle(input).backgroundColor,
					getComputedStyle(input, "::before").backgroundColor,
				]);
			assert.deepEqual(colors, ["rgb(0, 0, 0)", "rgb(255, 255, 255)"], path);
		}
	},

	async "the editor's fields show the focus in high contrast themes"() {
		const page = await open("member", paths.editorNew, { forcedColors: "active" });
		for (const name of ["#title", "#summary", ".cm-content"]) {
			await page.locator(name).focus();
			// CodeMirror marks its focus a moment later.
			await page.waitForFunction((selector) => {
				const field = document.activeElement;
				const { outlineStyle, outlineColor } = getComputedStyle(
					field.closest(".cm-editor") ?? field,
				);
				return (
					field.matches(selector) &&
					outlineStyle === "solid" &&
					outlineColor !== "rgba(0, 0, 0, 0)"
				);
			}, name);
		}
	},

	async "fields are large enough that iPhones don't zoom into them"() {
		for (const [who, path] of [
			["member", paths.feed],
			["member", paths.editor],
			["member", paths.article],
			["member", paths.history],
			["member", paths.assets],
			["member", paths.searchForm],
			["admin", paths.account],
			["admin", paths.invitations],
			["admin", paths.settings],
			["admin", paths.slack],
			["admin", paths.team],
			["guest", "/account"],
		]) {
			const page = await open(who, path, {
				viewport: { width: 390, height: 800 },
			});
			// Only Safari on phones and tablets applies these rules, so do it here.
			const small = await page.evaluate(() => {
				let rules = 0;
				for (const sheet of document.styleSheets)
					for (const rule of Array.from(sheet.cssRules))
						if (rule.conditionText?.includes("-webkit-touch-callout"))
							for (const { cssText } of rule.cssRules) {
								sheet.insertRule(cssText, sheet.cssRules.length);
								rules++;
							}
				if (!rules) return ["no rule"];
				return Array.from(
					document.querySelectorAll(
						"input:not([type=hidden],[type=checkbox],[type=radio],[type=file]), select, textarea, .cm-content",
					),
				)
					.filter((node) => Number.parseFloat(getComputedStyle(node).fontSize) < 16)
					.map((node) => node.name || node.id || node.className);
			});
			assert.deepEqual(small, [], `${who} ${path}`);
			await page.context().close();
		}
	},

	async "a guest's way to sign in follows the page"() {
		const page = await open("guest", "/public");
		await page.evaluate(() => {
			window.sameDocument = document.querySelector(".tp > header");
		});
		const ways = async (expected) => {
			for (const place of ["banner", "contentinfo"])
				assert.equal(
					await page
						.getByRole(place)
						.getByRole("link", { name: "Sign in" })
						.getAttribute("href"),
					"/account?back=" + encodeURIComponent(expected),
					place,
				);
			// The header stays as it is, so a typed search is not lost.
			assert.equal(
				await page.evaluate(
					() => window.sameDocument === document.querySelector(".tp > header"),
				),
				true,
			);
		};
		await ways("/?view=feed");
		const title = "A fold through the harbour";
		await page.getByRole("link", { name: title }).click();
		await page.getByRole("heading", { level: 1, name: title }).waitFor();
		await ways("/?view=post&id=" + fixture.posts.harbour);
		await page.goBack();
		await page
			.locator(".posts")
			.getByRole("link", { name: "Design" })
			.first()
			.click();
		await page.getByRole("heading", { name: "Topic “Design”" }).waitFor();
		await ways("/?view=feed&topic=Design");
	},

	async "screens that fill the window and sign-in have no footer"() {
		for (const path of [paths.editor, paths.settings, paths.history]) {
			const page = await open("admin", path);
			assert.equal(await footer(page).count(), 0, path);
		}
		const db = await mf.getD1Database("DB");
		await db.prepare("UPDATE tp_public_site SET enabled=0").run();
		try {
			const page = await open("guest", "/");
			await page.getByRole("heading", { name: "Sign in" }).waitFor();
			assert.equal(await footer(page).count(), 0);
			assert.doesNotMatch(await page.content(), /site-footer|Takazudo/);
		} finally {
			await db.prepare("UPDATE tp_public_site SET enabled=1").run();
		}
	},

	async "times follow the zone of the browser"() {
		for (const [who, path] of [
			["guest", "/"],
			["admin", paths.feed],
		]) {
			const page = await open(who, path, { timezoneId: "Asia/Tokyo" });
			const zones = () =>
				page
					.locator("main time")
					.evaluateAll((nodes) =>
						nodes.map((node) => node.title.split(" ").at(-1)),
					);
			// The first page knows only the place of the request.
			assert.deepEqual([...new Set(await zones())], ["UTC"], who);
			await page.getByLabel("Sort posts").selectOption("oldest");
			await page.waitForURL(/sort=oldest/);
			await page.waitForFunction(() =>
				document.querySelector("main time")?.title.endsWith(" GMT+9"),
			);
			assert.deepEqual([...new Set(await zones())], ["GMT+9"], who);
		}
	},

	async "the footer ends the page or the window"() {
		for (const [width, height] of [
			[1440, 1300],
			[390, 1600],
			[1280, 600],
		]) {
			const page = await open("editor", paths.starred, {
				viewport: { width, height },
			});
			const [bottom, page_, left, right] = await footer(page).evaluate(
				(node) => {
					const box = node.getBoundingClientRect();
					return [
						box.bottom + scrollY,
						document.documentElement.scrollHeight,
						box.left,
						innerWidth - box.right,
					];
				},
			);
			assert.ok(Math.abs(bottom - page_) < 1, `${bottom} of ${page_}`);
			assert.equal(page_ > height, height === 600, "Short pages do not scroll");
			assert.deepEqual([left, right], [width > 1023 ? 224 : 0, 0]);
		}
		const phone = await open("admin", paths.feed, {
			viewport: { width: 390, height: 844 },
		});
		const links = await footer(phone)
			.locator("li")
			.evaluateAll((nodes) =>
				nodes.map((node) => {
					const { left, height } = node.getBoundingClientRect();
					return { left: Math.round(left), height };
				}),
			);
		assert.equal(new Set(links.map(({ left }) => left)).size, 2);
		assert.ok(links.every(({ height }) => height >= 36));
	},

	async "the button that hides the menu covers no footer link"() {
		for (const width of [1024, 1280, 1440, 2200]) {
			const page = await open("admin", paths.article, {
				viewport: { width, height: 700 },
			});
			for (const name of ["Hide navigation", "Show navigation"]) {
				const button = page.getByRole("button", { name });
				const { x, width: size } = await button.boundingBox();
				const first = await footer(page)
					.locator("a")
					.evaluateAll((nodes) =>
						Math.min(...nodes.map((n) => n.getBoundingClientRect().left)),
					);
				assert.ok(x + size <= first, `${width} ${name}`);
				await button.click();
			}
		}
	},

	async "a swapped page has its own footer, which does not move"() {
		const page = await open("admin", paths.feed, {
			reducedMotion: "no-preference",
		});
		await page.evaluate(() => {
			window.sameDocument = true;
			window.moving = [];
			const start = document.startViewTransition.bind(document);
			document.startViewTransition = (update) => {
				const transition = start(update);
				transition.ready.then(() => {
					for (const { effect } of document.getAnimations())
						window.moving.push(effect.pseudoElement);
				});
				return transition;
			};
		});
		await footer(page).getByRole("link", { name: "Starred" }).click();
		await page.getByRole("heading", { name: "Starred", level: 1 }).waitFor();
		await page.waitForFunction(() => window.moving.length);
		assert.deepEqual(
			await page.evaluate(() => [
				window.sameDocument,
				...new Set(window.moving),
				document.querySelector(".site-footer").getAnimations({ subtree: true })
					.length,
				document.querySelectorAll(".site-footer").length,
			]),
			[true, "::view-transition-new(tp-main)", 0, 1],
		);
		// This screen fills the window, so its page comes without a footer.
		await page.goto(origin + paths.drafts);
		await page.getByRole("link", { name: /^History of / }).first().click();
		await page.locator("#historyScreen").waitFor();
		assert.equal(await footer(page).count(), 0);
		await page.goBack();
		await footer(page).waitFor();
	},

	async "Starred is empty until the first star"() {
		const page = await open("editor", paths.starred);
		assert.equal(await heading(page), "Starred");
		await page.getByRole("heading", { name: "No starred posts yet" }).waitFor();
		assert.equal(
			await page.locator("main :is(form, select, fieldset)").count(),
			0,
		);
		assert.equal(await page.locator(".hero").count(), 0);
		await page.getByRole("link", { name: "Open the team feed" }).click();
		await page.locator(".hero h1").waitFor();
	},

	async "short labels stay on one line"() {
		const { api } = await publish("member", "Labels", 0);
		await api.organize({
			action: "create",
			name: "春のリソグラフ展 Spring risograph show",
			shared: true,
		});
		for (const width of [1280, 390]) {
			const page = await open("member", paths.profile, {
				viewport: { width, height: 800 },
			});
			if (width < 700)
				await page.getByRole("button", { name: "Open navigation" }).click();
			// Numbers of a busy team: on the bell, and beside a long name in the menu.
			const lines = await page.evaluate(() => {
				const bell = document.createElement("span");
				bell.className = "badge";
				document.querySelector("#notificationsBell").append(bell);
				const total = Array.from(document.querySelectorAll("nav a"))
					.find((link) => link.textContent.includes("Spring risograph"))
					.querySelector(".push");
				return [bell, total].map((node) =>
					["8", "34", "99+"].map((text) => {
						node.textContent = text;
						const range = document.createRange();
						range.selectNodeContents(node);
						return new Set(Array.from(range.getClientRects(), (r) => r.top))
							.size;
					}),
				);
			});
			assert.deepEqual(lines, [
				[1, 1, 1],
				[1, 1, 1],
			]);
			// The tooltip is all that the compact menu shows of a collection.
			for (const name of ["title", "aria-label"])
				assert.equal(
					await page
						.locator("nav a", { hasText: "Spring risograph" })
						.getAttribute(name),
					"春のリソグラフ展 Spring risograph show 0",
				);
			// A long name wraps beside its folder, not below it.
			const beside = await page
				.locator("[data-collections] a", { hasText: "Spring risograph" })
				.evaluate((link) => {
					const name = document.createRange();
					name.selectNode(link.lastChild);
					return (
						name.getBoundingClientRect().left >=
						link.querySelector("svg").getBoundingClientRect().right
					);
				});
			assert.equal(beside, true);
			await page.context().close();
		}
	},

	async "the number on the bell leaves the next icon free"() {
		for (const width of [1280, 768, 390, 320]) {
			const page = await open("member", paths.account, { viewport: { width, height: 800 } });
			const covered = await page.evaluate(() => {
				const bell = document.querySelector("#notificationsBell");
				const mark = document.createElement("span");
				mark.className = "badge";
				bell.querySelector(".badge")?.remove();
				bell.append(mark);
				const edge = Number.parseFloat(getComputedStyle(mark).borderRightWidth);
				const next = bell.nextElementSibling;
				const icon = (next.matches("script") ? next.nextElementSibling : next).querySelector("svg");
				return ["8", "34", "99+"].map((text) => {
					mark.textContent = text;
					const over = mark.getBoundingClientRect().right - edge - icon.getBoundingClientRect().left;
					return Math.max(0, Math.round(over));
				});
			});
			assert.deepEqual(covered, [0, 0, 0], String(width));
			await page.context().close();
		}
	},

	async "Starred keeps its controls when a filter hides everything"() {
		// Mina's only star is on an article that a person wrote.
		const page = await open("member", paths.starred);
		assert.match(await heading(page), /^Starred\s+1$/);
		await page.getByRole("button", { name: "AI agents", exact: true }).click();
		await page.getByText("No starred post matches.").waitFor();
		assert.match(await heading(page), /^Starred\s+1$/);
		assert.equal(await page.getByLabel("Sort posts").isVisible(), true);
		await page.goto(origin + paths.starred + "&topic=None");
		await page.getByText("No starred post matches.").waitFor();
		await page.getByRole("link", { name: "Show all starred posts" }).click();
		await page.locator(".posts > article").waitFor();
	},

	async "a star keeps the place in a long feed"() {
		const { ids } = await publish("editor", "Far down", 12);
		const page = await open("member", "/");
		await page.locator("[data-more]").scrollIntoViewIfNeeded();
		const button = page
			.locator("article", { has: page.locator(`a[href*="${ids[0]}"]`) })
			.locator(".reaction[type=submit]");
		await button.scrollIntoViewIfNeeded();
		await settled(page);
		const place = () =>
			page.evaluate(() => [
				scrollY,
				document.querySelectorAll(".posts > article").length,
				history.length,
				performance.timeOrigin,
			]);
		const before = await place();
		assert.ok(before[0] > 1000 && before[1] > 10, "far down");
		const look = () =>
			button.evaluate((node) => [
				node.ariaLabel,
				node.ariaPressed,
				node.textContent.trim(),
			]);
		const none = ["Star · 0", "false", "0"];
		const mine = ["Unstar · 1", "true", "1"];
		assert.deepEqual(await look(), none);
		// The page translation of a browser puts an element around each text, and
		// some languages have digits of their own.
		await button.evaluate((node) => {
			const translated = document.createElement("font");
			node.lastChild.replaceWith(translated);
			translated.append(" ۰");
		});
		for (const [act, label, expected] of [
			[() => button.click(), "Unstar · 1", mine],
			[() => page.keyboard.press("Enter"), "Star · 0", none],
			[() => page.keyboard.press("Space"), "Unstar · 1", mine],
		]) {
			await act();
			await page.locator(`:focus[aria-label="${label}"]`).waitFor();
			assert.deepEqual(await look(), expected);
			assert.deepEqual(await place(), before);
		}
		await page.goto(origin + paths.starred);
		await page.locator(`article a[href*="${ids[0]}"]`).first().waitFor();

		// Whatever goes wrong, the answer to the form says it.
		await page.context().clearCookies();
		await page.getByRole("button", { name: "Unstar · 1" }).first().click();
		await page.getByRole("heading", { name: "Sign in first" }).waitFor();
	},

	async "Back returns to the place in a long feed"() {
		await publish("editor", "Long way", 45);
		const page = await open("member", paths.feed + "&topic=Long+way");
		const articles = page.locator(".posts > article");
		const complete = () =>
			page.waitForFunction(
				() => document.querySelectorAll(".posts > article").length === 45,
			);
		for (let n = 10; n < 45; n += 10) {
			await articles.nth(n - 1).scrollIntoViewIfNeeded();
			await page.mouse.wheel(0, 2000);
			await articles.nth(n).waitFor();
		}
		await complete();
		const link = articles.nth(38).locator("h3 a");
		await link.scrollIntoViewIfNeeded();
		await settled(page);
		const y = await page.evaluate(() => scrollY);
		const read = async () => {
			await page.getByRole("heading", { level: 1, name: /^Long way/ }).waitFor();
			await page.waitForLoadState("networkidle");
		};
		await link.click();
		await read();

		// The four added pages load side by side, not one after the other.
		let loading = 0;
		let most = 0;
		await page.route(/cursor=/, async (route) => {
			most = Math.max(most, ++loading);
			await new Promise((resolve) => setTimeout(resolve, 400));
			loading--;
			await route.continue();
		});
		await page.goBack();
		await articles.first().waitFor();
		// What is left of the swipe that went back doesn't count as moving on.
		await page.mouse.wheel(300, 0);
		await page.keyboard.press("Shift");
		await page.waitForFunction((y) => Math.abs(scrollY - y) < 5, y);
		await complete();
		assert.equal(most, 4);

		// Somebody who already moves on is not pulled back.
		await page.goForward();
		await read();
		await page.goBack();
		await articles.first().waitFor();
		await page.mouse.wheel(0, -5000);
		await complete();
		await page.waitForTimeout(200);
		assert.ok((await page.evaluate(() => scrollY)) < 100);

		// The list that is left may still be scrolling.
		await page.evaluate((y) => scrollTo(0, y), y);
		await settled(page);
		await page.locator(".rail").getByRole("link", { name: "Team feed", exact: true }).click();
		await page.waitForFunction(
			() => document.querySelectorAll(".posts > article").length === 10,
		);
		const held = Promise.withResolvers();
		const list = /topic=Long\+way$/;
		await page.route(list, async (route) => {
			await held.promise;
			await route.continue();
		});
		await page.goBack();
		await page.mouse.wheel(0, 300);
		await page.waitForFunction(() => scrollY > 100);
		await page.waitForTimeout(200);
		held.resolve();
		await page.waitForFunction((y) => Math.abs(scrollY - y) < 5, y);
		await complete();
		await page.unroute(list);
	},

	async "Back returns to the end of a post"() {
		const page = await open("member", paths.article);
		// The editor takes the place of a plain field when the scripts have started.
		const editor = page.locator("#newComment .cm-content");
		await editor.waitFor();
		await page.keyboard.press("End");
		const end = () =>
			page.waitForFunction(
				() =>
					scrollY > 0 &&
					scrollY === history.state?.scrollY &&
					scrollY + innerHeight === document.documentElement.scrollHeight,
			);
		await end();
		await footer(page).getByRole("link", { name: "Starred" }).click();
		await page.getByRole("heading", { level: 1, name: /^Starred/ }).waitFor();
		await page.goBack();
		await editor.waitFor();
		await end();
	},

	async "the count covers more than one page and follows the stars"() {
		const { api, ids } = await publish("admin", "Kept", 12);
		for (const post of ids)
			await api.organize({ action: "star", post, add: true });
		const page = await open("admin", paths.starred, {
			viewport: { width: 1280, height: 500 },
		});
		assert.match(await heading(page), /^Starred\s+12$/);
		await page.locator("[data-more]").scrollIntoViewIfNeeded();
		await page.waitForFunction(
			() => document.querySelectorAll(".posts > article").length === 12,
		);
		// The post keeps its place until the next visit, and the focus stays on its star.
		const star = page.locator(".reaction[type=submit]").nth(10);
		await star.scrollIntoViewIfNeeded();
		await settled(page);
		const y = await page.evaluate(() => scrollY);
		await star.focus();
		for (const [label, total] of [
			["Star · 0", 11],
			["Unstar · 1", 12],
			["Star · 0", 11],
		]) {
			await page.keyboard.press("Enter");
			await page.getByRole("heading", { name: RegExp(`^Starred\\s+${total}$`) }).waitFor();
			assert.equal(await page.locator(":focus").getAttribute("aria-label"), label);
			assert.equal(await rows(page), 12);
			assert.equal(await page.evaluate(() => scrollY), y);
		}
		await page.reload();
		await page.waitForFunction(
			() => document.querySelectorAll(".posts > article").length === 11,
		);
		assert.match(await heading(page), /^Starred\s+11$/);
		// A withdrawn post leaves the list, so it is not counted either.
		await (await mf.getD1Database("DB"))
			.prepare("UPDATE tp_posts SET published=NULL WHERE id=(SELECT post FROM tp_stars WHERE member=? LIMIT 1)")
			.bind(fixture.ids.admin)
			.run();
		await page.reload();
		assert.match(await heading(page), /^Starred\s+10$/);
		assert.equal(await rows(page), 10);
	},

	async "images that are deleted one after the other keep their places"() {
		const db = await mf.getD1Database("DB");
		await db
			.prepare("INSERT INTO tp_companions(id,owner,name,last_used) VALUES('quill',?1,'Quill',2),('reed',?1,'Reed',1)")
			.bind(fixture.ids.editor)
			.run();
		const page = await open("editor", "/?view=assets");
		await page.evaluate(async () => {
			const canvas = document.createElement("canvas");
			canvas.width = canvas.height = 40;
			canvas.getContext("2d").fillRect(0, 0, 20, 20);
			const image = await new Promise((done) => canvas.toBlob(done));
			for (const label of ["One", "Two", "Three", "Four", "quill", "reed"]) {
				const body = new FormData();
				body.set("action", "upload");
				if (label === label.toLowerCase()) body.set("companion", label);
				else body.set("label", label);
				body.set("image", image, "image.png");
				await fetch(location, { method: "POST", body });
			}
		});
		await page.reload();
		const images = page.locator(".library:not(.companions) article");
		const labels = () => images.locator("strong").allInnerTexts();
		const before = await labels();
		assert.equal(before.length, 4);
		const buttons = await images.getByRole("button", { name: "Delete" }).all();
		const places = await Promise.all(buttons.map((button) => button.boundingBox()));
		for (const [i, { x, y, width, height }] of places.slice(0, 3).entries()) {
			await Promise.all([
				page.waitForResponse((response) => response.request().method() === "POST"),
				page.mouse.click(x + width / 2, y + height / 2),
			]);
			await page.waitForLoadState("networkidle");
			assert.deepEqual(await labels(), before);
			assert.equal(await images.nth(i).getByRole("button").innerText(), "Deleted");
		}
		// The image of a companion loads the page again, and the keyboard goes on with the next one.
		const remove = (name) =>
			page.locator(".companions article", { hasText: name }).getByRole("button", { name: "Remove image" });
		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		await remove("Quill").and(page.locator(":focus")).waitFor();
		await page.keyboard.press("Enter");
		await remove("Quill").waitFor({ state: "detached" });
		await remove("Reed").and(page.locator(":focus")).waitFor();
		assert.deepEqual(await labels(), before.slice(3));
	},

	async "notifications that are marked as read one after the other keep their places"() {
		const db = await mf.getD1Database("DB");
		const { editor, admin } = fixture.ids;
		await db
			.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<20)
 INSERT INTO tp_inbox(member,kind,post,actor,subject,recorded) SELECT ?1,'comment',(SELECT id FROM tp_posts WHERE published IS NOT NULL LIMIT 1),?2,'many-'||i,unixepoch()+i FROM n`)
			.bind(editor, admin)
			.run();
		const unread = async () =>
			(await db.prepare("SELECT id FROM tp_inbox WHERE member=? AND seen IS NULL").bind(editor).all()).results.map(
				({ id }) => String(id),
			);
		for (const [menu, filter] of [[true, ""], [true, "&filter=unread"], [false, ""], [false, "&filter=unread"]]) {
			await db.prepare("UPDATE tp_inbox SET seen=NULL WHERE member=?").bind(editor).run();
			const page = await open("editor", menu ? paths.feed : paths.notifications + filter);
			const inbox = page.locator(".inbox");
			if (menu) {
				await page.locator("#notificationsBell").click();
				if (filter) await inbox.getByRole("link", { name: /^Unread/ }).click();
				await inbox.getByRole("link", { name: filter ? /^Unread/ : "All" }).and(page.locator("[aria-current]")).waitFor();
			}
			const lines = inbox.locator(".noti");
			const count = await lines.count();
			const before = await unread();
			const left = (n) => inbox.getByRole("link", { name: "Unread " + (before.length - n), exact: true }).waitFor();
			const scrolled = () => page.evaluate(() => scrollY + (document.querySelector(".inbox-pop")?.scrollTop ?? 0));
			await lines.nth(15).scrollIntoViewIfNeeded();
			const place = await scrolled();
			assert.ok(place > 0);
			const marks = await Promise.all(
				[12, 13, 14, 15].map(async (i) => {
					const mark = lines.nth(i).getByRole("button");
					return { id: await lines.nth(i).getAttribute("data-notice"), mark, box: await mark.boundingBox() };
				}),
			);
			const press = ({ box: { x, y, width, height } }) => page.mouse.dblclick(x + width / 2, y + height / 2);

			// The second click of a double click and a second Enter don't open the post.
			await press(marks[0]);
			await left(1);
			await page.keyboard.press("Tab");
			await page.keyboard.press("Tab");
			await page.keyboard.press("Enter");
			await left(2);
			await page.keyboard.press("Enter");
			await marks[1].mark.and(page.locator(":focus")).and(inbox.getByRole("button", { name: /^Read · / })).waitFor();

			// The answer for the first of two comes last.
			let release;
			const second = new Promise((done) => (release = done));
			await page.route("**/*", async (route) => {
				const request = route.request();
				if (request.method() !== "POST") return route.continue();
				const response = await route.fetch();
				if (request.postData().includes(`id=${marks[2].id}&`)) await second;
				else setTimeout(release, 200);
				await route.fulfill({ response });
			});
			await press(marks[2]);
			await press(marks[3]);
			await marks[2].mark.and(inbox.getByRole("button", { name: /^Read · / })).waitFor();
			await left(4);

			const now = await unread();
			assert.deepEqual(
				before.filter((id) => !now.includes(id)).sort(),
				marks.map(({ id }) => id).sort(),
			);
			assert.equal(await lines.count(), count);
			assert.equal(await scrolled(), place);
			assert.equal(await page.locator("#notificationsBell .badge").innerText(), String(now.length));
			if (!menu || filter) continue;

			// A list that the server made before the notification was read is corrected.
			await page.unroute("**/*");
			let listed;
			const list = new Promise((done) => (listed = done));
			await page.route("**/*", async (route) => {
				if (route.request().method() === "POST") await list;
				await route.continue();
			});
			const line = page.locator(`[data-notice="${await lines.nth(11).getAttribute("data-notice")}"]`);
			await line.getByRole("button").click();
			await inbox.getByRole("link", { name: /^Unread/ }).click();
			await inbox.getByRole("link", { name: /^Unread/ }).and(page.locator("[aria-current]")).waitFor();
			await line.waitFor();
			listed();
			await line.waitFor({ state: "detached" });
			await inbox.getByRole("link", { name: "Unread " + (now.length - 1), exact: true }).waitFor();
		}
		await db.prepare("DELETE FROM tp_inbox WHERE subject LIKE 'many-%'").run();
	},

	async "deleting a post asks first and keeps the place in My posts"() {
		await publish("editor", "Old note", 7);
		const page = await open("editor", "/?view=drafts", {
			viewport: { width: 1280, height: 500 },
		});
		const titles = () => page.locator(".managed-title h2").allInnerTexts();
		const before = await titles();
		assert.deepEqual(before.slice(0, 3), ["Old note 6", "Old note 5", "Old note 4"]);
		const remove = (title) => page.getByRole("button", { name: "Delete " + title });
		// Somebody else's post, which this member may edit, has no such button.
		assert.equal(await remove("A fold through the harbour").count(), 0);
		await remove("Old note 2").scrollIntoViewIfNeeded();
		const y = await page.evaluate(() => scrollY);
		assert.ok(y > 100);
		const dialog = page.getByRole("dialog", { name: "Delete this post?" });
		const keep = page.getByRole("button", { name: "Keep the post" });
		const focused = (button) => button.and(page.locator(":focus")).waitFor();
		await remove("Old note 2").focus();
		await page.keyboard.press("Enter");
		await dialog.getByText("Old note 2").waitFor();
		await focused(keep);
		await page.keyboard.press("Enter");
		await dialog.waitFor({ state: "hidden" });
		await focused(remove("Old note 2"));

		await page.keyboard.press("Enter");
		await focused(keep);
		await page.keyboard.press("Tab");
		await page.keyboard.press("Enter");
		await remove("Old note 2").waitFor({ state: "detached" });
		await focused(remove("Old note 1"));
		// The page may fill up with the next older post.
		assert.deepEqual(
			(await titles()).slice(0, before.length - 1),
			before.filter((title) => title !== "Old note 2"),
		);
		assert.ok(Math.abs((await page.evaluate(() => scrollY)) - y) < 5);

		const plain = await open("editor", "/?view=drafts", { javaScriptEnabled: false });
		await plain.getByRole("button", { name: "Delete Old note 4" }).click();
		await plain.getByRole("button", { name: "Delete the post" }).click();
		await plain.getByRole("button", { name: "Delete Old note 4" }).waitFor({ state: "detached" });
		assert.equal(new URL(plain.url()).search, "?view=drafts");
	},

	async "a double click signs in, and doesn't delete a post"() {
		// A code works only once, so the site would refuse a second request.
		await (await mf.getD1Database("DB")).exec("DELETE FROM tp_codes");
		await post(mf, { action: "request", email: "mina@example.test" });
		const guest = await open("guest", "/account?sent=1");
		const sent = [];
		// Over the internet the answer comes later than a second click.
		await guest.route("**/account", async (route, request) => {
			if (request.method() === "POST") {
				sent.push(request.url());
				await guest.waitForTimeout(300);
			}
			await route.continue();
		});
		await guest.getByLabel("Sign-in or invitation code").fill(mf.messages.at(-1).code);
		await guest.getByRole("button", { name: "Continue" }).dblclick({ delay: 50 });
		await guest.waitForURL(origin + "/");
		await guest.getByRole("link", { name: "My posts" }).first().waitFor();
		assert.equal(sent.length, 1);

		// On a phone the button of the dialog can lie where "Delete" was tapped.
		await publish("member", "Twice", 7);
		const phone = await open("member", "/?view=drafts", {
			viewport: { width: 390, height: 844 },
			hasTouch: true,
		});
		const remove = phone.getByRole("button", { name: "Delete Twice 3" });
		const dialog = phone.getByRole("dialog", { name: "Delete this post?" });
		const box = (button) => button.boundingBox();
		await remove.tap();
		const { y } = await box(dialog.getByRole("button", { name: "Delete the post" }));
		await phone.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await phone.evaluate((by) => scrollBy(0, by), (await box(remove)).y - y);
		const place = await box(remove);
		assert.ok(Math.abs(place.y - y) < 2);
		const tap = () => phone.touchscreen.tap(place.x + 18, place.y + 18);
		await Promise.all([tap(), tap()]);
		await dialog.waitFor();
		await phone.waitForTimeout(600);
		await remove.waitFor();
		// Later the same place is a click on that button.
		await tap();
		await remove.waitFor({ state: "detached" });
	},

	async "the bell of a team that was closed in another tab leads to the page about it"() {
		// Closing the team ends every session, so this is the last test.
		const page = await open("admin", paths.feed);
		const answer = await post(
			mf,
			{ action: "close", site: "127.0.0.1" },
			fixture.cookies.admin,
		);
		assert.equal(answer.status, 303);
		await page.getByRole("link", { name: /^Notifications/ }).click();
		await page.getByRole("heading", { name: "This team is closed" }).waitFor();
		assert.equal(await page.locator("dialog[open]").count(), 0);
	},
};

try {
	const only = process.argv[2];
	const failed = [];
	for (const [name, run] of Object.entries(tests)) {
		if (only && !name.includes(only)) continue;
		try {
			await run();
			console.log("ok " + name);
		} catch (error) {
			failed.push(name);
			console.error("not ok " + name, error);
		}
		for (const context of browser.contexts()) await context.close();
	}
	assert.deepEqual(failed, []);
	assert.deepEqual(problems, []);
	console.log("Frame, footer and Starred passed");
} finally {
	await browser.close();
	await Promise.all([mf.dispose(), fixture.gate.dispose()]);
}
