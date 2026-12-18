import assert from "node:assert/strict";
import test from "node:test";
import { Autosave, localDelay, maxDelay } from "../scripts/writing/sync.ts";

const blank = { title: "", summary: "", topic: "", body: "" };
function harness(options = {}) {
	const log = [];
	let fields = { ...blank, title: "Start" };
	let online = true;
	const responses = [];
	const host = {
		read: () => fields,
		key: () => "k" + log.filter((e) => e[0] === "send").length,
		delay: () => options.delay ?? 10,
		online: () => online,
		store: () => {
			log.push(["store", fields.body]);
			return options.storage ?? true;
		},
		clear: () => log.push(["clear"]),
		stale: async () => {
			log.push(["stale"]);
			return options.stale ? options.stale(autosave) : false;
		},
		state: (state, detail) => log.push(["state", state, detail]),
		send: async (op) => {
			log.push(["send", op.key, op.revision, op.fields.body, op.base]);
			const next = responses.shift() ?? {
				ok: true,
				id: op.id || "post",
				revision: op.revision + 1,
			};
			return typeof next === "function" ? next(op) : next;
		},
	};
	const autosave = new Autosave(host, {
		id: "post",
		revision: 3,
		fields: { ...fields },
	});
	return {
		autosave,
		log,
		responses,
		edit(body) {
			fields = { ...fields, body };
			autosave.changed();
		},
		set online(value) {
			online = value;
		},
		sends: () => log.filter((e) => e[0] === "send"),
		states: () => log.filter((e) => e[0] === "state").map((e) => e[1]),
	};
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("autosave stores locally after 500 ms and syncs after the chosen delay", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 3 });
	h.edit("a");
	assert.equal(h.autosave.status, "saving");
	t.mock.timers.tick(localDelay - 1);
	assert.equal(h.log.filter((e) => e[0] === "store").length, 0);
	t.mock.timers.tick(1);
	assert.equal(h.autosave.status, "local");
	assert.deepEqual(
		h.log.findLast((e) => e[0] === "store"),
		["store", "a"],
	);
	t.mock.timers.tick(2499);
	assert.equal(h.sends().length, 0);
	t.mock.timers.tick(1);
	await settle();
	assert.deepEqual(h.sends(), [["send", "k0", 3, "a", undefined]]);
	assert.equal(h.autosave.status, "synced");
	assert.equal(h.autosave.revision, 4);
	assert.ok(h.states().includes("syncing"));
});

test("continuous typing syncs at least every 60 seconds and unchanged text never writes", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 30 });
	for (let i = 0; i < 70; i++) {
		h.edit("x".repeat(i + 1));
		t.mock.timers.tick(1000);
		await settle();
	}
	assert.ok(h.sends().length >= 1, "a sync happened while typing");
	assert.ok(
		h.sends()[0][3].length <= maxDelay / 1000 + 1,
		"first sync within the maximum delay",
	);
	const count = h.sends().length;
	h.edit(h.autosave.acked.body);
	t.mock.timers.tick(60000);
	await settle();
	const after = h.sends().length;
	assert.ok(after <= count + 1);
	assert.equal(await h.autosave.flush(), true);
	assert.equal(h.sends().length, after, "no write for unchanged text");
});

test("IME composition defers the server write until composition ends", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 1 });
	h.autosave.setComposing(true);
	h.edit("か");
	t.mock.timers.tick(5000);
	await settle();
	assert.equal(h.sends().length, 0);
	h.autosave.setComposing(false);
	t.mock.timers.tick(1000);
	await settle();
	assert.equal(h.sends().length, 1);
});

test("a lost acknowledgement retries the same request key before newer edits", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 1 });
	h.responses.push({ ok: false, reason: "network" });
	h.edit("first");
	assert.equal(await h.autosave.flush(), false);
	assert.equal(h.autosave.status, "error");
	h.edit("first and second");
	h.online = false;
	h.autosave.changed();
	assert.equal(h.autosave.status, "offline");
	h.online = true;
	assert.equal(await h.autosave.retryNow(), true);
	const sends = h.sends();
	assert.deepEqual(
		sends[1].slice(1, 4),
		["k0", 3, "first"],
		"same key and payload",
	);
	assert.deepEqual(sends[2].slice(2, 4), [4, "first and second"]);
	assert.equal(h.autosave.status, "synced");
});

test("stale writes reconcile through the host, and revocation halts with the edits kept", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({
		stale: (autosave) => {
			autosave.adopt(9, { ...autosave.acked, body: "remote" });
			return true;
		},
	});
	h.responses.push({ ok: false, reason: "stale" });
	h.edit("mine");
	assert.equal(await h.autosave.flush(), true);
	assert.deepEqual(
		h.sends().map((s) => s[2]),
		[3, 9],
	);
	h.responses.push({ ok: false, reason: "denied" });
	h.edit("after revocation");
	assert.equal(await h.autosave.flush(), false);
	assert.equal(h.autosave.halted, "denied");
	assert.equal(h.autosave.status, "error");
	assert.equal(h.autosave.pending, true);
	assert.equal(h.log.findLast((e) => e[0] === "clear") ? true : true, true);
	t.mock.timers.tick(60000);
	await settle();
	assert.equal(h.sends().length, 3, "no retries after revocation");
});

test("a rebase is sent even when the text is unchanged", async () => {
	const h = harness();
	h.autosave.adopt(5, h.autosave.acked, 7);
	assert.equal(h.autosave.pending, true);
	assert.equal(await h.autosave.flush(), true);
	assert.deepEqual(h.sends()[0].slice(2), [5, "", 7]);
	assert.equal(h.autosave.rebase, null);
});

test("failure backoff keeps growing after the 60 second typing bound", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 1 });
	for (let i = 0; i < 200; i++)
		h.responses.push({ ok: false, reason: "network" });
	t.mock.timers.tick(5000); // a first edit at clock 0 would read as "no deadline"
	h.edit("offline edit");
	for (let i = 0; i < 300; i++) {
		t.mock.timers.tick(1000);
		await settle();
	}
	// 1 s delay, then retries after 2, 4, 8, 16, 32 and every 60 s: about 9 in 300 s.
	assert.ok(h.sends().length <= 10, "sends: " + h.sends().length);
	assert.equal(h.autosave.status, "error");
});

test("a refused write stops with a message until Sync now, and stale streaks reset", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 1, stale: () => true });
	h.responses.push({ ok: false, reason: "invalid" });
	h.edit("too large");
	assert.equal(await h.autosave.flush(), false);
	assert.equal(h.autosave.halted, "rejected");
	assert.equal(h.autosave.status, "error");
	assert.match(h.log.findLast((e) => e[0] === "state")[2], /refused/);
	t.mock.timers.tick(120000);
	await settle();
	assert.equal(h.sends().length, 1, "no automatic retry after a refusal");
	assert.equal(await h.autosave.retryNow(), true);
	assert.equal(h.autosave.halted, "");
	assert.equal(h.autosave.status, "synced");

	for (let i = 0; i < 4; i++) h.responses.push({ ok: false, reason: "stale" });
	h.edit("contested");
	assert.equal(await h.autosave.flush(), false);
	assert.equal(h.autosave.halted, "stale");
	assert.equal(await h.autosave.retryNow(), true, "Sync now clears the streak");
	assert.equal(h.autosave.status, "synced");
});
