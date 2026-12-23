// Test pictures made on the fly, so no large binaries are committed.
import { crc32, deflateSync } from "node:zlib";

export function chunk(type, data = Buffer.alloc(0)) {
	const body = Buffer.concat([Buffer.from(type), data]);
	const bytes = Buffer.alloc(body.length + 8);
	bytes.writeUInt32BE(data.length);
	body.copy(bytes, 4);
	bytes.writeUInt32BE(crc32(body), body.length + 4);
	return bytes;
}

/** A PNG with the given header; `split` cuts the pixel data into small chunks. */
export function png({
	width = 40,
	height = 30,
	depth = 8,
	color = 6,
	interlace = 0,
	extra = [],
	split = Infinity,
	level = 6,
} = {}) {
	const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
	const row = Math.ceil((width * channels * depth) / 8) + 1;
	const rows = Buffer.alloc(row * height);
	for (let i = 0; i < rows.length; i++)
		rows[i] = i % row ? (color === 3 ? i % 2 : (i * 7) % 251) : 0;
	const data = deflateSync(rows, { level });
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
export const palette = chunk("PLTE", Buffer.from([200, 30, 30, 30, 30, 200]));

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
 * `clear` leaves the right half transparent.
 */
export async function encoded(page, options) {
	return Buffer.from(
		await page.evaluate(
			async ({ width, height, type, noise = 0, clear = false }) => {
				const canvas = new OffscreenCanvas(width, height);
				const context = canvas.getContext("2d");
				const image = context.createImageData(width, height);
				let seed = 1;
				for (let i = 0; i < image.data.length; i += 4) {
					const right = (i / 4) % width >= width / 2;
					for (let k = 0; k < 3; k++) {
						seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
						image.data[i + k] =
							(k === (right ? 2 : 0) ? 200 : 40) +
							((seed >>> 16) / 65536 - 0.5) * noise;
					}
					image.data[i + 3] = clear && right ? 0 : 255;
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

/** Size, chunk count and length of an uploaded PNG. */
export function measured(bytes) {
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
 * sent: the editor's in full, a form's by name and size before the page unloads.
 */
export async function watchUploads(context) {
	const files = [];
	await context.exposeBinding("reportUpload", (_source, file) => {
		files.push({
			...file,
			...(file.data ? measured(Buffer.from(file.data, "base64")) : {}),
		});
	});
	await context.addInitScript(() => {
		const original = window.fetch;
		window.fetch = async (input, init) => {
			const file = init?.body instanceof FormData && init.body.get("file");
			if (file) {
				const data = await new Promise((resolve) => {
					const reader = new FileReader();
					reader.onload = () => resolve(reader.result.split(",")[1]);
					reader.readAsDataURL(file);
				});
				await window.reportUpload({ name: file.name, size: file.size, data });
			}
			return original(input, init);
		};
		document.addEventListener("submit", (event) => {
			const file = event.target.elements.image?.files[0];
			if (file && !event.defaultPrevented)
				window.reportUpload({ name: file.name, size: file.size });
		});
	});
	return files;
}
