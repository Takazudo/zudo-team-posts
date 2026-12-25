/**
 * Turns a chosen picture into a PNG the server accepts. The editor imports this
 * module; the reader script embeds the same code (see scripts/writer.mjs).
 */
export const formats = "image/png,image/jpeg,image/webp";
export const hint =
	"PNG, JPEG or WebP up to 30 MiB. Large images are shrunk automatically.";

// The server's limits, from packages/zudo-team-posts/src/images.ts.
const maxPixels = 2_000_000;
const maxBytes = 5 * 1024 * 1024;
const maxChunks = 8192;
const maxInput = 30 * 1024 * 1024;

/** An error whose message tells the member what to do. */
export class PictureError extends Error {}
const unsupported = "Use a PNG, JPEG or WebP image.";
export const unreadable = "This image cannot be read. Choose another file.";

export type Picture = {
	file: File;
	/** The new size, when the picture had to be made smaller. */
	resized?: { width: number; height: number };
};

/** Whether a pasted or dropped file is meant as a picture, supported or not. */
export function pictured(file: File) {
	return (
		file.type.startsWith("image/") ||
		// Systems without a HEIC or AVIF association report no type.
		(!file.type &&
			/\.(avif|bmp|gif|hei[cf]|jpe?g|png|svg|tiff?|webp)$/i.test(file.name))
	);
}

/** Word and Excel add a picture of the text that was copied. There the text counts. */
export function written(data: DataTransfer) {
	const html = new DOMParser().parseFromString(data.getData("text/html"), "text/html");
	return !!data.getData("text/plain").trim() && !!html.body.textContent?.trim();
}

const text = (bytes: Uint8Array, from: number, to: number) =>
	String.fromCharCode(...bytes.subarray(from, to));

function sniff(bytes: Uint8Array) {
	if (text(bytes, 0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
	if (text(bytes, 0, 3) === "\xff\xd8\xff") return "image/jpeg";
	if (text(bytes, 0, 4) === "RIFF" && text(bytes, 8, 12) === "WEBP")
		return "image/webp";
}

/** Whether the server keeps this PNG as it is. Checksums are left to the server. */
function acceptable(bytes: Uint8Array) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
	if (
		bytes.length < 45 ||
		bytes.length > maxBytes ||
		view.getUint32(8) !== 13 ||
		text(bytes, 12, 16) !== "IHDR"
	)
		return false;
	const pixels = view.getUint32(16) * view.getUint32(20);
	const [depth, color, compression, filter, interlace] = bytes.subarray(24, 29);
	if (
		!pixels ||
		pixels > maxPixels ||
		depth !== 8 ||
		(color !== 2 && color !== 6) ||
		compression ||
		filter ||
		interlace
	)
		return false;
	let data = 0;
	for (let at = 33; at + 12 <= bytes.length; ) {
		const type = text(bytes, at + 4, at + 8);
		const next = at + 12 + view.getUint32(at);
		if (type === "IEND")
			return next === bytes.length && data > 0 && data <= maxChunks;
		if (type === "IDAT") data++;
		// The server refuses the first two and would drop the rotation in the last.
		else if (!/^[a-z]/.test(type) || /^(acTL|tRNS|eXIf)$/.test(type))
			return false;
		at = next;
	}
	return false;
}

/** The largest whole-pixel size with the same shape and at most `limit` pixels. */
export function fit(width: number, height: number, limit: number) {
	const scale = Math.min(1, Math.sqrt(limit / (width * height)));
	const side = (length: number) =>
		Math.min(limit, Math.max(1, Math.floor(length * scale)));
	return { width: side(width), height: side(height) };
}

async function draw(bitmap: ImageBitmap, width: number, height: number) {
	const canvas = document.createElement("canvas");
	try {
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext("2d");
		if (!context) throw Error("No canvas");
		context.imageSmoothingQuality = "high";
		context.drawImage(bitmap, 0, 0, width, height);
		const png = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, "image/png"),
		);
		if (png?.type !== "image/png") throw Error("No PNG");
		return png;
	} finally {
		// Safari keeps the pixels until the canvas is empty.
		canvas.width = canvas.height = 0;
	}
}

async function convert(file: File): Promise<Picture> {
	const type = sniff(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
	if (!type) throw new PictureError(file.type ? unreadable : unsupported);
	if (
		type === "image/png" &&
		file.size <= maxBytes &&
		acceptable(new Uint8Array(await file.arrayBuffer()))
	)
		return {
			file: file.type === type ? file : new File([file], file.name, { type }),
		};
	const bitmap = await createImageBitmap(file.slice(0, file.size, type));
	try {
		let size = fit(bitmap.width, bitmap.height, maxPixels);
		for (let attempt = 0; attempt < 5; attempt++) {
			const png = await draw(bitmap, size.width, size.height);
			if (png.size <= maxBytes)
				return {
					file: new File([png], file.name, { type: png.type }),
					resized:
						size.width < bitmap.width || size.height < bitmap.height
							? size
							: undefined,
				};
			size = fit(
				bitmap.width,
				bitmap.height,
				size.width * size.height * Math.min(0.9, (maxBytes / png.size) * 0.95),
			);
		}
	} finally {
		bitmap.close();
	}
	throw new PictureError("This image is too detailed. Choose a smaller one.");
}

export async function prepare(file: File): Promise<Picture> {
	if (file.type && !formats.split(",").includes(file.type))
		throw new PictureError(unsupported);
	if (file.size > maxInput)
		throw new PictureError("Choose an image up to 30 MiB.");
	try {
		return await convert(file);
	} catch (error) {
		throw error instanceof PictureError ? error : new PictureError(unreadable);
	}
}
