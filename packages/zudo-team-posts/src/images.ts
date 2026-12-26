import { check, ArticleError } from "./content.js";
import { cleanJpeg } from "./jpeg.js";
const signature = [137, 80, 78, 71, 13, 10, 26, 10];
export type ImageDecoder = (
	bytes: Uint8Array,
	mime: "image/jpeg" | "image/webp",
) => Promise<{ width: number; height: number; rgba: Uint8Array }>;
type Picture = Awaited<ReturnType<ImageDecoder>>;
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
	for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
	return n;
});
function crc(bytes: Uint8Array) {
	let n = -1;
	for (const byte of bytes) n = (n >>> 8) ^ crcTable[(n ^ byte) & 255];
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
/** What a PNG filter expects from the values to the left, above and between them. */
function predict(filter: number, left: number, up: number, corner: number) {
	switch (filter) {
		case 1:
			return left;
		case 2:
			return up;
		case 3:
			return (left + up) >> 1;
		case 4:
			return paeth(left, up, corner);
	}
	return 0;
}
/** Hands every row of PNG data to `use`, without its filter and only for that call. */
async function readRows(
	data: ReadableStream<Uint8Array>,
	{ width, height, channels }: { width: number; height: number; channels: number },
	use: (row: Uint8Array, y: number) => void,
) {
	// The first byte of a row names its filter.
	let row = new Uint8Array(width * channels + 1),
		above = new Uint8Array(row.length);
	const reader = data
		.pipeThrough(new DecompressionStream("deflate") as TransformStream<Uint8Array, Uint8Array>)
		.getReader();
	let y = 0,
		filled = 0;
	try {
		// Some programs write more rows than that. Browsers leave them out too.
		while (y < height) {
			const { done, value } = await reader.read();
			if (done) break;
			for (let at = 0; at < value.length && y < height; ) {
				const part = value.subarray(at, at + row.length - filled);
				row.set(part, filled);
				at += part.length;
				filled += part.length;
				if (filled < row.length) break;
				const filter = row[0];
				check(filter <= 4, "Unknown PNG filter");
				if (filter)
					for (let i = 1; i < row.length; i++) {
						const inside = i > channels;
						row[i] += predict(
							filter,
							inside ? row[i - channels] : 0,
							above[i],
							inside ? above[i - channels] : 0,
						);
					}
				use(row.subarray(1), y++);
				[row, above] = [above, row];
				filled = 0;
			}
		}
	} finally {
		await reader.cancel().catch(() => {});
	}
	check(y === height && !filled, "Incomplete PNG");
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
		const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
		// Nothing is kept of the optional chunks, which start with a small letter.
		check(
			last + 4 <= bytes.length &&
				(/^[a-z]/.test(type) ||
					crc(bytes.subarray(pos + 4, last)) === view.getUint32(last)),
			"Invalid PNG checksum",
		);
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
	const rgba = new Uint8Array(width * height * 4);
	await readRows(
		new Blob(parts).stream(),
		{ width, height, channels },
		(row, y) => {
			let to = y * width * 4;
			if (channels === 4) rgba.set(row, to);
			else
				for (let i = 0; i < row.length; ) {
					rgba[to++] = row[i++];
					rgba[to++] = row[i++];
					rgba[to++] = row[i++];
					rgba[to++] = 255;
				}
		},
	);
	return { width, height, rgba };
}
const deflate = async (rows: Uint8Array<ArrayBuffer>) =>
	new Uint8Array(
		await new Response(
			new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate")),
		).arrayBuffer(),
	);
/** The same rows, each with the filter that leaves the smallest numbers. */
function filtered(
	rows: Uint8Array<ArrayBuffer>,
	stride: number,
	channels: number,
) {
	const result = new Uint8Array(rows.length),
		attempt = new Uint8Array(stride);
	let above = new Uint8Array(stride);
	for (let start = 0; start < rows.length; start += stride) {
		const row = rows.subarray(start, start + stride);
		let least = Infinity;
		for (let filter = 0; filter <= 4; filter++) {
			attempt[0] = filter;
			let sum = 0;
			for (let i = 1; i < stride && sum < least; i++) {
				const inside = i > channels;
				const rest =
					(row[i] -
						predict(
							filter,
							inside ? row[i - channels] : 0,
							above[i],
							inside ? above[i - channels] : 0,
						)) &
					255;
				attempt[i] = rest;
				sum += rest < 128 ? rest : 256 - rest;
			}
			if (sum < least) {
				least = sum;
				result.set(attempt, start);
			}
		}
		above = row;
	}
	return result;
}
/** Writes exactly these pixels as a PNG with a single IDAT. */
async function encode({ width, height, rgba }: Picture) {
	let channels = 3;
	for (let i = 3; i < rgba.length && channels === 3; i += 4)
		if (rgba[i] !== 255) channels = 4;
	const stride = width * channels + 1;
	const rows = new Uint8Array(stride * height);
	for (let y = 0, from = 0; y < height; y++)
		for (let to = y * stride + 1; to < (y + 1) * stride; from += 4 - channels)
			for (let k = 0; k < channels; k++) rows[to++] = rgba[from++];
	const header = new Uint8Array(13),
		view = new DataView(header.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	header.set([8, channels === 3 ? 2 : 6], 8);
	// Filters make photos much smaller, and flat screenshots a little larger.
	const plain = await deflate(rows),
		other = await deflate(filtered(rows, stride, channels));
	return new Blob([
		new Uint8Array(signature),
		chunk("IHDR", header),
		chunk("IDAT", other.length < plain.length ? other : plain),
		chunk("IEND", new Uint8Array()),
	]).arrayBuffer();
}
/** Lists show pictures up to 96 pixels wide, fine screens with two dots for each. */
const smallSide = 192;
/** Averages the rows of a picture into one whose longer side is `longest` at most. */
function shrinker(width: number, height: number, longest = smallSide) {
	const scale = Math.min(1, longest / Math.max(width, height));
	const w = Math.max(1, Math.round(width * scale)),
		h = Math.max(1, Math.round(height * scale));
	/** The new place of each old one, and how much of it belongs there. The rest goes to the next. */
	const places = (from: number, to: number) => {
		const place = new Uint32Array(from),
			share = new Float64Array(from);
		for (let i = 0; i < from; i++) {
			place[i] = Math.floor((i * to) / from);
			share[i] = Math.min(1, ((place[i] + 1) * from - i * to) / to);
		}
		return { place, share };
	};
	const across = places(width, w),
		down = places(height, h);
	const line = new Float64Array(w * 4 + 4),
		sums = new Float64Array(w * (h + 1) * 4);
	return {
		add(row: Uint8Array, y: number) {
			const channels = row.length / width;
			line.fill(0);
			for (let x = 0, i = 0; x < width; x++, i += channels) {
				const alpha = channels === 4 ? row[i + 3] : 255,
					to = across.place[x] * 4,
					here = alpha * across.share[x],
					next = alpha - here;
				line[to] += row[i] * here;
				line[to + 1] += row[i + 1] * here;
				line[to + 2] += row[i + 2] * here;
				line[to + 3] += here;
				if (!next) continue;
				line[to + 4] += row[i] * next;
				line[to + 5] += row[i + 1] * next;
				line[to + 6] += row[i + 2] * next;
				line[to + 7] += next;
			}
			const share = down.share[y];
			for (let i = 0, to = down.place[y] * w * 4; i < w * 4; i++, to++) {
				sums[to] += line[i] * share;
				sums[to + w * 4] += line[i] * (1 - share);
			}
		},
		picture(): Picture {
			const rgba = new Uint8Array(w * h * 4),
				area = (width / w) * (height / h);
			for (let i = 0; i < rgba.length; i += 4) {
				const alpha = sums[i + 3];
				for (let k = 0; k < 3 && alpha; k++)
					rgba[i + k] = Math.round(sums[i + k] / alpha);
				rgba[i + 3] = Math.round(alpha / area);
			}
			return { width: w, height: h, rgba };
		},
	};
}
/**
 * Makes the small copy of a picture that `cleanImage` stored; `read` opens a
 * part of its file. It never holds all pixels, because a page can ask for many
 * pictures from before there were small copies at the same time.
 */
export async function smallCopy(
	read: (offset: number, length: number) => Promise<ReadableStream<Uint8Array>>,
) {
	// The signature, the header, and the length and name of the only IDAT.
	const start = 41;
	const head = new DataView(
		await new Response(await read(0, start)).arrayBuffer(),
	);
	const width = head.getUint32(16),
		height = head.getUint32(20),
		channels = head.getUint8(25) === 6 ? 4 : 3;
	const small = shrinker(width, height);
	await readRows(
		await read(start, head.getUint32(start - 8)),
		{ width, height, channels },
		small.add,
	);
	return encode(small.picture());
}
interface Clean {
	mime: string;
	data: ArrayBuffer;
	small?: ArrayBuffer;
}
async function cleanPhoto(bytes: Uint8Array<ArrayBuffer>, copy: Blob) {
	const photo = await cleanJpeg(bytes),
		small = await cleanJpeg(new Uint8Array(await copy.arrayBuffer()));
	dimensions(photo.width, photo.height);
	check(
		Math.max(small.width, small.height) <= smallSide,
		`Use a small copy up to ${smallSide} pixels wide and high`,
	);
	return { mime: "image/jpeg", data: photo.data, small: small.data };
}
/**
 * The picture as it is stored, without anything but its pixels, and its small
 * copy. A Worker can't decode a JPEG, so it stays one if `copy` comes with it.
 */
export async function cleanImage(
	file: File,
	portrait: boolean,
	decoder?: ImageDecoder,
	copy?: Blob,
): Promise<Clean> {
	check(
		file.size >= 45 && file.size <= 5 * 1024 * 1024,
		"Choose an image up to 5 MiB",
	);
	const bytes = new Uint8Array(await file.arrayBuffer());
	const mime = file.type;
	if (mime === "image/jpeg" && !portrait && copy) return cleanPhoto(bytes, copy);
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
	if (!portrait) {
		const small = shrinker(width, height);
		for (let y = 0; y < height; y++)
			small.add(rgba.subarray(y * width * 4, (y + 1) * width * 4), y);
		return {
			mime: "image/png",
			data: await encode(image),
			small: await encode(small.picture()),
		};
	}
	const side = Math.min(width, height),
		left = Math.floor((width - side) / 2),
		top = Math.floor((height - side) / 2);
	const square = shrinker(side, side, 128);
	for (let y = 0; y < side; y++) {
		const start = ((top + y) * width + left) * 4;
		square.add(rgba.subarray(start, start + side * 4), y);
	}
	return { mime: "image/png", data: await encode(square.picture()) };
}
