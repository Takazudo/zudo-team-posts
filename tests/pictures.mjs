// Test pictures made on the fly, so no large binaries are committed.
import { crc32, deflateSync, inflateSync } from "node:zlib";

export function chunk(type, data = Buffer.alloc(0)) {
	const body = Buffer.concat([Buffer.from(type), data]);
	const bytes = Buffer.alloc(body.length + 8);
	bytes.writeUInt32BE(data.length);
	body.copy(bytes, 4);
	bytes.writeUInt32BE(crc32(body), body.length + 4);
	return bytes;
}

/** What each PNG filter expects from the values to the left, above and between them. */
const filters = [
	() => 0,
	(left) => left,
	(_left, up) => up,
	(left, up) => Math.floor((left + up) / 2),
	(left, up, corner) => {
		const off = [left, up, corner].map((v) => Math.abs(left + up - corner - v));
		return [left, up, corner][off.indexOf(Math.min(...off))];
	},
];
/** Applies the filter that each row names in its first byte, or takes it off. */
function filtered(rows, stride, channels, off = false) {
	const result = Buffer.from(rows);
	const plain = off ? result : rows;
	for (let i = 0; i < rows.length; i++) {
		const x = i % stride,
			filter = rows[i - x];
		if (!x || !filter) continue;
		const at = (place) => (x > channels ? (plain[place] ?? 0) : 0);
		const guess = filters[filter](
			at(i - channels),
			plain[i - stride] ?? 0,
			at(i - stride - channels),
		);
		result[i] = rows[i] + (off ? guess : -guess);
	}
	return result;
}

/**
 * A PNG with the given header; `split` cuts the pixel data into small chunks.
 * `pixel` gives the values of a place, `filter` the filter of a row.
 */
export function png({
	width = 40,
	height = 30,
	depth = 8,
	color = 6,
	interlace = 0,
	extra = [],
	split = Infinity,
	level = 6,
	pixel,
	filter = () => 0,
} = {}) {
	const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
	const row = Math.ceil((width * channels * depth) / 8) + 1;
	const rows = Buffer.alloc(row * height);
	for (let i = 0; i < rows.length; i++) {
		const x = (i % row) - 1,
			y = Math.floor(i / row);
		if (x < 0) rows[i] = filter(y);
		else if (pixel)
			rows[i] = pixel(Math.floor(x / channels), y)[x % channels];
		else rows[i] = color === 3 ? i % 2 : (i * 7) % 251;
	}
	const data = deflateSync(filtered(rows, row, channels), { level });
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width);
	header.writeUInt32BE(height, 4);
	header.set([depth, color, 0, 0, interlace], 8);
	const parts = [];
	for (let at = 0; at < data.length; at += split)
		parts.push(chunk("IDAT", data.subarray(at, at + split)));
	return Buffer.concat([
		Buffer.from("89504e470d0a1a0a", "hex"),
		chunk("IHDR", header),
		...extra,
		...parts,
		chunk("IEND"),
	]);
}
/** The colors of a Mac's screen (Display P3), as its programs add them to a picture. */
export const macColors = chunk(
	"iCCP",
	Buffer.concat([
		Buffer.from("Display P3\0\0"),
		Buffer.from(
			"eNpjYGBiSSwoyGFhYGDIzSspCnJ3UoiIjFJgf8XACIRgkJhcXOAYEODDgBN8uwZRe1mXgXTAmZJanAykPwCxQXJBUQkDA6MCkG1SXlIAYocA2SJFQEcB2RkgdjqEXQNiJ0HYE8BqQoKcgewlQLZCOoR9BMROgrCfgNi5OaXJUHtBLuZJzQsNBukFYhkGF4ZMhmKGAoYchkSGSgYFhgAGYxzqJcDq/RjygaqSgWQBUH0RUHc6QwZDCSj80MMFIdZ8n4HBdv////93I8S89jMwbDRnYODaiRDTsGBgEORmYDixsyCxKBEsxAzETGlpDAyfljMw8EYyMAhfAOqJplQeAPTnUm4=",
			"base64",
		),
	]),
);
export const palette = chunk("PLTE", Buffer.from([200, 30, 30, 30, 30, 200]));

/** The pixels of an 8-bit RGB or RGBA PNG, always with their alpha. */
export function pixels(png) {
	const bytes = Buffer.from(png);
	const { width, height } = measured(bytes);
	const color = bytes[25],
		channels = color === 6 ? 4 : 3,
		row = width * channels + 1;
	const parts = [];
	for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at))
		if (bytes.toString("latin1", at + 4, at + 8) === "IDAT")
			parts.push(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)));
	const rows = filtered(inflateSync(Buffer.concat(parts)), row, channels, true);
	const rgba = Buffer.alloc(width * height * 4, 255);
	for (let i = 0; i < width * height; i++) {
		const from = Math.floor(i / width) * row + 1 + (i % width) * channels;
		rows.copy(rgba, i * 4, from, from + channels);
	}
	return { width, height, color, rgba };
}

/** A part of a JPEG: its marker, its length and its content. */
export function segment(marker, content = []) {
	const head = Buffer.from([0xff, marker, 0, 0]);
	head.writeUInt16BE(content.length + 2, 2);
	return Buffer.concat([head, Buffer.from(content)]);
}
/**
 * A JPEG in one shade of gray. `extra` holds more parts, and after each
 * `restart` blocks comes a restart marker.
 */
export function jpeg({
	width = 40,
	height = 30,
	depth = 8,
	colors = 3,
	progressive = false,
	restart = 0,
	scans = 1,
	extra = [],
} = {}) {
	const size = Buffer.alloc(4);
	size.writeUInt16BE(height);
	size.writeUInt16BE(width, 2);
	const each = (values) =>
		Array.from({ length: colors }, (_, i) => [i + 1, ...values]).flat();
	// Both tables know one code, a zero: "as before" and "nothing more".
	const table = (kind) => segment(0xc4, [kind, 1, ...Array(16).fill(0)]);
	const blocks = Math.ceil(width / 8) * Math.ceil(height / 8),
		step = restart || blocks;
	const data = [];
	for (let done = 0; done < blocks; done += step) {
		const bits = Math.min(step, blocks - done) * colors * (progressive ? 1 : 2),
			part = Buffer.alloc(Math.ceil(bits / 8));
		// The rest of the last byte is filled with ones.
		part[part.length - 1] = 0xff >> (bits % 8 || 8);
		if (done) data.push(Buffer.from([0xff, 0xd0 + ((done / step - 1) % 8)]));
		data.push(part);
	}
	const scan = Buffer.concat([
		segment(0xda, [colors, ...each([0]), 0, progressive ? 0 : 63, 0]),
		...data,
	]);
	return Buffer.concat([
		Buffer.from([0xff, 0xd8]),
		segment(0xe0, [...Buffer.from("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
		...extra,
		segment(0xdb, [0, ...Array(64).fill(1)]),
		segment(progressive ? 0xc2 : 0xc0, [depth, ...size, colors, ...each([0x11, 0])]),
		table(0),
		table(0x10),
		...(restart ? [segment(0xdd, [restart >> 8, restart & 255])] : []),
		...Array(scans).fill(scan),
		Buffer.from([0xff, 0xd9]),
	]);
}

/** Marks a JPEG as taken with the camera on its side (EXIF orientation 6). */
export function rotated(jpeg) {
	const exif = Buffer.from(
		"457869660000" + "4d4d002a00000008" + "0001" + "011200030000000100060000" + "00000000",
		"hex",
	);
	const head = Buffer.from([0xff, 0xe1, 0, exif.length + 2]);
	return Buffer.concat([jpeg.subarray(0, 2), head, exif, jpeg.subarray(2)]);
}

/**
 * Encodes a picture in the browser. `noise` is the strength of the fine detail,
 * which decides how large its PNG gets. The left half is red, the right blue;
 * `clear` is the share of the width that stays transparent, from the right.
 * With `lines` it is white with a black line across every third pixel instead.
 */
export async function encoded(page, options) {
	return Buffer.from(
		await page.evaluate(
			async ({ width, height, type, noise = 0, clear = 0, lines = false }) => {
				const canvas = new OffscreenCanvas(width, height);
				const context = canvas.getContext("2d");
				const image = context.createImageData(width, height);
				let seed = 1;
				for (let i = 0; i < image.data.length; i += 4) {
					const x = (i / 4) % width;
					if (lines) {
						const y = (i / 4 - x) / width;
						image.data.fill((x + y) % 3 ? 255 : 0, i, i + 3);
						image.data[i + 3] = 255;
						continue;
					}
					const right = x >= width / 2;
					for (let k = 0; k < 3; k++) {
						seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
						image.data[i + k] =
							(k === (right ? 2 : 0) ? 200 : 40) +
							((seed >>> 16) / 65536 - 0.5) * noise;
					}
					image.data[i + 3] = x >= width * (1 - clear) ? 0 : 255;
				}
				context.putImageData(image, 0, 0);
				const blob = await canvas.convertToBlob({ type, quality: 0.95 });
				return await new Promise((resolve) => {
					const reader = new FileReader();
					reader.onload = () => resolve(reader.result.split(",")[1]);
					reader.readAsDataURL(blob);
				});
			},
			options,
		),
		"base64",
	);
}

/** Size, chunk count and length of an uploaded PNG, or the size of a JPEG. */
export function measured(bytes) {
	if (bytes.readUInt16BE(0) === 0xffd8) {
		let at = 2;
		// The first part of these three types holds the size.
		while (![0xc0, 0xc1, 0xc2].includes(bytes[at + 1]))
			at += 2 + bytes.readUInt16BE(at + 2);
		const [height, width] = [5, 7].map((off) => bytes.readUInt16BE(at + off));
		return { bytes, width, height };
	}
	let at = 8,
		chunks = 0,
		type = "";
	while (type !== "IEND") {
		type = bytes.toString("latin1", at + 4, at + 8);
		if (type === "IDAT") chunks++;
		at += 12 + bytes.readUInt32BE(at);
	}
	return {
		bytes,
		width: bytes.readUInt32BE(16),
		height: bytes.readUInt32BE(20),
		chunks,
	};
}

/**
 * Playwright does not show file bodies, so the page reports each file as it is
 * sent, with its small copy: the editor's in full, a form's by name, type and
 * size before the page unloads.
 */
export async function watchUploads(context) {
	const files = [];
	const read = (file) => file && measured(Buffer.from(file, "base64"));
	await context.exposeBinding("reportUpload", (_source, file) => {
		files.push({ ...file, ...read(file.data), small: read(file.small) });
	});
	await context.addInitScript(() => {
		const original = window.fetch;
		const content = (file) =>
			new Promise((resolve) => {
				const reader = new FileReader();
				reader.onload = () => resolve(reader.result.split(",")[1]);
				reader.readAsDataURL(file);
			});
		window.fetch = async (input, init) => {
			const file = init?.body instanceof FormData && init.body.get("file");
			if (file) {
				const { name, size, type } = file;
				const small = init.body.get("small");
				await window.reportUpload({
					name,
					size,
					type,
					data: await content(file),
					small: small && (await content(small)),
				});
			}
			return original(input, init);
		};
		document.addEventListener("submit", (event) => {
			const file = event.target.elements.image?.files[0];
			if (file && !event.defaultPrevented)
				window.reportUpload({
					name: file.name,
					size: file.size,
					type: file.type,
				});
		});
	});
	return files;
}
