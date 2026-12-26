/**
 * Turns a chosen picture into a file the server accepts: a photo into a JPEG,
 * everything else into a PNG. The editor imports this module; the reader script
 * embeds the same code (see scripts/writer.mjs).
 */
export const formats = "image/png,image/jpeg,image/webp";
export const hint =
	"PNG, JPEG or WebP up to 30 MiB. Large images are shrunk automatically.";

// The server's limits, from packages/zudo-team-posts/src/images.ts.
const maxPixels = 2_000_000;
const maxBytes = 5 * 1024 * 1024;
const maxChunks = 8192;
const maxSmall = 192;
const maxInput = 30 * 1024 * 1024;
/** Safari draws nothing on a larger canvas. */
const maxCanvas = 4096 * 4096;

// Measured with 20 photos and 6 screenshots (#234): as JPEG a photo is an eighth
// of its PNG or less, a plain screenshot more than a third. Text looks worse then.
const quality = 0.85;
const photoShare = 1 / 4;
/** A PNG up to this size loads at once, so it stays exact. */
const enough = 100_000;

/** An error whose message tells the member what to do. */
export class PictureError extends Error {}
const unsupported = "Use a PNG, JPEG or WebP image.";
export const unreadable = "This image cannot be read. Choose another file.";
const hidden =
	"Your browser blocks canvas image data, so this image cannot be converted. Allow it for this site, or choose a PNG up to 2 megapixels.";

export type Picture = {
	file: File;
	/**
	 * The small copy for lists, only of a JPEG. The server makes that of a PNG.
	 * In a form, Safari sends nothing of a Blob that is not a File.
	 */
	small?: File;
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

/** The names of the chunks of this PNG if the server takes it. Checksums are left to the server. */
function accepted(bytes: Uint8Array) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
	if (
		bytes.length < 45 ||
		bytes.length > maxBytes ||
		view.getUint32(8) !== 13 ||
		text(bytes, 12, 16) !== "IHDR"
	)
		return;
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
		return;
	let data = 0;
	const seen = new Set<string>();
	for (let at = 33; at + 12 <= bytes.length; ) {
		const type = text(bytes, at + 4, at + 8);
		const next = at + 12 + view.getUint32(at);
		if (type === "IEND")
			return next === bytes.length && next === at + 12 && data > 0 && data <= maxChunks
				? seen
				: undefined;
		seen.add(type);
		if (type === "IDAT") data++;
		// The server refuses the first two and would drop the rotation in the last.
		else if (!/^[a-z]/.test(type) || /^(acTL|tRNS|eXIf)$/.test(type)) return;
		at = next;
	}
}

/**
 * Whether the values of the pixels stand for other colors than usual, as in
 * pictures from Macs and design programs. The server stores the values alone.
 */
const profiled = (chunks: Set<string>) =>
	chunks.has("iCCP") ||
	chunks.has("cICP") ||
	// Next to "sRGB" it only repeats what that says.
	(chunks.has("gAMA") && !chunks.has("sRGB"));

/** The largest whole-pixel size with the same shape and at most `limit` pixels. */
export function fit(width: number, height: number, limit: number) {
	const scale = Math.min(1, Math.sqrt(limit / (width * height)));
	const side = (length: number) =>
		Math.min(limit, Math.max(1, Math.floor(length * scale)));
	return { width: side(width), height: side(height) };
}

/**
 * Firefox and Tor Browser can answer with noise instead of the picture, as a
 * protection against tracking. Others only change the values a little.
 */
function honest() {
	const context = document.createElement("canvas").getContext("2d");
	if (!context) return false;
	context.fillStyle = "rgb(30 144 255)";
	context.fillRect(0, 0, 8, 1);
	const { data } = context.getImageData(0, 0, 8, 1);
	return data.every(
		(value, i) => Math.abs(value - [30, 144, 255, 255][i % 4]) < 20,
	);
}

/**
 * Hands `use` a canvas with the picture in this size. A much larger one gets there
 * by halves, because some browsers skip pixels in one large step.
 */
async function drawn<Result>(
	source: ImageBitmap | HTMLCanvasElement,
	width: number,
	height: number,
	use: (
		canvas: HTMLCanvasElement,
		context: CanvasRenderingContext2D,
	) => Promise<Result>,
): Promise<Result> {
	if (source.width > width * 2 && width * height * 4 <= maxCanvas)
		return drawn(source, width * 2, height * 2, (half) => drawn(half, width, height, use));
	const canvas = document.createElement("canvas");
	try {
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext("2d");
		if (!context) throw Error("No canvas");
		context.imageSmoothingQuality = "high";
		context.drawImage(source, 0, 0, width, height);
		return await use(canvas, context);
	} finally {
		// Safari keeps the pixels until the canvas is empty.
		canvas.width = canvas.height = 0;
	}
}

async function encoded(canvas: HTMLCanvasElement, type: string) {
	const file = await new Promise<Blob | null>((resolve) =>
		canvas.toBlob(resolve, type, quality),
	);
	if (file?.type !== type) throw Error("No " + type);
	return file;
}

/** Whether anything shows through, apart from rounding errors at the edges. */
function clear(context: CanvasRenderingContext2D) {
	const { width, height } = context.canvas;
	const { data } = context.getImageData(0, 0, width, height);
	for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
	return false;
}

async function smallCopy(canvas: HTMLCanvasElement) {
	const scale = Math.min(1, maxSmall / Math.max(canvas.width, canvas.height));
	const side = (length: number) => Math.max(1, Math.round(length * scale));
	return drawn(
		canvas,
		side(canvas.width),
		side(canvas.height),
		async (small) =>
			new File([await encoded(small, "image/jpeg")], "small.jpg", { type: "image/jpeg" }),
	);
}

async function convert(file: File, photos: boolean): Promise<Picture> {
	const type = sniff(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
	if (!type) throw new PictureError(file.type ? unreadable : unsupported);
	const named = (data: Blob) => new File([data], file.name, { type: data.type });
	const chunks =
		type === "image/png" &&
		file.size <= maxBytes &&
		accepted(new Uint8Array(await file.arrayBuffer()));
	const ready =
		chunks &&
		!(profiled(chunks) && honest()) &&
		(file.type === type ? file : named(file.slice(0, file.size, type)));
	if (ready && (!photos || file.size <= enough || !honest()))
		return { file: ready };
	if (!honest()) throw new PictureError(hidden);
	let bitmap: ImageBitmap | undefined;
	/** A JPEG stays one. Others become one if they are opaque and much smaller so. */
	const encode = async (
		canvas: HTMLCanvasElement,
		context: CanvasRenderingContext2D,
	) => {
		const png =
			photos && type === "image/jpeg"
				? undefined
				: ready || (await encoded(canvas, "image/png"));
		if (png && (!photos || png.size <= enough)) return { data: png };
		const jpeg = await encoded(canvas, "image/jpeg");
		// The picture would have to shrink until its PNG is within the limit.
		const large = !png || png.size > maxBytes;
		if (png && ((!large && jpeg.size > png.size * photoShare) || clear(context)))
			return { data: png };
		return { data: jpeg, small: await smallCopy(canvas) };
	};
	try {
		bitmap = await createImageBitmap(file.slice(0, file.size, type));
		let size = fit(bitmap.width, bitmap.height, maxPixels);
		for (let attempt = 0; attempt < 5; attempt++) {
			const { data, small } = await drawn(
				bitmap,
				size.width,
				size.height,
				encode,
			);
			if (data.size <= maxBytes)
				return {
					file: data === ready ? ready : named(data),
					small,
					resized:
						size.width < bitmap.width || size.height < bitmap.height
							? size
							: undefined,
				};
			size = fit(
				bitmap.width,
				bitmap.height,
				size.width * size.height * Math.min(0.9, (maxBytes / data.size) * 0.95),
			);
		}
	} catch (error) {
		// A phone short of memory can still send the file that is fine as it is.
		if (ready) return { file: ready };
		throw error;
	} finally {
		bitmap?.close();
	}
	throw new PictureError("This image is too detailed. Choose a smaller one.");
}

/** `photos` allows a JPEG as the result. The icon of a companion has to be a PNG. */
export async function prepare(file: File, photos = true): Promise<Picture> {
	if (file.type && !formats.split(",").includes(file.type))
		throw new PictureError(unsupported);
	if (file.size > maxInput)
		throw new PictureError("Choose an image up to 30 MiB.");
	try {
		return await convert(file, photos);
	} catch (error) {
		throw error instanceof PictureError ? error : new PictureError(unreadable);
	}
}
