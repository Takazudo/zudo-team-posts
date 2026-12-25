/** Runs in the head of every page, for people who double-click buttons. */
export const clickCode: string = String.raw`// The second click must not press what the first one uncovered: a button of
	// the dialog that it opened, such as "Delete", or the page under one that it closed.
	let last = {};
	addEventListener("click", (event) => {
		const { clientX: x, clientY: y, timeStamp: at } = event;
		const dialog = event.target.closest("dialog");
		if (event.detail && dialog !== last.dialog && at - last.at < 500 && Math.hypot(x - last.x, y - last.y) < 20) {
			event.preventDefault();
			event.stopImmediatePropagation();
		} else last = { dialog, x, y, at };
	}, true);
	// Nor send the same again: the site refuses a code that was just used.
	let sent = [];
	addEventListener("submit", (event) => {
		const { target: form, submitter, timeStamp: at } = event;
		if (event.defaultPrevented || form.method !== "post") return;
		const now = [form, submitter, String(new URLSearchParams(new FormData(form)))];
		if (at - sent.at < 5000 && now.every((part, i) => part === sent[i])) event.preventDefault();
		else sent = Object.assign(now, { at });
	});
	const forget = () => (sent = []);
	// Back can show this page again as it was.
	addEventListener("pageshow", forget);
	// Somebody stopped, or chose to stay.
	globalThis.navigation?.addEventListener("navigateerror", forget);`;
