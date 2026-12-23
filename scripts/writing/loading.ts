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
		clearTimeout(timer);
		if (cover.hidden) timer = window.setTimeout(show, delay);
	});
	document.addEventListener("zfb:navigation-aborted", () => {
		// Without an aborted signal the router is loading the page normally:
		// keep the cover until this document is left.
		const ended = owner;
		if (!ended?.aborted) return;
		// A newer navigation starts in this same task and takes the cover over.
		queueMicrotask(() => {
			if (owner === ended) finish();
		});
	});
	document.addEventListener("zfb:after-swap", finish);
	// The browser can restore this document from its cache with the cover still up.
	addEventListener("pageshow", finish);
}
