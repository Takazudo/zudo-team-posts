import assert from "node:assert/strict";
import test from "node:test";
import {
	cleanImage,
	smallCopy,
} from "../packages/zudo-team-posts/dist/images.js";
import { pictureCode } from "../packages/zudo-team-posts/dist/writerbundle.js";
import { chunk, palette, pixels, png } from "./pictures.mjs";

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

/** Soft shades with a little grain, as in a photo. */
const photo = (x, y) => [
	90 + 80 * Math.sin(x / 40) + ((x * 31 + y * 17) % 7),
	110 + 60 * Math.cos(y / 30) + ((x * 13 + y * 29) % 7),
	120 + 50 * Math.sin((x + y) / 50) + ((x * 23 + y * 11) % 7),
	255,
];
/** Red on the left, invisible green on the right. */
const half = (x) => (x < 100 ? [200, 0, 0, 255] : [0, 200, 0, 0]);
/** Lines of dark text on white, as in a screenshot. */
const text = (x, y) =>
	y % 20 < 11 && (x * 7 + Math.floor(y / 20) * 5) % 11 < 4
		? [20, 20, 20, 255]
		: [255, 255, 255, 255];

test("a picture is stored with exactly its pixels, and small", async () => {
	const every = (y) => y % 5;
	for (const [name, options] of Object.entries({
		photo: { width: 300, height: 200, pixel: photo },
		"transparent photo": {
			width: 300,
			height: 200,
			pixel: (x, y) => [...photo(x, y).slice(0, 3), (x + y) % 256],
		},
		text: { width: 300, height: 200, pixel: text },
		"one column": { width: 1, height: 300, pixel: photo },
		"one row": { width: 300, height: 1, pixel: photo },
	}))
		for (const color of [2, 6])
			for (const filter of [() => 0, every]) {
				const sent = png({ ...options, color, filter });
				const { data } = await cleanImage(file(sent), false);
				const before = pixels(sent),
					after = pixels(data);
				const label = [name, color, filter.name].join();
				assert.ok(after.rgba.equals(before.rgba), label);
				assert.deepEqual(
					[after.width, after.height],
					[options.width, options.height],
				);
				// The transparency of an opaque picture is not stored.
				const clear = before.rgba.some((v, i) => i % 4 === 3 && v < 255);
				assert.equal(after.color, clear ? 6 : 2, label);
			}
	const size = async (pixel) =>
		(await cleanImage(file(png({ width: 300, height: 200, pixel })), false))
			.data.byteLength;
	/** How earlier versions stored every picture. */
	const old = (pixel) => png({ width: 300, height: 200, pixel }).length;
	assert.ok((await size(photo)) < old(photo) * 0.7);
	assert.ok((await size(text)) <= old(text));
});

test("the small copy of a picture has its shape, colors and transparency", async () => {
	const shrunk = async (options) =>
		pixels((await cleanImage(file(png(options)), false)).small);
	for (const [width, height, expected] of [
		[1200, 900, [192, 144]],
		[300, 1500, [38, 192]],
		[1900, 3, [192, 1]],
		[193, 193, [192, 192]],
		[192, 100, [192, 100]],
		[1, 1, [1, 1]],
	]) {
		const small = await shrunk({ width, height, pixel: photo });
		assert.deepEqual([small.width, small.height], expected);
		assert.equal(small.color, 2);
	}
	// A picture that is small already stays as it is.
	const tiny = { width: 192, height: 100, pixel: photo };
	assert.ok((await shrunk(tiny)).rgba.equals(pixels(png(tiny)).rgba));
	// One color stays that color up to the last pixel.
	const plain = await shrunk({
		width: 1003,
		height: 707,
		pixel: () => [12, 130, 251, 255],
	});
	assert.deepEqual([...new Set(plain.rgba)], [12, 130, 251, 255]);
	// Fine detail is averaged, not skipped.
	const fine = await shrunk({
		width: 768,
		height: 768,
		pixel: (x, y) => Array(3).fill((x + y) % 2 ? 255 : 1).concat(255),
	});
	assert.deepEqual([...new Set(fine.rgba)], [128, 255]);
	// What cannot be seen does not color the edge.
	const edge = await shrunk({ width: 401, height: 50, pixel: half });
	const colors = new Set();
	for (let i = 0; i < edge.rgba.length; i += 4)
		colors.add(edge.rgba.subarray(i, i + 4).join());
	const [seen, blended, hidden, ...others] = colors;
	assert.deepEqual([seen, hidden, others], ["200,0,0,255", "0,0,0,0", []]);
	assert.match(blended, /^200,0,0,(?!255)\d+$/);
});

test("a companion's image is the middle of the picture, averaged", async () => {
	const portrait = async (options) =>
		pixels((await cleanImage(file(png(options)), true)).data);
	// Red and blue sides around a fine pattern.
	for (const [width, height] of [
		[1024, 512],
		[512, 1024],
	]) {
		const from = 256;
		const image = await portrait({
			width,
			height,
			pixel: (x, y) => {
				const at = width > height ? x : y;
				if (at < from) return [255, 0, 0, 255];
				if (at >= from + 512) return [0, 0, 255, 255];
				return Array(3).fill((x + y) % 2 ? 255 : 1).concat(255);
			},
		});
		assert.deepEqual([image.width, image.height], [128, 128]);
		assert.deepEqual([...new Set(image.rgba)], [128, 255]);
	}
	// A small picture isn't blown up.
	const small = await portrait({ width: 41, height: 30, pixel: photo });
	assert.deepEqual([small.width, small.height], [30, 30]);
});

test("a stored picture gets the same small copy later", async () => {
	for (const pixel of [photo, half, text]) {
		const sent = png({ width: 700, height: 500, pixel });
		const { data, small } = await cleanImage(file(sent), false);
		// Files of this version, and of earlier ones.
		for (const stored of [new Uint8Array(data), sent]) {
			const copy = await smallCopy(async (offset, length) =>
				new Blob([stored.subarray(offset, offset + length)]).stream(),
			);
			assert.deepEqual(copy, small);
		}
	}
	await assert.rejects(
		smallCopy(async () => new Blob([png().subarray(0, 100)]).stream()),
	);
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
