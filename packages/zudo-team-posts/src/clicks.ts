/** Runs in the head of every page, for people who double-click buttons. */
export const clickCode: string = String.raw`// The second click must not press a button of the dialog that the first one opened, such as "Delete".
	let last = {};
	addEventListener("click", (event) => {
		const { clientX: x, clientY: y, timeStamp: at } = event;
		const dialog = event.target.closest("dialog");
		if (event.detail && dialog && dialog !== last.dialog && at - last.at < 500 && Math.hypot(x - last.x, y - last.y) < 20) {
			event.preventDefault();
			event.stopImmediatePropagation();
		} else last = { dialog, x, y, at };
	}, true);
	// Nor send a form again: the site refuses a code that was just used.
	let sent = {};
	addEventListener("submit", (event) => {
		const { target: form, submitter: button, timeStamp: at } = event;
		if (event.defaultPrevented || form.method !== "post") return;
		if (form === sent.form && button === sent.button && at - sent.at < 5000) event.preventDefault();
		else sent = { form, button, at };
	});
	// Back can show this page again as it was.
	addEventListener("pageshow", () => (sent = {}));`;
