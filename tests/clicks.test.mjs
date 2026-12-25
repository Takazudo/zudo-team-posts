import assert from "node:assert/strict";
import test from "node:test";
import { clickCode } from "../packages/zudo-team-posts/dist/clicks.js";

/** Runs the script and returns a function that tells it about an event: true when it stopped it. */
function page() {
	const listeners = {};
	const listen = (type, listener) => {
		listeners[type] = listener;
	};
	const entries = function ({ fields = {} }) {
		return Object.entries(fields);
	};
	new Function("addEventListener", "FormData", "globalThis", clickCode)(
		listen,
		entries,
		{ navigation: { addEventListener: listen } },
	);
	return (type, event = {}) => {
		let stopped = false;
		listeners[type]({
			preventDefault: () => (stopped = true),
			stopImmediatePropagation() {},
			...event,
		});
		return stopped;
	};
}

test("a second click doesn't press what the first one uncovered", () => {
	const dialog = {};
	const within = (found) => ({ target: { closest: () => found } });
	const click = (send, timeStamp, found, more) =>
		send("click", { ...within(found), detail: 1, clientX: 100, clientY: 100, timeStamp, ...more });

	const send = page();
	assert.equal(click(send, 1000, null), false);
	assert.equal(click(send, 1200, dialog, { clientX: 110, clientY: 95 }), true);
	assert.equal(click(send, 1400, dialog), true, "a third click");
	assert.equal(click(send, 1500, dialog), false, "half a second later");
	assert.equal(click(send, 1510, dialog), false, "a second click in the same dialog");

	for (const [what, more] of [
		["another place", { clientX: 130 }],
		["the keyboard", { detail: 0 }],
	]) {
		const other = page();
		click(other, 1000, null);
		assert.equal(click(other, 1100, dialog, more), false, what);
	}

	// The page under the button that closed the dialog.
	assert.equal(click(send, 1600, null), true);
	assert.equal(click(send, 1700, null, { clientY: 300 }), false);
});

test("a form is not sent twice by a second click", () => {
	const send = page();
	const form = { method: "post", fields: { code: "1" } },
		[save, preview] = [{}, {}];
	const submit = (timeStamp, more) =>
		send("submit", { target: form, submitter: save, defaultPrevented: false, timeStamp, ...more });

	assert.equal(submit(1000), false);
	assert.equal(submit(1200), true);
	assert.equal(submit(5900), true);
	assert.equal(submit(6000), false, "the first request may be lost");
	assert.equal(submit(6100, { submitter: preview }), false, "another button");
	assert.equal(submit(6200, { submitter: preview, target: { ...form } }), false, "another form");

	assert.equal(submit(10_000), false);
	form.fields.code = "2";
	assert.equal(submit(10_100), false, "a corrected code");
	assert.equal(submit(10_200), true);
	send("pageshow");
	assert.equal(submit(10_300), false, "after Back");
	send("navigateerror");
	assert.equal(submit(10_400), false, "after Stop");
	assert.equal(submit(10_500), true);

	// A search, and a form that a script sends.
	for (const more of [{ target: { method: "get" } }, { defaultPrevented: true }]) {
		const other = page();
		for (const timeStamp of [1000, 1100])
			assert.equal(
				other("submit", { target: form, submitter: save, timeStamp, ...more }),
				false,
			);
	}
});
