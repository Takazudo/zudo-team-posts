// Runs in Chromium. Paint computed solid backgrounds from the page to the field
// so transparent layers and CSS color spaces resolve to composited sRGB.
export function placeholderContrast(field) {
	const ctx = document
		.createElement("canvas")
		.getContext("2d", { willReadFrequently: true });
	function paint(color) {
		ctx.fillStyle = color;
		ctx.fillRect(0, 0, 1, 1);
	}
	function luminance() {
		const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (byte) => {
			const v = byte / 255;
			return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	}
	const layers = [];
	for (let el = field; el; el = el.parentElement)
		layers.unshift(getComputedStyle(el).backgroundColor);
	paint("white");
	for (const color of layers) paint(color);
	const background = luminance();
	const hint = getComputedStyle(field, "::placeholder");
	ctx.globalAlpha = Number(hint.opacity);
	paint(hint.color);
	const ink = luminance();
	return (
		(Math.max(background, ink) + 0.05) / (Math.min(background, ink) + 0.05)
	);
}
