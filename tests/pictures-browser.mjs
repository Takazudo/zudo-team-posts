// Pictures in the editor, on the Assets page and for companions: which files
// are taken, what is sent to the server and what the member is told. And
// pictures on pages that are read again: what is loaded, and what is not shown.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import {
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { worker } from "../scripts/local.mjs";
import {
	agentClients,
	people,
	studioPals,
} from "../scripts/fixtures/studio-pals.mjs";
import { quickSignIn } from "../scripts/fixtures/quick-signin.mjs";
import {
	encoded,
	macColors,
	palette,
	png,
	rotated,
	watchUploads,
} from "./pictures.mjs";

const mf = await worker(false, undefined, agentClients);
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const errors = [];
// What the page opened last has sent.
let files = [];
const mebibytes = 1024 * 1024;
const small = readFileSync("scripts/studio/zudo-team-posts-slack.png");
const mime = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
const as = (name, buffer, mimeType = mime[name.split(".").at(-1)]) => ({
	name,
	mimeType,
	buffer,
});
try {
	const { cookies } = await studioPals(mf);
	const helper = await quickSignIn(mf);
	const origin = new URL(await mf.ready).origin;
	async function open(who, path, options = {}) {
		const context = await browser.newContext({
			reducedMotion: "reduce",
			viewport: { width: 1440, height: 900 },
			...options,
		});
		files = await watchUploads(context);
		const page = await context.newPage();
		page.setDefaultTimeout(15000);
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(helper);
		await page.getByRole("link", { name: people[who].name }).click();
		await page.waitForURL(origin + "/");
		await page.goto(origin + path);
		return page;
	}
	const maker = await browser.newPage();
	const photo = await encoded(maker, {
		width: 2400,
		height: 1800,
		type: "image/jpeg",
		noise: 28,
	});
	const noisy = { width: 1700, height: 1300, type: "image/webp", noise: 200 };
	const detail = await encoded(maker, noisy);
	const cutout = await encoded(maker, { ...noisy, clear: 0.01 });
	const jpeg = await encoded(maker, {
		width: 300,
		height: 200,
		type: "image/jpeg",
	});
	const clear = await encoded(maker, {
		width: 300,
		height: 200,
		type: "image/webp",
		clear: 0.5,
	});
	const screenshot = await encoded(maker, {
		width: 2880,
		height: 1800,
		type: "image/png",
	});
	const striped = await encoded(maker, {
		width: 4032,
		height: 3024,
		type: "image/png",
		lines: true,
	});
	const grain = { width: 1400, height: 1000, type: "image/png", noise: 28 };
	const grainy = await encoded(maker, grain);
	const sticker = await encoded(maker, { ...grain, clear: 0.01 });
	await maker.setViewportSize({ width: 1400, height: 1000 });
	await maker.setContent(
		`<p style="font: 16px/1.4 sans-serif">${"The quick brown fox jumps over the lazy dog. ".repeat(200)}</p>`,
	);
	const words = await maker.screenshot();
	assert.ok(words.length > 100_000);
	await maker.close();

	// The editor.
	const page = await open("member", "/?view=write");
	await page.waitForSelector(".cm-content");
	const body = page.locator("#mount .cm-content");
	const uploads = [];
	page.on("request", (request) => {
		if (request.url().includes("action=upload")) uploads.push(request);
	});
	const source = (on = page) =>
		on
			.locator("#mount .cm-line")
			.evaluateAll((lines) => lines.map((line) => line.textContent));
	const notice = (expected) =>
		page.waitForFunction(
			(value) => document.getElementById("notice").textContent === value,
			expected,
		);
	/** The uploaded file and the stored picture as the preview shows it. */
	async function stored(label, run) {
		const before = uploads.length;
		await run();
		const image = page.getByRole("img", { name: label, exact: true });
		await image.waitFor();
		assert.equal(uploads.length, before + 1, label);
		const sent = files.at(-1);
		const { same, ...shown } = await image.evaluate(
			async (img, data) => {
				await img.decode();
				const canvas = document.createElement("canvas");
				const { naturalWidth: width, naturalHeight: height } = img;
				canvas.width = width;
				canvas.height = height;
				const context = canvas.getContext("2d", { willReadFrequently: true });
				const drawn = (image) => {
					context.clearRect(0, 0, width, height);
					context.drawImage(image, 0, 0);
					return context.getImageData(0, 0, width, height).data;
				};
				const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
				const was = drawn(await createImageBitmap(new Blob([bytes]))),
					is = drawn(img);
				const at = (x, y) =>
					Array.from(context.getImageData(width * x, height * y, 1, 1).data);
				const reds = is.filter((_, i) => i % 4 === 0).sort();
				return {
					width,
					height,
					contrast: reds.at(-1) - reds[0],
					same: is.every((value, i) => value === was[i]),
					left: at(0.1, 0.5),
					right: at(0.9, 0.5),
					top: at(0.5, 0.1),
					bottom: at(0.5, 0.9),
				};
			},
			sent.data,
		);
		// The server leaves the pixels alone, and a JPEG brings its small copy.
		assert.ok(same, label);
		assert.equal(!!sent.small, sent.type === "image/jpeg", label);
		if (sent.small) {
			const { width, height } = sent.small;
			assert.equal(Math.max(width, height), 192, label);
			const shape = shown.width / shown.height;
			assert.ok(Math.abs(width / height / shape - 1) < 0.01, label);
		}
		return { sent, ...shown };
	}
	const pick = async (file) => {
		await page.click("#assets");
		await page.getByLabel("Upload image").setInputFiles(file);
	};
	const transfer = (list, on = page) =>
		on.evaluateHandle(
			(list) => {
				const value = new DataTransfer();
				for (const { name, mimeType, data } of list) {
					const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
					value.items.add(new File([bytes], name, { type: mimeType }));
				}
				return value;
			},
			list.map(({ name, mimeType, buffer }) => ({
				name,
				mimeType,
				data: buffer.toString("base64"),
			})),
		);
	const paste = async (file, on = page) => {
		const data = await transfer([file].flat(), on);
		await on.locator("#mount .cm-content").evaluate(
			(node, clipboardData) =>
				node.dispatchEvent(
					new ClipboardEvent("paste", {
						clipboardData,
						bubbles: true,
						cancelable: true,
					}),
				),
			data,
		);
	};
	const red = ([r, , b]) => r > 150 && b < 100;
	const blue = ([r, , b]) => b > 150 && r < 100;

	await page.fill("#title", "Pictures");
	await body.click();
	await page.keyboard.insertText("First line\nSecond line\nThird line");

	await page.click("#assets");
	assert.equal(
		await page.getByLabel("Upload image").getAttribute("accept"),
		"image/png,image/jpeg,image/webp",
	);
	await page
		.getByText(
			"PNG, JPEG or WebP up to 30 MiB. Large images are shrunk automatically.",
		)
		.waitFor();
	await page.keyboard.press("Escape");

	// A small PNG is sent byte for byte, with nothing to report.
	const plain = await stored("small.png", () => pick(as("small.png", small)));
	assert.ok(plain.sent.bytes.equals(small));
	assert.deepEqual([plain.width, plain.height], [1024, 1024]);
	await notice("");

	// JPEG and WebP through the dialog keep their size, name and transparency.
	const dialogJpeg = await stored("harbour.jpg", () =>
		pick(as("harbour.jpg", jpeg)),
	);
	assert.equal(dialogJpeg.sent.name, "harbour.jpg");
	assert.equal(dialogJpeg.sent.type, "image/jpeg");
	assert.deepEqual([dialogJpeg.width, dialogJpeg.height], [300, 200]);
	assert.ok(red(dialogJpeg.left) && blue(dialogJpeg.right));
	await notice("");
	const dialogWebp = await stored("clear.webp", () =>
		pick(as("clear.webp", clear)),
	);
	assert.equal(dialogWebp.sent.type, "image/png");
	assert.deepEqual([dialogWebp.width, dialogWebp.height], [300, 200]);
	assert.ok(red(dialogWebp.left));
	assert.equal(dialogWebp.right[3], 0);

	// A file name keeps joined emoji and leaves out what turns the text around.
	const named = await stored("👨\u200d👩.jpg", () =>
		pick(as("👨\u200d👩\u202e.jpg", jpeg)),
	);
	assert.equal(named.width, 300);

	// The server stores values without their profile, so these become the usual ones.
	const button = await stored("mac.png", () =>
		pick(as("mac.png", png({ extra: [macColors], pixel: () => [50, 120, 247, 255] }))),
	);
	for (const [i, value] of [0, 122, 255].entries())
		assert.ok(Math.abs(button.left[i] - value) < 3, String(button.left));

	// PNGs the server refuses are converted: here one with a palette.
	const indexed = await stored("palette.png", () =>
		pick(as("palette.png", png({ color: 3, extra: [palette] }))),
	);
	assert.deepEqual([indexed.width, indexed.height], [40, 30]);

	// The camera's rotation is applied: left becomes top.
	const turned = await stored("turned.jpg", () =>
		pick(as("turned.jpg", rotated(jpeg))),
	);
	assert.deepEqual([turned.width, turned.height], [200, 300]);
	assert.ok(red(turned.top) && blue(turned.bottom));

	// Paste replaces the selection, and typing during the upload keeps the place.
	await body.click();
	await page.keyboard.press("ControlOrMeta+Home");
	await page.keyboard.press("End");
	const release = Promise.withResolvers();
	await page.route(
		"**/?view=write&action=upload**",
		async (route) => {
			await release.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	const pasted = await stored("pasted.webp", async () => {
		await paste(as("pasted.webp", clear));
		await notice("Uploading…");
		await page.keyboard.press("ControlOrMeta+Home");
		await page.keyboard.insertText("Intro. ");
		release.resolve();
	});
	assert.equal(pasted.sent.name, "pasted.webp");
	const lines = await source();
	assert.equal(lines[0], "Intro. First line");
	assert.match(lines[1], /^!\[pasted\.webp\]\(asset:/);

	// The operating system's clipboard.
	await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
		origin,
	});
	const copy = (data, words = {}) =>
		page.evaluate(
			async ([data, words]) => {
				const blob = await (await new Response(
					Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
					{ headers: { "Content-Type": "image/png" } },
				)).blob();
				await navigator.clipboard.write([
					new ClipboardItem({ "image/png": blob, ...words }),
				]);
			},
			[data.toString("base64"), words],
		);
	await body.press("ControlOrMeta+End");
	await copy(png());
	const clipboard = await stored("image.png", () =>
		page.keyboard.press("ControlOrMeta+v"),
	);
	assert.deepEqual([clipboard.width, clipboard.height], [40, 30]);
	// Safari adds the address of a picture that was copied from a page.
	const address = "https://example.test/a.png";
	await copy(png(), { "text/html": `<img src="${address}">`, "text/plain": address });
	await page.keyboard.press("ControlOrMeta+v");
	await page.getByRole("img", { name: "image.png", exact: true }).nth(1).waitFor();
	// Cells from a spreadsheet bring a picture of themselves.
	const arrived = uploads.length;
	await copy(png(), {
		"text/html": "<table><tr><td>Paper</td><td>12</td></tr></table>",
		"text/plain": "Paper\t12",
	});
	await page.keyboard.press("ControlOrMeta+v");
	assert.equal((await source()).at(-1), "Paper\t12");
	assert.equal(uploads.length, arrived);

	// A drop lands where the pointer is, not at the caret, and is shrunk.
	const target = page.locator("#mount .cm-line", { hasText: "Second line" });
	await target.scrollIntoViewIfNeeded();
	const box = await target.boundingBox();
	const dropped = await stored("photo.jpg", async () => {
		await target.dispatchEvent("drop", {
			dataTransfer: await transfer([as("photo.jpg", photo)]),
			clientX: box.x + box.width - 5,
			clientY: box.y + box.height / 2,
		});
		await notice("Image resized to 1632 × 1224.");
	});
	assert.deepEqual([dropped.width, dropped.height], [1632, 1224]);
	assert.ok(red(dropped.left) && blue(dropped.right));
	assert.equal(dropped.sent.type, "image/jpeg");
	const after = await source();
	assert.match(
		after[after.indexOf("Second line") + 1],
		/^!\[photo\.jpg\]\(asset:/,
	);

	// Beside the text, where the browser would open the file, it lands at the caret.
	// What is selected stays.
	await page.locator("#mount .cm-line", { hasText: "Third line" }).click();
	await page.keyboard.press("Home");
	await page.keyboard.press("Shift+End");
	const file = await transfer([as("beside.png", png())]);
	const opens = (type, place) =>
		page.locator(place).evaluate(
			(node, [type, dataTransfer]) =>
				node.dispatchEvent(
					new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }),
				),
			[type, file],
		);
	assert.equal(await opens("dragover", "#title"), false);
	await stored("beside.png", async () =>
		assert.equal(await opens("drop", "#paper"), false),
	);
	const beside = await source();
	assert.match(
		beside[beside.indexOf("Third line") + 1],
		/^!\[beside\.png\]\(asset:/,
	);
	// Nothing lands in a text that something else covers.
	const known = uploads.length;
	await page.click("#notificationsBell");
	await page.locator("dialog[open]").waitFor();
	assert.equal(await opens("drop", "dialog[open]"), false);
	await page.keyboard.press("Escape");
	await page.locator("header input[name=q]").fill("Third");
	await page.locator("[inert] #paper").waitFor({ state: "attached" });
	assert.equal(await opens("drop", "#paper"), false);
	await page.keyboard.press("Escape");
	await page.locator("[inert] #paper").waitFor({ state: "detached" });
	// A picture of the preview that is let go there again is no new one.
	await file.evaluate((data) => data.setData("text/html", "<img>"));
	assert.equal(await opens("drop", "#paper"), false);
	assert.equal(uploads.length, known);

	// A large PNG, and a picture that is still over 5 MiB at two megapixels.
	const wide = await stored("screen.png", async () => {
		await pick(as("screen.png", screenshot));
		await notice("Image resized to 1788 × 1118.");
	});
	assert.deepEqual([wide.width, wide.height], [1788, 1118]);
	// Fine lines become an even gray, because no pixel of a much larger picture is skipped.
	const lined = await stored("lines.png", () => pick(as("lines.png", striped)));
	assert.deepEqual([lined.width, lined.height], [1632, 1224]);
	assert.ok(lined.contrast < 50, "Contrast " + lined.contrast);
	const detailed = await stored("cutout.webp", () =>
		pick(as("cutout.webp", cutout)),
	);
	assert.equal(detailed.sent.type, "image/png");
	assert.ok(
		detailed.sent.size > 4.2 * 1000 * 1000 &&
			detailed.sent.size <= 5 * mebibytes,
		"PNG of " + detailed.sent.size + " bytes",
	);
	assert.ok(detailed.sent.chunks > 1024, detailed.sent.chunks + " chunks");
	assert.ok(detailed.width < 1617 && detailed.width > 800);
	assert.ok(Math.abs(detailed.width / detailed.height - 17 / 13) < 0.01);
	await notice(
		"Image resized to " + detailed.width + " × " + detailed.height + ".",
	);
	// As a photo it can keep two megapixels.
	const opaque = await stored("detail.webp", () =>
		pick(as("detail.webp", detail)),
	);
	assert.equal(opaque.sent.type, "image/jpeg");
	assert.deepEqual([opaque.width, opaque.height], [1617, 1236]);
	await notice("Image resized to 1617 × 1236.");

	// Of the PNGs the server takes, only a photo is sent as a much smaller JPEG.
	const photographed = await stored("grainy.png", () =>
		pick(as("grainy.png", grainy)),
	);
	assert.equal(photographed.sent.type, "image/jpeg");
	assert.ok(photographed.sent.size < grainy.length / 4);
	assert.deepEqual([photographed.width, photographed.height], [1400, 1000]);
	await notice("");
	for (const [name, bytes] of [
		["sticker.png", sticker],
		["words.png", words],
	]) {
		const { sent } = await stored(name, () => pick(as(name, bytes)));
		assert.ok(sent.bytes.equals(bytes), name);
	}
	// Also a photo, when the browser is short of memory for its canvas.
	await page.evaluate(() => {
		const { toBlob } = HTMLCanvasElement.prototype;
		HTMLCanvasElement.prototype.toBlob = (done) => {
			HTMLCanvasElement.prototype.toBlob = toBlob;
			done(null);
		};
	});
	const whole = await stored("whole.png", () => pick(as("whole.png", grainy)));
	assert.ok(whole.sent.bytes.equals(grainy));
	// Or even to open it.
	await page.evaluate(() => {
		const { createImageBitmap } = window;
		window.createImageBitmap = () => {
			window.createImageBitmap = createImageBitmap;
			return Promise.reject(new DOMException("Too large", "InvalidStateError"));
		};
	});
	const closed = await stored("closed.png", () => pick(as("closed.png", grainy)));
	assert.ok(closed.sent.bytes.equals(grainy));

	// Refusals say what to do, send nothing and leave the text alone.
	const count = uploads.length;
	const text = await source();
	const unsupported = "Use a PNG, JPEG or WebP image.";
	const unreadable = "This image cannot be read. Choose another file.";
	for (const [file, message] of [
		[as("a.gif", Buffer.from("GIF89a"), "image/gif"), unsupported],
		[as("a.svg", Buffer.from("<svg/>"), "image/svg+xml"), unsupported],
		[as("a.heic", Buffer.from("ftypheic"), ""), unsupported],
		[
			as("huge.jpg", Buffer.alloc(30 * mebibytes + 1, 255)),
			"Choose an image up to 30 MiB.",
		],
		[as("fake.jpg", Buffer.from("not a jpeg")), unreadable],
		[as("cut.png", png().subarray(0, 60)), unreadable],
	]) {
		await page.evaluate(() => {
			document.getElementById("notice").textContent = "";
		});
		if (file.buffer.length > mebibytes) await pick(file);
		else await paste(file);
		await notice(message);
	}
	assert.equal(uploads.length, count);
	// Damage only the server notices reads the same.
	const damaged = Buffer.from(png());
	damaged[damaged.length - 20] ^= 1;
	await pick(as("damaged.png", damaged));
	await notice(unreadable);
	assert.equal(uploads.length, count + 1);
	assert.deepEqual(await source(), text);

	// Words and pictures that take turns keep their order.
	const steps = await open("member", "/?view=write");
	const upload = "**/?view=write&action=upload**";
	await steps.fill("#title", "Steps");
	await steps.click("#mount .cm-content");
	for (const word of ["one", "two"]) {
		await steps.keyboard.insertText("Step " + word);
		await paste(as(word + ".png", png()), steps);
		await steps.getByRole("img", { name: word + ".png" }).waitFor();
	}
	await steps.keyboard.insertText("The end");
	assert.deepEqual(
		(await source(steps)).map((line) => line.replace(/\(asset:.+\)/, "")),
		["Step one", "![one.png]", "Step two", "![two.png]", "The end"],
	);

	// Of several files at once, the first picture is taken, and the notice says so.
	const several = [
		as("notes.pdf", Buffer.from("%PDF"), "application/pdf"),
		as("three.png", png()),
		as("four.png", png()),
	];
	await paste(several, steps);
	await steps.getByRole("img", { name: "three.png" }).waitFor();
	await steps
		.locator("#notice", {
			hasText: /^Only the first image was added\. Add the others one by one\.$/,
		})
		.waitFor();
	assert.doesNotMatch((await source(steps)).join("\n"), /four\.png/);

	// A picture that arrives while the title is written leaves the cursor there,
	// and a Save that was asked for meanwhile contains it, with its comment.
	const late = async (files, end = "continue") => {
		const arrives = Promise.withResolvers();
		await steps.route(
			upload,
			async (route) => {
				await arrives.promise;
				await route[end]();
			},
			{ times: 1 },
		);
		await paste(files, steps);
		await steps.locator("#notice", { hasText: "Uploading…" }).waitFor();
		return arrives.resolve;
	};
	const saved = (version) =>
		steps.locator("#messages .toast", { hasText: "Saved as version " + version });
	let arrive = await late([as("late.png", png()), as("five.png", png())]);
	await steps.click("#more");
	await steps.click('#more-menu [data-command="comment"]');
	await steps.fill("#comment-form input", "With its picture");
	await steps.keyboard.press("Enter");
	await steps.click("#title");
	await steps.keyboard.press("End");
	await steps.keyboard.press("ControlOrMeta+s");
	const busy = () => steps.locator("#save").getAttribute("aria-busy");
	assert.equal(await busy(), "true");
	arrive();
	await steps.getByRole("img", { name: "late.png" }).waitFor();
	await steps.keyboard.insertText(" of the day");
	assert.equal(await steps.inputValue("#title"), "Steps of the day");
	await saved(1).filter({ hasText: "Only the first image was added." }).waitFor();
	const versions = (await mf.getD1Database("DB")).prepare(
		"SELECT v.version,v.body,c.name FROM tp_versions v LEFT JOIN tp_checkpoints c ON c.revision=v.seq WHERE v.post=? ORDER BY v.version",
	).bind(new URL(steps.url()).searchParams.get("id"));
	const [version] = (await versions.all()).results;
	assert.match(version.body, /late\.png/);
	assert.equal(version.name, "With its picture");

	// A dialog that was opened meanwhile comes first.
	arrive = await late([as("last.png", png())]);
	await steps.keyboard.press("ControlOrMeta+s");
	await steps.click("#assets");
	await steps.locator("#choices[open]").waitFor();
	arrive();
	await steps.getByRole("img", { name: "last.png" }).first().waitFor();
	await steps.waitForTimeout(500);
	assert.equal(await busy(), "true");
	assert.equal((await versions.all()).results.length, 1);
	assert.ok(
		await steps.evaluate(() => !dispatchEvent(new Event("beforeunload", { cancelable: true }))),
		"leaving asks while a Save waits",
	);
	await steps.keyboard.press("ControlOrMeta+s");
	await steps.keyboard.press("Escape");
	await saved(2).waitFor();
	assert.match((await versions.all()).results[1].body, /last\.png/);

	// Without its picture, nothing is saved by itself. The rest can be, with its comment.
	await steps.fill("#summary", "In a few pictures");
	const lose = await late(as("lost.png", png()), "abort");
	await steps.click("#more");
	await steps.click('#more-menu [data-command="comment"]');
	await steps.fill("#comment-form input", "Without it");
	await steps.keyboard.press("Enter");
	assert.equal(await busy(), "true");
	lose();
	await steps.locator("#notice", { hasText: "Connection interrupted" }).waitFor();
	const ended = steps.locator("#messages .toast", { hasText: "Couldn’t save" });
	await ended.filter({ hasText: "It waited for an image that wasn’t added." }).waitFor();
	assert.equal(await busy(), "false");
	assert.equal((await versions.all()).results.length, 2);
	await ended.getByRole("button", { name: "Save without it" }).click();
	await saved(3).waitFor();
	assert.equal((await versions.all()).results[2].name, "Without it");

	// A Save that waits for another one doesn't depend on a picture that came later.
	const passes = Promise.withResolvers();
	await steps.route("**/?view=write&action=**", async (route) => {
		const { searchParams } = new URL(route.request().url());
		if (searchParams.get("action") === "upload") return route.abort();
		if (searchParams.get("action") === "checkpoint") await passes.promise;
		await route.continue();
	});
	await steps.click("#mount .cm-content");
	await steps.keyboard.press("ControlOrMeta+End");
	const sent = steps.waitForRequest((r) => r.url().includes("action=checkpoint"));
	for (const word of ["Once.", " Twice."]) {
		await steps.keyboard.insertText(word);
		await steps.keyboard.press("ControlOrMeta+s");
		await sent;
	}
	await paste(as("lost.png", png()), steps);
	const missing = steps.locator("#notice", { hasText: "Connection interrupted" });
	await missing.waitFor();
	passes.resolve();
	await saved(5).waitFor();
	assert.ok(await missing.isVisible(), "the picture is still missing");
	assert.deepEqual(
		(await versions.all()).results.slice(3).map((v) => v.body.match(/Once.*/)?.[0]),
		["Once.", "Once. Twice."],
	);

	// A comment that is being typed comes first too. The Save button of the bar takes it.
	await steps.unrouteAll();
	await steps.click("#mount .cm-content");
	await steps.keyboard.insertText("A picture: ");
	arrive = await late([as("typed.png", png())]);
	await steps.keyboard.press("ControlOrMeta+s");
	await steps.click("#more");
	await steps.click('#more-menu [data-command="comment"]');
	await steps.keyboard.type("What it ");
	arrive();
	await steps.getByRole("img", { name: "typed.png" }).first().waitFor();
	await steps.waitForTimeout(500);
	assert.equal((await versions.all()).results.length, 5);
	await steps.keyboard.type("shows");
	// It is shown as busy, which Playwright takes for disabled.
	await steps.click("#save", { force: true });
	await saved(6).waitFor();
	assert.equal((await versions.all()).results[5].name, "What it shows");
	await steps.context().close();

	// Whoever writes on in the same place, or adds the next picture there, loses none.
	const quick = await open("member", "/?view=write");
	const requests = [];
	await quick.route(upload, async (route) => {
		const answer = Promise.withResolvers();
		requests.push(answer);
		await ((await answer.promise) === "lost" ? route.abort() : route.continue());
	});
	const held = async (...names) => {
		const from = requests.length;
		for (const name of names) await paste([name].flat().map((one) => as(one, png())), quick);
		while (requests.length < from + names.length) await quick.waitForTimeout(20);
		return requests.slice(from);
	};
	const shownIn = (name) => quick.getByRole("img", { name }).waitFor();
	const written = async () =>
		(await source(quick)).map((line) => line.replace(/\(asset:.+\)/, "")).filter(Boolean);
	const told = quick.locator("#notice");
	await quick.fill("#title", "Written on");
	await quick.click("#mount .cm-content");
	await quick.keyboard.insertText("Before");
	const [a, b] = await held("a.png", "b.png");
	await quick.keyboard.insertText("After");
	b.resolve();
	await shownIn("b.png");
	a.resolve();
	await shownIn("a.png");
	await quick.keyboard.insertText(" both");
	assert.deepEqual(await written(), ["Before", "![a.png]", "![b.png]", "After both"]);
	// "Undo" takes the picture back without the words around it.
	for (const key of ["z", "z", "y", "y"]) await quick.keyboard.press("ControlOrMeta+" + key);
	assert.deepEqual(await written(), ["Before", "![a.png]", "![b.png]", "After both"]);
	for (const key of ["z", "z"]) await quick.keyboard.press("ControlOrMeta+" + key);
	assert.deepEqual(await written(), ["Before", "![b.png]", "After"]);
	for (const key of ["y", "y"]) await quick.keyboard.press("ControlOrMeta+" + key);
	// It replaces what was selected, also when the cursor has moved on.
	await quick.keyboard.insertText(" old");
	for (let i = 0; i < 4; i++) await quick.keyboard.press("Shift+ArrowLeft");
	const [c] = await held("c.png");
	await quick.keyboard.press("ArrowRight");
	await quick.keyboard.insertText("New");
	c.resolve();
	await shownIn("c.png");
	assert.deepEqual((await written()).slice(-3), ["After both", "![c.png]", "New"]);
	// "Undo" and "Redo" meanwhile leave the place behind the words that come back.
	await quick.waitForTimeout(600);
	await quick.keyboard.insertText(" too");
	const [d] = await held("d.png");
	for (const key of ["z", "y"]) await quick.keyboard.press("ControlOrMeta+" + key);
	// A word that an input method still converts comes first.
	const writing = quick.locator("#mount .cm-content");
	await writing.dispatchEvent("compositionstart");
	const received = quick.waitForResponse((response) => response.url().includes("action=upload"));
	d.resolve();
	await (await received).finished();
	await quick.waitForTimeout(300);
	assert.equal((await written()).at(-1), "New too");
	await writing.dispatchEvent("compositionend");
	await shownIn("d.png");
	assert.equal(await told.textContent(), "");
	// Whoever writes on still learns that a picture is missing, also after a Save and after the next picture.
	const [e, f] = await held("e.png", ["f.png", "left out.png"]);
	e.resolve("lost");
	const failed = "The image wasn’t added. Connection interrupted. Retry when ready.";
	await told.filter({ hasText: failed }).waitFor();
	await quick.keyboard.insertText("On and on");
	f.resolve();
	await shownIn("f.png");
	const both = failed + " Only the first image was added. Add the others one by one.";
	assert.equal(await told.textContent(), both);
	await quick.keyboard.press("ControlOrMeta+s");
	await quick.locator("#messages .toast", { hasText: "Saved as version 1" }).waitFor();
	assert.equal(await told.textContent(), both);
	const [again, other] = await held("e.png", "g.png");
	again.resolve();
	await shownIn("e.png");
	assert.equal(await told.textContent(), "");
	assert.deepEqual((await written()).slice(-5), ["New too", "![d.png]", "![f.png]", "On and on", "![e.png]"]);
	// Choosing an image that is there already clears it too.
	other.resolve("lost");
	await told.filter({ hasText: failed }).waitFor();
	await quick.click("#assets");
	await quick.locator("#choices").getByRole("button", { name: "a.png" }).first().click();
	assert.equal(await told.textContent(), "");
	assert.equal((await written()).at(-1), "![a.png]");
	// Later on, a Save clears it.
	const [lost] = await held("lost.png");
	lost.resolve("lost");
	await told.filter({ hasText: failed }).waitFor();
	await quick.evaluate(() => {
		const now = Date.now;
		Date.now = () => now() + 11_000;
	});
	await quick.keyboard.insertText("!");
	assert.equal(await told.textContent(), failed);
	await quick.keyboard.press("ControlOrMeta+s");
	await quick.locator("#messages .toast", { hasText: "Saved as version 2" }).waitFor();
	assert.equal(await told.textContent(), "");
	// With the text that is discarded goes the picture on its way to it, and "Undo" stays.
	const last = await written();
	await quick.keyboard.insertText(" A mistake");
	const [mistake, broken] = await held("mistake.png", "broken.png");
	await quick.click("#more");
	await quick.click('#more-menu [data-command="discard"]');
	const discarded = quick.locator("#messages .toast", { hasText: "Autosaved changes discarded" });
	await discarded.waitFor();
	mistake.resolve();
	await told.filter({ hasText: "Choose it with Insert image." }).waitFor();
	broken.resolve("lost");
	await told.filter({ hasText: /Choose it with Insert image\. The image wasn’t added\./ }).waitFor();
	assert.deepEqual(await written(), last);
	await discarded.getByRole("button", { name: "Undo" }).click();
	assert.match((await written()).join("\n"), /A mistake/);
	await quick.context().close();

	// Firefox can give a page noise instead of pixels, against tracking.
	const guarded = await open("member", "/?view=write");
	await guarded.click("#mount .cm-content");
	await guarded.evaluate(() => {
		const { getImageData } = CanvasRenderingContext2D.prototype;
		CanvasRenderingContext2D.prototype.getImageData = function (...place) {
			const image = getImageData.apply(this, place);
			for (let i = 0; i < image.data.length; i++)
				image.data[i] = Math.random() * 256;
			return image;
		};
	});
	await paste(as("harbour.jpg", jpeg), guarded);
	await guarded
		.locator("#notice", { hasText: /^Your browser blocks canvas image data/ })
		.waitFor();
	assert.equal(files.length, 0);
	await paste(as("grainy.png", grainy), guarded);
	await guarded.getByRole("img", { name: "grainy.png" }).waitFor();
	assert.ok(files.at(-1).bytes.equals(grainy));
	await guarded.context().close();

	// Leaving asks first while a picture is still being prepared.
	await page.waitForSelector(
		'#backup[data-state="synced"]',
		{ timeout: 20000 },
	);
	await page.evaluate(() => {
		window.createImageBitmap = () => new Promise(() => {});
	});
	await paste(as("pending.jpg", jpeg));
	await notice("Preparing image…");
	const asked = page.waitForEvent("dialog");
	const leaving = page.close({ runBeforeUnload: true });
	const question = await asked;
	assert.equal(question.type(), "beforeunload");
	await Promise.all([page.waitForEvent("close"), question.accept(), leaving]);

	// "New draft" asks itself, for iPhones, and then the browser doesn't ask again.
	const next = await open("member", "/?view=write");
	await next.evaluate(() => {
		window.createImageBitmap = () => new Promise(() => {});
	});
	await next.click("#mount .cm-content");
	await paste(as("pending.jpg", jpeg), next);
	await next.locator("#notice", { hasText: "Preparing image…" }).waitFor();
	const kinds = [];
	next.on("dialog", (dialog) => {
		kinds.push(dialog.type());
		return kinds.length === 1 ? dialog.dismiss() : dialog.accept();
	});
	await next.click("#fresh");
	assert.deepEqual(kinds, ["confirm"]);
	await Promise.all([next.waitForEvent("load"), next.click("#fresh")]);
	assert.deepEqual(kinds, ["confirm", "confirm"]);
	await next.context().close();

	// The Assets page.
	const kit = await open("admin", "/?view=assets");
	const form = () => kit.locator("main form[data-upload]").first();
	async function send(target, file) {
		await target.getByLabel("Choose image").setInputFiles(file);
		const [response] = await Promise.all([
			target
				.page()
				.waitForResponse((reply) => reply.request().method() === "POST"),
			target.getByRole("button", { name: /^(Upload|Set) image$/ }).click(),
		]);
		assert.equal(response.status(), 303);
		return files.at(-1);
	}
	for (const [label, file, size, type] of [
		["Same", as("same.png", small), [1024, 1024], "image/png"],
		["Photo", as("photo.jpg", photo), [1632, 1224], "image/jpeg"],
		["Screen", as("screen.png", screenshot), [1788, 1118], "image/png"],
		["Clear", as("clear.webp", clear), [300, 200], "image/png"],
		["Turned", as("turned.jpg", rotated(jpeg)), [200, 300], "image/jpeg"],
	]) {
		await form().getByLabel("Image label").fill(label);
		const request = await send(form(), file);
		assert.equal(request.name, file.name);
		assert.equal(request.type, type, label);
		assert.equal(request.size === file.buffer.length, label === "Same", label);
		const image = kit.getByAltText(label, { exact: true });
		await image.waitFor();
		const [shown, stored] = await image.evaluate(async (img) => {
			const full = new Image();
			full.src = img.src.replace("&size=small", "");
			await Promise.all([img.decode(), full.decode()]);
			return [img, full].map((i) => [i.naturalWidth, i.naturalHeight]);
		});
		assert.deepEqual(stored, size, label);
		assert.equal(Math.max(...shown), 192, label);
	}
	await form().getByLabel("Image label").fill("Refused");
	for (const [file, message] of [
		[as("a.gif", Buffer.from("GIF89a"), "image/gif"), unsupported],
		[
			as("huge.jpg", Buffer.alloc(30 * mebibytes + 1, 255)),
			"Choose an image up to 30 MiB.",
		],
		[as("fake.png", Buffer.from("not a png")), unreadable],
	]) {
		await form().getByLabel("Choose image").setInputFiles(file);
		await form().getByRole("button", { name: "Upload image" }).click();
		await form().locator("output", { hasText: message }).waitFor();
		assert.ok(
			await form().getByRole("button", { name: "Upload image" }).isEnabled(),
		);
	}

	// A companion image.
	const mina = await open("member", "/?view=assets");
	const pico = mina.locator("main article", { hasText: "Pico" });
	const portrait = await send(pico, as("portrait.jpg", photo));
	assert.equal(portrait.name, "portrait.jpg");
	assert.equal(portrait.type, "image/png");
	await pico.getByRole("button", { name: "Remove image" }).waitFor();
	assert.equal(
		await pico.locator("img").evaluate(async (img) => {
			await img.decode();
			return img.naturalWidth;
		}),
		128,
	);

	// Without JavaScript the form takes only what the server accepts, and says so.
	const storageState = await kit.context().storageState();
	const basic = await (
		await browser.newContext({ javaScriptEnabled: false, storageState })
	).newPage();
	await basic.goto(origin + "/?view=assets");
	const field = basic.getByLabel("Choose image").first();
	assert.equal(await field.getAttribute("accept"), "image/png");
	await basic
		.getByText("PNG only · 8-bit RGB or RGBA, up to 5 MiB and 2 megapixels.")
		.first()
		.waitFor();

	// Pages that are read again.
	/** The pictures the page has asked for, and the bytes that came for each. */
	const loaded = async (page) => {
		await page.waitForLoadState("networkidle");
		return page.evaluate(() =>
			performance
				.getEntriesByType("resource")
				.filter(({ name }) => name.includes("view=media"))
				.map(({ name, transferSize }) => ({
					small: name.includes("size=small"),
					bytes: transferSize,
				})),
		);
	};
	// Browsers count 300 bytes for an answer without a body.
	const nothing = ({ bytes }) => bytes === 300;
	await kit.goto(origin + "/?view=assets");
	const library = await loaded(kit);
	await kit.goto(origin + "/?view=write");
	await kit.click("#assets");
	await kit.getByRole("button", { name: "Photo" }).waitFor();
	for (const list of [library, await loaded(kit)]) {
		assert.equal(list.length, 6);
		assert.ok(list.every(({ small }) => small));
		assert.ok(list.every(nothing), JSON.stringify(list));
	}

	// A long article by one member, read by another.
	const env = await mf.getBindings();
	const author = new Request(origin, {
		method: "POST",
		headers: { origin, cookie: cookies.member },
	});
	const pictures = [];
	const parts = [];
	for (const part of [1, 2, 3, 4]) {
		const file = new File([png({ width: 600, height: 900 })], "tall.png", {
			type: "image/png",
		});
		pictures.push(await memberMedia(env, author).upload(file, "Tall"));
		parts.push(
			`## Part ${part}`,
			`![Picture ${part}](asset:${pictures.at(-1)})`,
			"Some more words. ".repeat(600),
		);
	}
	const { id } = await memberArticles(env, author).save(
		{ title: "Tall", body: parts.join("\n\n") },
		{ expected: 0, publish: true, key: crypto.randomUUID() },
	);
	const article = "/?view=post&id=" + id;
	const reader = await open("editor", article);
	const seen = reader.locator(".article-body img");
	const all = (images) => images.every((img) => img.naturalWidth);
	const read = async () => {
		for (const image of await seen.all()) {
			await image.scrollIntoViewIfNeeded();
			await image.evaluate((img) => img.decode());
		}
	};
	const first = await loaded(reader);
	assert.ok(first.length > 0 && first.length < 4, "loaded " + first.length);
	assert.equal(await seen.evaluateAll(all), false);
	await read();
	const complete = await loaded(reader);
	assert.equal(complete.length, 4);
	assert.ok(!complete.some(nothing), JSON.stringify(complete));
	await reader.goto(origin + article);
	await read();
	const second = await loaded(reader);
	assert.equal(second.length, 4);
	assert.ok(second.every(nothing), JSON.stringify(second));

	/** Delays every answer. A route would also keep the browser from using its copies. */
	const slow = async (page) =>
		(await page.context().newCDPSession(page)).send(
			"Network.emulateNetworkConditions",
			{
				offline: false,
				latency: 400,
				downloadThroughput: -1,
				uploadThroughput: -1,
			},
		);
	/** Where the heading of a part is, once its picture has loaded. */
	const headingOf = async (page, part) => {
		await page.waitForFunction(
			(at) =>
				document.querySelectorAll(".article-body img")[at]?.naturalWidth,
			part - 1,
		);
		await page.waitForTimeout(100);
		return page
			.getByRole("heading", { name: "Part " + part })
			.evaluate((node) => node.getBoundingClientRect().y);
	};

	// Going back returns to the same line.
	await reader.evaluate(() => scrollBy(0, -200));
	const before = await headingOf(reader, 4);
	await slow(reader);
	for (const leave of [
		() => reader.getByRole("link", { name: "Team feed" }).first().click(),
		() => reader.goto(origin + "/account"),
	]) {
		await leave();
		await seen.first().waitFor({ state: "detached" });
		await reader.goBack();
		const after = await headingOf(reader, 4);
		assert.ok(Math.abs(after - before) < 3, before + " to " + after);
	}

	// A link to a heading lands there on a first visit, although the pictures above
	// it load later. They don't bring back a reader who has scrolled on, here as
	// with the scroll bar, which sends no other event.
	const visitor = await open("editor", "/?view=feed");
	await visitor.evaluate((href) => {
		const link = document.createElement("a");
		link.href = href;
		link.textContent = "To part 3";
		document.querySelector("main").prepend(link);
	}, article + "#part-3");
	await slow(visitor);
	await visitor.getByRole("link", { name: "To part 3" }).click();
	const landed = await headingOf(visitor, 3);
	assert.ok(landed >= 0 && landed < 150, String(landed));
	await visitor
		.getByRole("heading", { name: "Part 2" })
		.evaluate((node) => scrollBy(0, node.getBoundingClientRect().y - 100));
	const moved = await headingOf(visitor, 2);
	assert.ok(Math.abs(moved - 100) < 3, String(moved));

	// Safari before 27 doesn't hold the text in place when a picture above it
	// loads late, so there all of them load with the page.
	for (const arrive of [
		(page) => page.goto(origin + article),
		(page) => page.getByRole("link", { name: "Tall", exact: true }).click(),
	]) {
		const page = await open("editor", "/?view=feed");
		await page.addInitScript(() => {
			const supports = CSS.supports.bind(CSS);
			CSS.supports = (...query) =>
				query[0] !== "overflow-anchor" && supports(...query);
		});
		await page.reload();
		await arrive(page);
		await page.getByRole("heading", { name: "Part 4" }).waitFor();
		await loaded(page);
		assert.ok(await page.locator(".article-body img").evaluateAll(all));
	}

	// Going back to a picture that the reader may not see any more shows nothing.
	const picture = origin + "/?view=media&id=" + pictures[0];
	const owner = await open("member", "/account");
	const shown = (page) => page.evaluate(() => document.images.length);
	for (const [page, end, steps] of [
		[
			reader,
			async () => {
				const lifecycle = memberLifecycle(env, author);
				const { published } = await lifecycle.draft(id);
				await lifecycle.withdraw(id, { published });
			},
			1,
		],
		[
			owner,
			async () => {
				await owner
					.getByRole("button", { name: "Sign out", exact: true })
					.click();
				await owner.getByRole("heading", { name: "Sign in" }).waitFor();
			},
			2,
		],
	]) {
		await page.goto(picture);
		await page.goto(origin + "/account");
		await page.goBack();
		assert.equal(await shown(page), 1);
		await page.goForward();
		await end();
		for (let i = 0; i < steps; i++) await page.goBack();
		assert.equal(await shown(page), 0);
	}

	assert.deepEqual(errors, []);
	console.log(
		"Passed pictures in the editor, on the Assets page, for companions and on pages read again.",
	);
} finally {
	await browser.close();
	mf.quickSignIn?.close();
	await mf.dispose();
}
