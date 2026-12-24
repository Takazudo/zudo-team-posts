/*
 * Remembers the size of every picture that this tab has shown in an article. A
 * page that comes back keeps their places free, so that the reader returns to
 * the same line although the pictures load later.
 */
const key = "team-posts:pictures";
const sizes = new Map<string, [number, number]>();
const pictures = (page: Document) =>
	page.querySelectorAll<HTMLImageElement>(".article-body img");
function measure() {
	for (const { src, naturalWidth, naturalHeight } of pictures(document))
		if (naturalWidth) sizes.set(src, [naturalWidth, naturalHeight]);
}
function reserve(page: Document) {
	for (const image of pictures(page)) {
		const size = sizes.get(image.src);
		if (size) [image.width, image.height] = size;
	}
}

try {
	for (const [src, size] of JSON.parse(sessionStorage.getItem(key) ?? "[]"))
		sizes.set(src, size);
} catch {
	/* Without storage this works until the next full load. */
}
reserve(document);
addEventListener("pagehide", () => {
	measure();
	try {
		sessionStorage.setItem(key, JSON.stringify([...sizes]));
	} catch {
		/* As above. */
	}
});
document.addEventListener("zfb:before-swap", (event) => {
	measure();
	reserve((event as Event & { newDocument: Document }).newDocument);
});
