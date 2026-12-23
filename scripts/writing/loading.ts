import { pending } from "./outlets.js";

const delay = 120;
// Room for the ring and its label.
const least = 140;

/** The visible box around the parts that will change, when it is large enough. */
function area(from: URL, to: URL) {
	const boxes = pending(from, to)
		.map((node) => node.getBoundingClientRect())
		.filter((box) => box.width && box.height);
	if (!boxes.length) return;
	const header = document.querySelector(".tp > header");
	const top = Math.max(
		header?.getBoundingClientRect().bottom ?? 0,
		Math.min(...boxes.map((box) => box.top)),
	);
	const left = Math.max(0, Math.min(...boxes.map((box) => box.left)));
	const right = Math.min(
		document.documentElement.clientWidth,
		Math.max(...boxes.map((box) => box.right)),
	);
	const bottom = Math.min(
		innerHeight,
		Math.max(top + least, ...boxes.map((box) => box.bottom)),
	);
	if (bottom - top < least) return;
	return { top, left, width: right - left, height: bottom - top };
}

/** A dark cover while a slow page loads, over the page or the part that changes. */
export function loading() {
	const cover = document.createElement("div");
	cover.className = "tp-loading";
	cover.hidden = true;
	cover.setAttribute("role", "status");
	// A manual popover sits in the top layer, above the open navigation dialog.
	cover.setAttribute("popover", "manual");
	const ring = document.createElement("i");
	ring.setAttribute("aria-hidden", "true");
	const text = document.createElement("span");
	cover.append(ring, text);
	document.body.append(cover);

	let owner: AbortSignal | undefined;
	let timer = 0;
	let handed = false;
	let going: { from: URL; to: URL } | undefined;
	function place() {
		cover.removeAttribute("style");
		const box = going && area(going.from, going.to);
		if (!box) return;
		cover.style.inset = "auto";
		for (const side of ["top", "left", "width", "height"] as const)
			cover.style[side] = box[side] + "px";
	}
	function show() {
		place();
		cover.hidden = false;
		cover.showPopover?.();
		text.textContent = "Loading…";
	}
	function finish() {
		clearTimeout(timer);
		owner = undefined;
		cover.hidden = true;
		cover.removeAttribute("style");
		text.textContent = "";
		// Closes the popover and follows a swapped body.
		document.body.append(cover);
	}
	document.addEventListener("zfb:before-preparation", (event) => {
		// The navigation script can still change the address, so it is read later.
		going = event as Event & { from: URL; to: URL };
		owner = (event as Event & { signal: AbortSignal }).signal;
		handed = false;
		clearTimeout(timer);
		if (cover.hidden) timer = window.setTimeout(show, delay);
		else queueMicrotask(place);
	});
	document.addEventListener("zfb:navigation-aborted", () => {
		// Without an aborted signal the router is loading the page normally:
		// keep the cover until this document is left.
		const ended = owner;
		if (!ended?.aborted) {
			handed = true;
			return;
		}
		// A newer navigation starts in this same task and takes the cover over.
		queueMicrotask(() => {
			if (owner === ended) finish();
		});
	});
	document.addEventListener("zfb:after-swap", finish);
	const follow = () => {
		if (!cover.hidden) place();
	};
	addEventListener("scroll", follow, { capture: true, passive: true });
	addEventListener("resize", follow);
	// The browser can restore this document from its cache with the cover still up.
	addEventListener("pageshow", (event) => {
		if (event.persisted) finish();
	});
	// The visitor can stop a normal load without leaving this page.
	const cancelled = () => {
		if (owner && !owner.aborted && handed) finish();
	};
	(
		window as Window & { navigation?: EventTarget }
	).navigation?.addEventListener("navigateerror", cancelled);
	addEventListener("keydown", (event) => {
		if (event.key === "Escape") cancelled();
	});
}
