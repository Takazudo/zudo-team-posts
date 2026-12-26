const delay = 120;

/** A dark cover over the whole page while a slow page loads. */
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
	function show() {
		cover.hidden = false;
		cover.showPopover?.();
		text.textContent = "Loading…";
	}
	function finish() {
		clearTimeout(timer);
		owner = undefined;
		cover.hidden = true;
		text.textContent = "";
		// Closes the popover and follows a swapped body.
		document.body.append(cover);
	}
	document.addEventListener("zfb:before-preparation", (event) => {
		owner = (event as Event & { signal: AbortSignal }).signal;
		handed = false;
		clearTimeout(timer);
		// With unsynchronized work the browser asks first, and whoever stays needs the page.
		if (cover.hidden && !document.querySelector("[data-unsynced]"))
			timer = window.setTimeout(show, delay);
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
