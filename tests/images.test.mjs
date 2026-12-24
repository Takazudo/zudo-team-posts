import assert from "node:assert/strict";
import test from "node:test";
import { cleanImage } from "../packages/zudo-team-posts/dist/images.js";
import { pictureCode } from "../packages/zudo-team-posts/dist/writerbundle.js";
import { chunk, palette, png } from "./pictures.mjs";

const picture = new Function(pictureCode + ";return picture")();
const file = (bytes, name = "a.png", type = "image/png") =>
	new File([bytes], name, { type });

test("a PNG written in many small chunks is accepted, an excessive count is not", async () => {
	// 4096-byte chunks, as Chromium's canvas writes them, close to 5 MiB.
	const large = png({ width: 1300, height: 1000, split: 4096, level: 0 });
	const count = large.toString("latin1").split("IDAT").length - 1;
	assert.ok(count > 1200 && large.length < 5 * 1024 * 1024, String(count));
	const clean = Buffer.from((await cleanImage(file(large), false)).data);
	assert.deepEqual([clean.readUInt32BE(16), clean.readUInt32BE(20)], [1300, 1000]);
	const split = png({ width: 300, height: 300, split: 40, level: 0 });
	assert.ok(split.toString("latin1").split("IDAT").length - 1 > 8192);
	await assert.rejects(cleanImage(file(split), false), {
		message: "Invalid PNG data",
	});
});

test("the browser sends a PNG unchanged exactly when the server accepts it", async () => {
	const cases = {
		rgba: [png(), true],
		rgb: [png({ color: 2 }), true],
		"with text": [png({ extra: [chunk("tEXt", Buffer.from("a\0b"))] }), true],
		"2 megapixels": [png({ width: 2000, height: 1000 }), true],
		"over 2 megapixels": [png({ width: 2001, height: 1000 }), false],
		gray: [png({ color: 0 }), false],
		"gray with alpha": [png({ color: 4 }), false],
		palette: [png({ color: 3, extra: [palette] }), false],
		"rgb with a palette": [png({ color: 2, extra: [palette] }), false],
		"16-bit": [png({ depth: 16 }), false],
		interlaced: [png({ interlace: 1 }), false],
		"transparent color": [
			png({ color: 2, extra: [chunk("tRNS", Buffer.alloc(6))] }),
			false,
		],
		animated: [png({ extra: [chunk("acTL", Buffer.alloc(8))] }), false],
		"too many chunks": [
			png({ width: 300, height: 300, split: 40, level: 0 }),
			false,
		],
		"over 5 MiB": [png({ width: 1400, height: 1000, level: 0 }), false],
		truncated: [png().subarray(0, 100), false],
		"trailing bytes": [Buffer.concat([png(), Buffer.from("x")]), false],
	};
	for (const [name, [bytes, expected]] of Object.entries(cases)) {
		const chosen = file(bytes);
		const server = await cleanImage(chosen, false).then(
			() => true,
			() => false,
		);
		assert.equal(server, expected, name + " on the server");
		// Node cannot decode, so anything that needs a conversion is refused here.
		const browser = await picture.prepare(chosen).then(
			(result) => result.file === chosen,
			() => false,
		);
		assert.equal(browser, expected, name + " in the browser");
	}
});

test("a PNG with EXIF data is redrawn, because the server drops its rotation", async () => {
	const turned = file(png({ extra: [chunk("eXIf", Buffer.alloc(8))] }));
	await cleanImage(turned, false);
	await assert.rejects(picture.prepare(turned));
});

test("sizes keep the shape, stay within the limit and never grow", () => {
	assert.deepEqual(picture.fit(4032, 3024, 2e6), { width: 1632, height: 1224 });
	assert.deepEqual(picture.fit(2880, 1800, 2e6), { width: 1788, height: 1118 });
	assert.deepEqual(picture.fit(40, 30, 2e6), { width: 40, height: 30 });
	for (const [width, height] of [
		[1999, 1001],
		[1, 30000000],
		[60000, 40],
		[7919, 7907],
	]) {
		const size = picture.fit(width, height, 2e6);
		assert.ok(size.width >= 1 && size.width <= width);
		assert.ok(size.height >= 1 && size.height <= height);
		assert.ok(size.width * size.height <= 2e6);
	}
});

test("refused files say what to do", async () => {
	for (const [name, type] of [
		["a.gif", "image/gif"],
		["a.svg", "image/svg+xml"],
		["a.heic", "image/heic"],
		["a.heic", ""],
	])
		await assert.rejects(picture.prepare(file("GIF89a", name, type)), {
			message: "Use a PNG, JPEG or WebP image.",
		});
	await assert.rejects(
		picture.prepare(file(new Uint8Array(30 * 1024 * 1024 + 1))),
		{ message: "Choose an image up to 30 MiB." },
	);
	for (const type of ["image/png", "image/jpeg", "image/webp"])
		for (const body of ["", "not an image"])
			await assert.rejects(picture.prepare(file(body, "a", type)), {
				message: "This image cannot be read. Choose another file.",
			});
});
