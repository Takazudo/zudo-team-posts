// Browser coverage for views no other suite opens:
// profile, collection, assets and search, plus stars and collection editing,
// on the Studio pals fixture. Asserts DOM, behaviour, focus and computed
// layout; screenshots and visual baselines belong to the visual suite (#65).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const png = new URL(
	"../scripts/studio/zudo-team-posts-slack.png",
	import.meta.url,
).pathname;
try {
	const fixture = await studioPals(mf);
	const helper = await quickSignIn(mf);
	const origin = new URL(await mf.ready).origin;
	const open = async (who) => {
		const context = await browser.newContext({
			reducedMotion: "reduce",
			locale: "en-US",
			viewport: { width: 1280, height: 900 },
		});
		const page = await context.newPage();
		page.setDefaultTimeout(5000);
		await page.goto(helper);
		await page.getByRole("link", { name: people[who].name }).click();
		await page.waitForURL(origin + "/");
		return page;
	};
	const text = (page) => page.locator("main").innerText();
	const focused = (page) =>
		page.evaluate(() => {
			const el = document.activeElement;
			return el?.getAttribute("aria-label") || el?.textContent?.trim() || "";
		});
	const pressUntil = async (page, label, max = 80) => {
		for (let i = 0; i < max; i++) {
			await page.keyboard.press("Tab");
			if ((await focused(page)) === label) return;
		}
		throw Error("Tab never reached " + label);
	};
	// Reader pages submit through the zfb router (fetch + in-place swap, then
	// "zfb:page-load"); the article page posts natively (303, new document).
	const submit = async (page, button) => {
		const loaded = page.waitForEvent("load", { timeout: 10000 });
		loaded.catch(() => {});
		await page.evaluate(() => {
			window.swapped = new Promise((done) =>
				document.addEventListener("zfb:page-load", done, { once: true }),
			);
		});
		await button.click();
		await Promise.race([
			loaded,
			page.evaluate(() => window.swapped).catch(() => loaded),
		]);
	};
	const mina = await open("member");
	const kit = await open("admin");
	const sora = await open("editor");

	// Wide screens: the feed and the search panel grow to 1800px and five cards.
	const columns = (selector) =>
		kit.locator(selector).evaluate((el) => ({
			count: getComputedStyle(el).gridTemplateColumns.split(" ").length,
			width: Math.round(el.getBoundingClientRect().width),
			overflow: document.documentElement.scrollWidth > innerWidth,
		}));
	await kit.getByRole("button", { name: "Cards", exact: true }).click();
	for (const [width, count, wide] of [
		[390, 1],
		[1280, 3],
		[1920, 5],
		[2560, 5, 1800],
		[3440, 5, 1800],
	]) {
		await kit.setViewportSize({ width, height: 900 });
		const feed = await columns(".posts");
		assert.equal(feed.count, count, `feed columns at ${width}`);
		assert.equal(feed.overflow, false, `feed overflow at ${width}`);
		if (wide) assert.equal(feed.width, wide, `feed width at ${width}`);
	}
	await kit.getByRole("textbox", { name: "Search posts" }).fill("a");
	await kit.locator("[data-total]", { hasText: /post/ }).waitFor();
	const hits = await columns(".search-panel .hits");
	assert.deepEqual([hits.count, hits.width], [5, 1800]);
	await kit.setViewportSize({ width: 1280, height: 900 });
	await kit.goto(origin + "/?view=feed");
	await kit.getByRole("button", { name: "Blog", exact: true }).click();

	// Profile: reached from the header by keyboard; en/ja content; own controls.
	await mina.goto(origin + "/?view=feed");
	await pressUntil(mina, "My profile");
	await mina.keyboard.press("Enter");
	await mina.waitForURL(new RegExp(`view=profile&id=${fixture.ids.member}`));
	// The client router can update the URL before it swaps the page body.
	await mina.locator("main h1", { hasText: people.member.name }).waitFor();
	assert.equal(await mina.locator("h1").innerText(), people.member.name);
	let profile = await text(mina);
	assert.match(profile, /Member · 1 post\b/);
	assert.match(profile, /海と川を刷り分ける/);
	assert.doesNotMatch(profile, /Weekly print queue|Paper samples/);
	assert.match(profile, /Print shop/);
	assert.ok(
		await mina.getByRole("button", { name: "Make private" }).isVisible(),
	);
	assert.ok(await mina.getByRole("link", { name: "Edit profile" }).isVisible());

	// Create a private collection with the keyboard: empty collection state.
	const details = mina.locator("main .collection-heading details");
	await details.locator("summary").focus();
	await mina.keyboard.press("Enter");
	assert.equal(await details.getAttribute("open"), "");
	await details.getByLabel("Collection name").fill("夜の校正 proofs");
	await details.getByLabel("Visibility").selectOption("private");
	await details.getByLabel("Collection name").press("Enter");
	await mina.waitForURL(/view=collection&id=/);
	await mina.locator("main h1", { hasText: "夜の校正 proofs" }).waitFor();
	const privateId = new URL(mina.url()).searchParams.get("id");
	assert.equal(
		await mina.locator("main h1").first().innerText(),
		"夜の校正 proofs",
	);
	assert.match(await text(mina), /No posts yet\./);
	assert.ok(
		await mina.getByRole("button", { name: "Share with team" }).isVisible(),
	);

	// Teammate preview hides the private collection and the owner controls.
	await mina.goto(`${origin}/?view=profile&id=${fixture.ids.member}`);
	assert.match(await text(mina), /夜の校正 proofs/);
	await mina.getByRole("link", { name: "View as teammate" }).click();
	await mina.waitForURL(/as=team/);
	// Client-side navigation swaps the document after the URL changes.
	await mina.getByRole("link", { name: "Exit preview" }).waitFor();
	profile = await text(mina);
	assert.doesNotMatch(profile, /夜の校正 proofs/);
	assert.match(profile, /Print shop/);
	assert.equal(
		await mina.getByRole("button", { name: "Make private" }).count(),
		0,
	);

	// Another member sees only shared collections, with no owner controls.
	await kit.goto(`${origin}/?view=profile&id=${fixture.ids.member}`);
	profile = await text(kit);
	assert.match(profile, /Print shop/);
	assert.doesNotMatch(profile, /夜の校正 proofs/);
	assert.equal(
		await kit
			.getByRole("button", { name: /Make private|Share with team/ })
			.count(),
		0,
	);
	assert.equal(
		await kit.getByRole("link", { name: "View as teammate" }).count(),
		0,
	);
	// Denied: a private collection, a revoked member and an unknown id all get
	// the same not-found page inside the reader shell (#74).
	const notFound = [];
	for (const path of [
		`/?view=collection&id=${privateId}`,
		`/?view=profile&id=${fixture.ids.revoked}`,
		"/?view=profile&id=nobody",
	]) {
		assert.equal((await kit.goto(origin + path))?.status(), 404, path);
		await kit.getByRole("heading", { name: "Not available" }).waitFor();
		assert.ok(await kit.getByRole("banner").getByRole("link", { name: "My profile" }).isVisible());
		const body = await text(kit);
		assert.doesNotMatch(body, /夜の校正|Ren Ito/, path);
		notFound.push(await kit.locator("main section.empty-list").innerText());
	}
	assert.equal(new Set(notFound).size, 1);
	await kit
		.locator("main section.empty-list")
		.getByRole("link", { name: "Team feed" })
		.click();
	await kit.waitForURL(/view=feed/);
	const status = async (page, path) =>
		(await page.request.get(origin + path, { maxRedirects: 0 })).status();
	// The shared collection lists its bookmarked Japanese article for a teammate.
	await kit.goto(`${origin}/?view=collection&id=${fixture.collection}`);
	assert.equal(await kit.locator("main h1").first().innerText(), "Print shop");
	assert.match(await text(kit), /海と川を刷り分ける/);
	assert.equal(
		await kit.getByRole("button", { name: "Make private" }).count(),
		0,
	);

	// Visibility toggle by pointer: the private collection becomes visible to Kit.
	await mina.goto(`${origin}/?view=collection&id=${privateId}`);
	await mina.getByRole("button", { name: "Share with team" }).click();
	await mina.getByRole("button", { name: "Make private" }).waitFor();
	assert.equal(await status(kit, `/?view=collection&id=${privateId}`), 200);

	// Bookmarks: save from the feed's bookmark link, then remove.
	await mina.goto(origin + "/?view=feed");
	await mina
		.getByRole("link", {
			name: "Save to collection · A fold through the harbour",
		})
		.click();
	await mina.waitForURL(/save=1#save/);
	const save = mina.locator("details:has(#save)");
	assert.equal(await save.getAttribute("open"), "");
	await submit(
		mina,
		mina.getByRole("button", { name: "Save to 夜の校正 proofs" }),
	);
	// The message has the focus and is not hidden under the header.
	const told = async (message) => {
		// Browsers go to the fragment of an address with their first frame.
		await mina.waitForFunction(
			() => document.activeElement?.id === "reader:saved",
		);
		assert.equal(await mina.locator(":focus").innerText(), message);
	};
	await told("Saved to “夜の校正 proofs”.");
	const clear = () =>
		mina.evaluate(
			() =>
				document.querySelector("#save").getBoundingClientRect().top >=
				document.querySelector("header").getBoundingClientRect().bottom,
		);
	assert.ok(await clear());
	assert.equal(
		await mina.getByRole("button", { name: "Save to 夜の校正 proofs" }).count(),
		0,
	);
	await mina.goto(`${origin}/?view=collection&id=${privateId}`);
	assert.match(await text(mina), /A fold through the harbour/);
	await mina.goto(`${origin}/?view=post&id=${fixture.posts.harbour}&save=1`);
	await submit(
		mina,
		mina
			.locator("details:has(#save) form", { hasText: "夜の校正 proofs" })
			.getByRole("button", { name: "Remove" }),
	);
	await told("Removed from “夜の校正 proofs”.");
	await mina.goto(`${origin}/?view=collection&id=${privateId}`);
	assert.match(await text(mina), /No posts yet\./);

	// A collection made inside a post holds it, and the post stays open.
	await mina.setViewportSize({ width: 390, height: 800 });
	await mina.goto(`${origin}/?view=post&id=${fixture.posts.harbour}&save=1`);
	const inside = mina.locator("details:has(#save) details");
	await inside.locator("summary").click();
	await inside.getByLabel("Collection name").fill("Reading for the train");
	await submit(mina, inside.getByRole("button", { name: "Create" }));
	await told("Saved to “Reading for the train”.");
	assert.ok(await clear());
	await mina
		.getByRole("heading", { level: 1, name: "A fold through the harbour" })
		.waitFor();
	await mina.setViewportSize({ width: 1280, height: 900 });

	// The menu follows from one collection to the next without a full load.
	const marked = mina.locator('.rail a[aria-current="page"]');
	await mina.goto(origin + "/?view=feed");
	await mina.evaluate(() => {
		window.kept = true;
	});
	for (const name of ["Reading for the train", "夜の校正 proofs"]) {
		await mina.locator(".rail").getByRole("link", { name }).click();
		await mina.getByRole("heading", { level: 1, name }).waitFor();
		assert.match(await marked.innerText(), new RegExp("^" + name));
		assert.equal(await marked.count(), 1);
	}
	assert.equal(await mina.evaluate(() => window.kept), true);

	// Rename with the keyboard. Typing replaces the old name, also while the page is busy and
	// its timers come late, and the button has the focus again.
	const tool = (name) => mina.getByRole("button", { name, exact: true });
	await mina.evaluate(() => {
		const later = window.setTimeout;
		window.setTimeout = (run, ms, ...rest) => later(run, ms || 100, ...rest);
	});
	await tool("Rename").focus();
	await mina.keyboard.press("Enter");
	const naming = mina.getByRole("dialog", { name: "Rename this collection" });
	await naming.waitFor();
	await mina.keyboard.type("Night");
	await mina.waitForTimeout(150);
	await mina.keyboard.type(" proofs");
	assert.equal(
		await naming.getByLabel("Collection name").inputValue(),
		"Night proofs",
	);
	await mina.keyboard.press("Enter");
	await mina.getByRole("heading", { level: 1, name: "Night proofs" }).waitFor();
	assert.match(await marked.innerText(), /^Night proofs/);
	assert.match(await mina.title(), /^Night proofs/);
	assert.equal(await mina.locator(":focus").innerText(), "Rename");

	// Deleting asks first, and leads to the other collections.
	await tool("Delete").click();
	const doomed = mina.getByRole("dialog", { name: "Delete this collection?" });
	await doomed.waitFor();
	assert.equal(await mina.locator(":focus").innerText(), "Keep collection");
	await mina.keyboard.press("Enter");
	await doomed.waitFor({ state: "hidden" });
	await tool("Delete").click();
	await submit(mina, tool("Delete collection"));
	await mina.getByRole("heading", { level: 1, name: people.member.name }).waitFor();
	profile = await text(mina);
	assert.doesNotMatch(profile, /Night proofs/);
	assert.match(profile, /Reading for the train/);

	// A topic is named above its posts, and one click leads back to all of them.
	await mina.goto(origin + "/?view=feed");
	await mina
		.locator("main .posts")
		.getByRole("link", { name: "Design", exact: true })
		.click();
	await mina
		.getByRole("heading", { level: 1, name: "Topic “Design”" })
		.waitFor();
	assert.doesNotMatch(await text(mina), /海と川を刷り分ける/);
	await mina.getByRole("link", { name: "Clear topic" }).click();
	await mina.getByRole("heading", { name: "Team feed" }).waitFor();
	assert.match(await text(mina), /海と川を刷り分ける/);

	// Validation error: an over-long collection name, which the field itself stops.
	await mina.goto(`${origin}/?view=profile&id=${fixture.ids.member}`);
	await mina.locator("main .collection-heading summary").click();
	const typed = mina
		.locator("main .collection-heading")
		.getByLabel("Collection name");
	await typed.fill("x".repeat(81));
	assert.equal(await typed.inputValue(), "x".repeat(80));
	await typed.evaluate((field) => {
		field.value = "x".repeat(81);
	});
	const [refused] = await Promise.all([
		mina.waitForResponse((r) => r.request().method() === "POST"),
		mina
			.locator("main .collection-heading")
			.getByRole("button", { name: "Create" })
			.click(),
	]);
	assert.equal(refused.status(), 400);
	await mina
		.getByText("Enter a collection name (80 characters maximum)")
		.waitFor();
	// The typed name is still there to be shortened.
	const again = mina.locator("main").getByLabel("Collection name");
	assert.equal(await again.inputValue(), "x".repeat(81));
	await again.fill("Shorter");
	// The button keeps its colors under the pointer.
	const create = mina.locator("main").getByRole("button", { name: "Create" });
	const paint = (button) =>
		button.evaluate((node) => {
			const { color, backgroundColor } = getComputedStyle(node);
			return [color, backgroundColor];
		});
	await mina.locator("header .new-post").hover();
	const filled = await paint(mina.locator("header .new-post"));
	await create.hover();
	assert.deepEqual(await paint(create), filled);
	await submit(
		mina,
		mina.locator("main").getByRole("button", { name: "Create" }),
	);
	await mina.getByRole("heading", { level: 1, name: "Shorter" }).waitFor();

	// Denied: bookmarking into someone else's collection.
	const foreign = await kit.request.post(`${origin}/?view=feed`, {
		headers: { origin },
		form: {
			action: "save",
			id: fixture.posts.harbour,
			collection: fixture.collection,
		},
		maxRedirects: 0,
	});
	assert.equal(foreign.status(), 404);

	// Stars: Sora starts with none; star by keyboard, list, unstar by pointer.
	await sora.goto(origin + "/?view=starred");
	assert.match(await text(sora), /No starred posts yet/);
	await sora.goto(origin + "/?view=feed");
	const starButton = sora
		.locator("article", { hasText: "海と川を刷り分ける" })
		.locator("button.reaction");
	assert.equal(await starButton.getAttribute("aria-pressed"), "false");
	const before = Number(
		(await starButton.getAttribute("aria-label")).split(" · ")[1],
	);
	// Without a connection the page stays, and the next press counts.
	await sora.context().setOffline(true);
	await starButton.click();
	await sora.waitForFunction(() => document.activeElement.validationMessage);
	assert.equal(await starButton.getAttribute("aria-pressed"), "false");
	await sora.context().setOffline(false);
	await starButton.focus();
	await sora.keyboard.press("Space");
	await sora
		.locator("article", { hasText: "海と川を刷り分ける" })
		.locator('button.reaction[aria-pressed="true"]')
		.waitFor();
	assert.equal(
		await sora
			.locator("article", { hasText: "海と川を刷り分ける" })
			.locator("button.reaction")
			.getAttribute("aria-label"),
		`Unstar · ${before + 1}`,
	);
	await sora.getByRole("link", { name: "Starred" }).first().click();
	await sora.waitForURL(/view=starred/);
	await sora
		.locator("main article", { hasText: "海と川を刷り分ける" })
		.waitFor();
	await sora
		.locator("article", { hasText: "海と川を刷り分ける" })
		.locator("button.reaction")
		.click();
	await sora.getByRole("heading", { name: /^Starred\s+0$/ }).waitFor();
	await sora.reload();
	await sora.locator("main").getByText("No starred posts yet").waitFor();
	assert.match(sora.url(), /view=starred/);
	// Denied: starring an unpublished draft.
	const draftStar = await sora.request.post(`${origin}/?view=feed`, {
		headers: { origin },
		form: { action: "star", id: fixture.posts.samples },
		maxRedirects: 0,
	});
	assert.equal(draftStar.status(), 404);

	// Assets: Kit's image is referenced, so it cannot be deleted.
	await kit.goto(origin + "/?view=assets");
	assert.equal(
		await kit.locator("main h1").first().innerText(),
		"Images and AI companions",
	);
	// One post uses it across three versions: counted once (#75).
	const used = kit.locator("main article", { hasText: "Harbour proof" });
	assert.equal(await used.count(), 1);
	assert.match(
		await used.innerText(),
		/^Harbour proof\s+Maps · Used in 2 posts\n/,
	);
	assert.equal(await kit.getByText("No images yet.").count(), 0);
	assert.equal(await used.getByRole("button", { name: "Delete" }).count(), 0);
	// Native validation keeps an unlabeled upload on the page.
	const uploader = kit.locator("main form[data-upload]").first();
	// The enhanced form accepts JPEG/WebP and says so.
	assert.match(
		await uploader.locator("output").innerText(),
		/PNG, JPEG or WebP/,
	);
	assert.equal(
		await uploader.getByLabel("Choose image").getAttribute("accept"),
		"image/png,image/jpeg,image/webp",
	);
	await uploader.getByLabel("Choose image").setInputFiles(png);
	await uploader.getByRole("button", { name: "Upload image" }).click();
	assert.equal(
		await uploader
			.getByLabel("Image label")
			.evaluate((el) => el.matches(":invalid")),
		true,
	);
	assert.match(kit.url(), /view=assets$/);
	// Upload, see it unreferenced, delete it.
	await uploader.getByLabel("Image label").fill("港の校正 second");
	await uploader.getByLabel("Folder").fill("proofs");
	await uploader.getByRole("button", { name: "Upload image" }).click();
	const fresh = kit.locator("main article", { hasText: "港の校正 second" });
	await fresh.waitFor();
	assert.match(await fresh.innerText(), /港の校正 second\s+proofs · Not used/);
	assert.match(
		await fresh.locator("code").innerText(),
		/^!\[港の校正 second\]\(asset:[\w-]+\)$/,
	);
	await fresh.locator("img").evaluate((img) => img.decode());
	await fresh.getByRole("button", { name: "Delete" }).click();
	await fresh.getByRole("button", { name: "Deleted" }).waitFor();
	await kit.reload();
	assert.equal(await fresh.count(), 0);
	// Error: a file that is not really a JPEG fails local conversion, in place.
	const bad = kit.locator("main form[data-upload]").first();
	await bad.getByLabel("Image label").fill("not a jpeg");
	await bad.getByLabel("Choose image").setInputFiles({
		name: "fake.jpg",
		mimeType: "image/jpeg",
		buffer: Buffer.from("not a jpeg"),
	});
	await bad.getByRole("button", { name: "Upload image" }).click();
	await bad
		.locator("output", { hasText: "This image cannot be read" })
		.waitFor();
	assert.match(kit.url(), /view=assets$/);
	assert.equal(
		await bad.getByRole("button", { name: "Upload image" }).isEnabled(),
		true,
	);
	// Error: a PNG with a wrong checksum reaches the server and is refused.
	const damaged = readFileSync(png);
	damaged[damaged.length - 20] ^= 1;
	await bad.getByLabel("Image label").fill("not an image");
	await bad.getByLabel("Choose image").setInputFiles({
		name: "damaged.png",
		mimeType: "image/png",
		buffer: damaged,
	});
	const [rejected] = await Promise.all([
		kit.waitForResponse((r) => r.request().method() === "POST"),
		bad.getByRole("button", { name: "Upload image" }).click(),
	]);
	assert.equal(rejected.status(), 400);
	await kit
		.getByRole("heading", { name: "Could not complete the request" })
		.waitFor();

	// Companions: Mina's agent Pico gets an image, then loses it.
	await mina.goto(origin + "/?view=assets");
	const pico = mina.locator("main article", { hasText: "Pico" });
	assert.equal(
		await pico.getByRole("button", { name: "Remove image" }).count(),
		0,
	);
	await pico.getByLabel("Choose image").setInputFiles(png);
	await submit(mina, pico.getByRole("button", { name: "Set image" }));
	await submit(
		mina,
		mina
			.locator("main article", { hasText: "Pico" })
			.getByRole("button", { name: "Remove image" }),
	);
	await pico
		.getByRole("button", { name: "Remove image" })
		.waitFor({ state: "detached" });
	// Empty: Sora has no images and no companions.
	await sora.goto(origin + "/?view=assets");
	assert.equal(await sora.locator("main article").count(), 0);
	await sora
		.locator(".empty-list", { hasText: "No images yet." })
		.waitFor();
	await sora
		.locator(".empty-list", { hasText: "No AI companions yet." })
		.waitFor();

	// Search: Japanese, agent name, empty result, drafts hidden, long query refused.
	await sora.goto(origin + "/?view=search");
	assert.equal(
		await sora.locator("main h1").first().innerText(),
		"Search posts",
	);
	const box = sora.getByRole("searchbox", { name: "Search posts" });
	await box.focus();
	await sora.keyboard.type("刷り");
	await sora.keyboard.press("Enter");
	await sora.waitForURL(/view=feed&q=/);
	await sora
		.locator("main article", { hasText: "海と川を刷り分ける" })
		.waitFor();
	const results = await text(sora);
	assert.match(results, /海と川を刷り分ける/);
	assert.doesNotMatch(results, /A fold through the harbour|Weekly print queue/);
	const field = sora.getByRole("textbox", { name: "Search posts" });
	assert.equal(await field.inputValue(), "刷り");
	const query = async (q) => {
		const res = await sora.goto(
			`${origin}/?view=feed&q=${encodeURIComponent(q)}`,
		);
		return {
			status: res?.status(),
			body: await sora.locator("body").innerText(),
		};
	};
	assert.match((await query("Pico")).body, /Weekly print queue/);
	assert.match((await query("no such words here")).body, /No posts found\./);
	assert.match((await query("Paper samples")).body, /No posts found\./);
	assert.match((await query("Old ferry")).body, /No posts found\./);
	const long = await query("x".repeat(201));
	assert.equal(long.status, 400);
	assert.match(long.body, /Shorten the search to 200 characters/);
	// Header search by keyboard from any view.
	await sora.goto(origin + "/?view=starred");
	await field.fill("harbour");
	await field.press("Enter");
	await sora.waitForURL(/q=harbour/);
	await sora
		.locator("main article", { hasText: "A fold through the harbour" })
		.waitFor();

	// Layout: narrow screens swap the header search field for an icon that opens the panel.
	const layout = async (width) => {
		await sora.setViewportSize({ width, height: 800 });
		await sora.goto(origin + "/?view=feed");
		return sora.evaluate(() => ({
			field: getComputedStyle(document.querySelector("header form")).display,
			link: getComputedStyle(document.querySelector("header .mobile-search"))
				.display,
		}));
	};
	const wide = await layout(1280);
	const narrow = await layout(390);
	assert.notEqual(wide.field, "none");
	assert.equal(wide.link, "none");
	assert.equal(narrow.field, "none");
	assert.notEqual(narrow.link, "none");
	await sora.getByRole("link", { name: "Search posts" }).click();
	await sora
		.getByRole("region", { name: "Search results" })
		.getByText("Type to search")
		.waitFor();

	// Signed-out visitors are sent to sign-in and come back afterwards.
	const guest = await browser.newContext();
	const anon = await guest.newPage();
	for (const view of [
		"search",
		"assets",
		`profile&id=${fixture.ids.member}`,
		`collection&id=${fixture.collection}`,
	]) {
		await anon.goto(`${origin}/?view=${view}`);
		const back = new URL(anon.url());
		assert.equal(back.pathname, "/account", view);
		assert.equal(back.searchParams.get("back"), `/?view=${view}`);
		assert.match(await anon.locator("body").innerText(), /Sign in/);
		assert.doesNotMatch(
			await anon.locator("body").innerText(),
			/Mina Sato|Print shop|AI companions|Search posts/,
			view,
		);
	}
	// A second tab may still have a rail from before the team changed the setting.
	await mina.goto(origin + "/?view=feed");
	await kit.goto(origin + "/?view=team");
	const toggle = kit.getByRole("switch", { name: "Show AI names and icons" });
	await toggle.click();
	await kit.getByRole("switch", { checked: false }).waitFor();
	await mina.getByRole("link", { name: "Images", exact: true }).click();
	await mina.getByRole("heading", { level: 1, name: "Images", exact: true }).waitFor();
	assert.doesNotMatch(await mina.content(), /Pico|#companions|AI companions/);
	const { agentArticles } = await import("../packages/zudo-team-posts/dist/server.js");
	const app = agentArticles(await mf.getBindings(), async () => ({
		member: fixture.ids.member,
		client: agentClients[0].id,
		scopes: agentClients[0].scopes,
		expiresAt: Date.now() + 60000,
	}));
	await app.save({ title: "Anonymous note", body: "印刷" }, {
		expected: 0, publish: true, key: crypto.randomUUID(),
	});
	for (const [page, path] of [[mina, "/?view=feed"], [anon, "/public"]]) {
		await page.goto(origin + path);
		assert.doesNotMatch(await page.content(), /Pico|#companions|AI companions/);
		const credits = page.locator(".credit", { hasText: "AI via Mina Sato" });
		assert.equal(await credits.count(), 2);
		assert.equal(await credits.locator(".faces > *").count(), 2);
		await page.goto(origin + path + (page === mina ? "&" : "?") + "q=Pico");
		assert.doesNotMatch(await text(page), /Weekly print queue/);
	}
	await toggle.click();
	await kit.getByRole("switch", { checked: true }).waitFor();
	await mina.goto(origin + "/?view=feed");
	await mina.getByRole("link", { name: "Pico AI via Mina Sato" }).first().waitFor();
	assert.equal(await mina.locator(".credit", { hasText: "AI via Mina Sato" }).locator(".faces > *").count(), 4);
	console.log(
		"Profile, collection, assets, search, stars and bookmark views passed",
	);
} finally {
	await browser.close();
	mf.quickSignIn?.close();
	await mf.dispose();
}
