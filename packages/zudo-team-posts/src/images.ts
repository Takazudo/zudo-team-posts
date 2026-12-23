import { check, ArticleError } from "./content.js";
const signature = [137, 80, 78, 71, 13, 10, 26, 10];
export type ImageDecoder = (
	bytes: Uint8Array,
	mime: "image/jpeg" | "image/webp",
) => Promise<{ width: number; height: number; rgba: Uint8Array }>;
function crc(bytes: Uint8Array) {
	let n = -1;
	for (const byte of bytes) {
		n ^= byte;
		for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
	}
	return (n ^ -1) >>> 0;
}
function chunk(type: string, data: Uint8Array) {
	const bytes = new Uint8Array(data.length + 12),
		view = new DataView(bytes.buffer);
	view.setUint32(0, data.length);
	bytes.set(new TextEncoder().encode(type), 4);
	bytes.set(data, 8);
	view.setUint32(data.length + 8, crc(bytes.subarray(4, data.length + 8)));
	return bytes;
}
function dimensions(width: number, height: number) {
	check(
		Number.isInteger(width) &&
			Number.isInteger(height) &&
			width > 0 &&
			height > 0 &&
			width * height <= 2000000,
		"Use an image up to 2 megapixels",
	);
}
function paeth(a: number, b: number, c: number) {
	const p = a + b - c,
		x = Math.abs(p - a),
		y = Math.abs(p - b),
		z = Math.abs(p - c);
	return x <= y && x <= z ? a : y <= z ? b : c;
}
async function decode(bytes: Uint8Array<ArrayBuffer>) {
	const view = new DataView(bytes.buffer);
	const width = view.getUint32(16),
		height = view.getUint32(20);
	dimensions(width, height);
	const channels = bytes[25] === 6 ? 4 : 3;
	check(
		bytes[24] === 8 &&
			[2, 6].includes(bytes[25]) &&
			!bytes[26] &&
			!bytes[27] &&
			!bytes[28],
		"Use a non-interlaced 8-bit RGB or RGBA PNG",
	);
	let end = false;
	const parts: Uint8Array<ArrayBuffer>[] = [];
	for (let pos = 8; pos < bytes.length; ) {
		const length = view.getUint32(pos),
			last = pos + 8 + length;
		check(
			last + 4 <= bytes.length &&
				crc(bytes.subarray(pos + 4, last)) === view.getUint32(last),
			"Invalid PNG checksum",
		);
		const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
		if (pos === 8)
			check(type === "IHDR" && length === 13, "Invalid PNG header");
		else if (type === "IDAT") parts.push(bytes.subarray(pos + 8, last));
		else if (type === "IEND") {
			check(length === 0 && last + 4 === bytes.length, "Invalid PNG end");
			end = true;
		} else
			check(
				/^[a-z]/.test(type) && !["acTL", "tRNS"].includes(type),
				"Unsupported PNG feature",
			);
		pos = last + 4;
	}
	// Chromium's canvas writes 4096-byte chunks, so 5 MiB can hold about 1280.
	check(end && parts.length && parts.length <= 8192, "Invalid PNG data");
	const rows = new Uint8Array((width * channels + 1) * height);
	const reader = new Blob(parts)
		.stream()
		.pipeThrough(new DecompressionStream("deflate"))
		.getReader();
	let offset = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (value.length + offset > rows.length) {
			await reader.cancel();
			throw new ArticleError("invalid", "PNG size mismatch");
		}
		rows.set(value, offset);
		offset += value.length;
	}
	check(offset === rows.length, "Incomplete PNG");
	const rgba = new Uint8Array(width * height * 4);
	let src = 0,
		dst = 0;
	for (let y = 0; y < height; y++) {
		const filter = rows[src++];
		check(filter <= 4, "Unknown PNG filter");
		for (let x = 0; x < width; x++) {
			for (let k = 0; k < channels; k++) {
				const left = x ? rgba[dst - 4] : 0,
					up = y ? rgba[dst - width * 4] : 0,
					corner = x && y ? rgba[dst - width * 4 - 4] : 0;
				const prediction =
					filter === 0
						? 0
						: filter === 1
							? left
							: filter === 2
								? up
								: filter === 3
									? (left + up) >> 1
									: paeth(left, up, corner);
				rgba[dst++] = rows[src++] + prediction;
			}
			if (channels === 3) rgba[dst++] = 255;
		}
	}
	return { width, height, rgba };
}
export async function cleanImage(
	file: File,
	portrait: boolean,
	decoder?: ImageDecoder,
) {
	check(
		file.size >= 45 && file.size <= 5 * 1024 * 1024,
		"Choose an image up to 5 MiB",
	);
	const bytes = new Uint8Array(await file.arrayBuffer());
	const mime = file.type;
	let image: Awaited<ReturnType<ImageDecoder>>;
	try {
		if (mime === "image/png" && signature.every((v, i) => v === bytes[i]))
			image = await decode(bytes);
		else {
			check(
				(mime === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216) ||
					(mime === "image/webp" &&
						String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"),
				"Image format does not match",
			);
			if (!decoder)
				throw new ArticleError(
					"codec",
					"JPEG and WebP decoding unavailable. Choose a PNG.",
				);
			image = await decoder(bytes, mime);
		}
	} catch (e) {
		if (e instanceof ArticleError) throw e;
		throw new ArticleError("invalid", "Cannot decode image");
	}
	const { width, height, rgba } = image;
	dimensions(width, height);
	check(rgba.length === width * height * 4, "Invalid pixels");
	const side = Math.min(width, height),
		w = portrait ? 128 : width,
		h = portrait ? 128 : height;
	const rows = new Uint8Array((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) {
		const row = y * (w * 4 + 1) + 1;
		if (!portrait) {
			rows.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), row);
			continue;
		}
		for (let x = 0; x < w; x++) {
			const start =
				(Math.floor((height - side) / 2 + (y * side) / h) * width +
					Math.floor((width - side) / 2 + (x * side) / w)) *
				4;
			rows.set(rgba.subarray(start, start + 4), row + x * 4);
		}
	}
	const header = new Uint8Array(13),
		view = new DataView(header.buffer);
	view.setUint32(0, w);
	view.setUint32(4, h);
	header.set([8, 6], 8);
	const compressed = await new Response(
		new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate")),
	).arrayBuffer();
	return new Blob([
		new Uint8Array(signature),
		chunk("IHDR", header),
		chunk("IDAT", new Uint8Array(compressed)),
		chunk("IEND", new Uint8Array()),
	]).arrayBuffer();
}
