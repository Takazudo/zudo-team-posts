import { check } from "./content.js";

// The parts of a JPEG, by the names of its standard.
const SOI = 0xd8,
	EOI = 0xd9,
	SOS = 0xda,
	DQT = 0xdb,
	DHT = 0xc4,
	DRI = 0xdd,
	APP0 = 0xe0,
	APP14 = 0xee,
	APP15 = 0xef,
	COM = 0xfe;
/** Baseline, extended and progressive, all with Huffman codes. */
const frames = [0xc0, 0xc1, 0xc2];
/** Version 1.1, square dots, no preview. It also says that the colors are YCbCr. */
const jfif = [0xff, APP0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
// Encoders write about ten. A browser draws the whole picture again for each.
const maxScans = 100;
const damaged = "Cannot read this JPEG",
	other = "Use a JPEG with 8-bit gray or YCbCr colors";

/** Where the picture data that starts at `at` ends, which is at the next marker. */
function dataEnd(bytes: Uint8Array, at: number) {
	for (;;) {
		at = bytes.indexOf(0xff, at);
		const next = bytes[at + 1];
		check(at >= 0 && next !== undefined, damaged);
		// A zero follows a value of 255. RST0 to RST7 are part of the data.
		if (!next || (next >= 0xd0 && next <= 0xd7)) at += 2;
		else if (next === 0xff) at++;
		else return at;
	}
}

/**
 * Writes a JPEG anew with only what a browser needs to draw it, so without the
 * place, the camera, previews, comments and anything after its end. A Worker
 * can't decode the picture, so this checks how it is put together, not its data.
 */
export async function cleanJpeg(bytes: Uint8Array<ArrayBuffer>) {
	check(bytes[0] === 0xff && bytes[1] === SOI, damaged);
	const parts = [new Uint8Array([0xff, SOI, ...jfif])];
	const seen = new Set<number>();
	let width = 0,
		height = 0,
		scans = 0,
		converted = true;
	for (let at = 2; ; ) {
		check(bytes[at] === 0xff, damaged);
		while (bytes[at] === 0xff) at++;
		const type = bytes[at++];
		if (type === EOI) break;
		let next = at + ((bytes[at] << 8) | bytes[at + 1]);
		const content = bytes.subarray(at + 2, next);
		check(at + 2 <= next && next <= bytes.length, damaged);
		if ((type >= APP0 && type <= APP15) || type === COM) {
			if (
				type === APP14 &&
				String.fromCharCode(...content.subarray(0, 5)) === "Adobe"
			)
				converted = content[11] === 1;
			at = next;
			continue;
		}
		if (frames.includes(type)) {
			check(!width, damaged);
			height = (content[1] << 8) | content[2];
			width = (content[3] << 8) | content[4];
			const colors = content[5];
			check(
				content[0] === 8 && (colors === 1 || (colors === 3 && converted)),
				other,
			);
			check(width && height && content.length === 6 + 3 * colors, damaged);
		} else if (type === SOS) {
			check(width && seen.has(DQT) && seen.has(DHT), damaged);
			check(++scans <= maxScans, "This JPEG has too many scans");
			next = dataEnd(bytes, next);
		} else check([DQT, DHT, DRI].includes(type), other);
		seen.add(type);
		parts.push(bytes.subarray(at - 2, next));
		at = next;
	}
	check(scans, damaged);
	parts.push(new Uint8Array([0xff, EOI]));
	return { width, height, data: await new Blob(parts).arrayBuffer() };
}
