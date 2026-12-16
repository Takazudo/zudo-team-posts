// Fixed text only. The response policy is derived from exactly these UTF-8 bytes.
// A plain TypeScript build also serves consumers that pack without running scripts.
export const script: string = String.raw`// The Worker hashes these exact bytes. No account data or user strings are embedded.
(() => {
	const feed = document.querySelector("[data-reader] .posts");
	if (!feed) return;
	const more = document.querySelector("[data-more]");
	const status = document.querySelector("[data-progress]");
	const automatic = document.querySelector("[data-auto]");
	const url = new URL(location.href);
	const key = "team-posts:" + feed.closest("[data-reader]").dataset.reader;
	try {
		automatic.checked = localStorage.getItem(key + ":auto") !== "off";
		const sort = localStorage.getItem(key + ":sort");
		if (url.searchParams.has("sort"))
			localStorage.setItem(
				key + ":sort",
				url.searchParams.get("sort") === "oldest" ? "oldest" : "latest",
			);
		else if (sort === "oldest" && !url.searchParams.has("cursor")) {
			url.searchParams.set("sort", "oldest");
			location.replace(url);
			return;
		}
	} catch {
		/* Device preferences are optional. */
	}
	automatic.parentElement.hidden = false;
	let observer;
	let loading = false;
	let failed = false;
	let pages = 1;
	const remember = () => history.replaceState({ pages, y: scrollY }, "");
	window.addEventListener("pagehide", remember);
	document.addEventListener("click", (event) => {
		if (event.target.closest("a")) remember();
	});
	function watch() {
		observer?.disconnect();
		if (
			!failed &&
			automatic.checked &&
			more &&
			!more.hidden &&
			"IntersectionObserver" in window
		) {
			observer = new IntersectionObserver(
				(entries) => {
					if (entries.some((item) => item.isIntersecting)) append();
				},
				{ rootMargin: "120px" },
			);
			observer.observe(more);
		}
	}
	automatic.addEventListener("change", () => {
		failed = false;
		try {
			localStorage.setItem(key + ":auto", automatic.checked ? "on" : "off");
		} catch {}
		watch();
	});
	async function append() {
		if (loading || !more || more.hidden) return false;
		loading = true;
		observer?.disconnect();
		status.textContent = "Loading…";
		try {
			const next = more.href;
			const response = await fetch(next, {
				mode: "same-origin",
				redirect: "error",
				cache: "no-store",
			});
			if (
				!response.ok ||
				response.url !== next ||
				!response.headers.get("content-type")?.startsWith("text/html")
			)
				throw Error();
			const doc = new DOMParser().parseFromString(
				await response.text(),
				"text/html",
			);
			const batch = doc.querySelector("[data-reader] .posts");
			if (
				!batch ||
				batch.closest("[data-reader]").dataset.reader !==
					feed.closest("[data-reader]").dataset.reader
			)
				throw Error();
			const link = doc.querySelector("[data-more]");
			if (link && link.href === next) throw Error();
			const count = batch.children.length;
			feed.append(...batch.children);
			pages++;
			if (link) more.href = link.href;
			else more.hidden = true;
			status.textContent =
				count + " more posts loaded." + (link ? "" : " End of feed.");
			return true;
		} catch {
			failed = true;
			status.textContent =
				"Automatic loading stopped. Use Load more to continue.";
			return false;
		} finally {
			loading = false;
			watch();
		}
	}
	async function resume() {
		const saved = history.state;
		if (saved?.pages > 1) {
			while (pages < saved.pages && (await append())) {}
			scrollTo(0, saved.y);
		} else watch();
	}
	resume();
})();

for (const form of document.querySelectorAll("form[data-upload]")) {
	const field = form.querySelector("input[type=file]");
	const button = form.querySelector("button");
	const notice = form.querySelector("output");
	if (!window.createImageBitmap || !window.DataTransfer) continue;
	field.accept = "image/png,image/jpeg,image/webp";
	button.textContent = form.elements.companion ? "Set image" : "Upload image";
	notice.textContent =
		"PNG, JPEG or WebP · up to 5 MiB and 2 megapixels. JPEG and WebP convert locally to PNG.";
	form.addEventListener("submit", async (event) => {
		const file = field.files[0];
		if (!file || file.type === "image/png") return;
		event.preventDefault();
		if (button.disabled) return;
		button.disabled = field.disabled = true;
		let bitmap;
		try {
			if (file.size > 5 * 1024 * 1024) throw Error();
			const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
			if (
				!(
					(file.type === "image/jpeg" &&
						bytes[0] === 255 &&
						bytes[1] === 216 &&
						bytes[2] === 255) ||
					(file.type === "image/webp" &&
						String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
						String.fromCharCode(...bytes.slice(8)) === "WEBP")
				)
			)
				throw Error();
			bitmap = await createImageBitmap(file);
			if (bitmap.width * bitmap.height > 2000000) throw Error();
			const canvas = document.createElement("canvas");
			canvas.width = bitmap.width;
			canvas.height = bitmap.height;
			canvas.getContext("2d").drawImage(bitmap, 0, 0);
			const png = await new Promise((resolve) =>
				canvas.toBlob(resolve, "image/png"),
			);
			if (!png || png.size > 5 * 1024 * 1024) throw Error();
			const transfer = new DataTransfer();
			transfer.items.add(new File([png], "image.png", { type: "image/png" }));
			field.files = transfer.files;
			if (field.files[0]?.type !== "image/png") throw Error();
		} catch {
			notice.textContent =
				"Cannot convert this image. Choose a smaller image or an RGB PNG and try again.";
			return;
		} finally {
			bitmap?.close();
			button.disabled = field.disabled = false;
		}
		form.requestSubmit(button);
	});
}

const menu = document.querySelector("[data-menu]");
const drawer = document.querySelector("[data-drawer]");
const rail = document.querySelector("[data-reader] .rail");
if (menu && drawer?.showModal && rail) {
	menu.hidden = false;
	menu.addEventListener("click", () => {
		drawer.append(rail.querySelector("nav"));
		drawer.showModal();
	});
	drawer.addEventListener("close", () => {
		rail.append(drawer.querySelector("nav"));
		menu.focus();
	});
	matchMedia("(min-width:1024px)").addEventListener("change", (e) => {
		if (e.matches && drawer.open) drawer.close();
	});
}
`;
export async function integrity() {
	const hash = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(script),
	);
	return "sha256-" + btoa(String.fromCharCode(...new Uint8Array(hash)));
}
