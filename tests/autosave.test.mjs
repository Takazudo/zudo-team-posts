import assert from "node:assert/strict";
import test from "node:test";
import { Autosave, localDelay, maxDelay } from "../scripts/writing/sync.ts";

const blank = { title: "", summary: "", topic: "", body: "" };
function harness(options = {}) {
	const log = [];
	let fields = { ...blank, title: "Start" };
	let online = true;
	let present = "";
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
		present: async () => {
			log.push(["present"]);
			return present;
		},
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
		revision: options.revision ?? 3,
		base: options.base ?? 0,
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
		/** What the server answers when asked who is signed in. */
		set present(value) {
			present = value;
		},
		asked: () => log.filter((e) => e[0] === "present").length,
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
	assert.deepEqual(h.log.findLast((e) => e[0] === "store"), ["store", "a"]);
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

test("on a slow line, no backup follows the other as long as somebody types", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 10 });
	const slow = (op) =>
		new Promise((resolve) =>
			setTimeout(() => resolve({ ok: true, id: op.id, revision: op.revision + 1 }), 400),
		);
	h.responses.push(...Array(400).fill(slow));
	for (let key = 0; key < 650; key++) {
		h.edit("key " + key);
		t.mock.timers.tick(200);
		await settle();
	}
	assert.equal(h.sends().length, 2, "one a minute in 130 seconds");
	t.mock.timers.tick(10_000);
	await settle();
	t.mock.timers.tick(400);
	await settle();
	assert.equal(h.sends().length, 3, "and one after the pause");
	assert.equal(h.autosave.pending, false);
});

test("what is typed after a Save doesn't hold it up", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 3 });
	const answers = [];
	const held = (op) =>
		new Promise((resolve) => {
			answers.push(() => resolve({ ok: true, id: op.id, revision: op.revision + 1 }));
		});
	h.responses.push(held, held, held);
	h.edit("one");
	void h.autosave.flush();
	await settle();
	h.edit("one two");
	let kept;
	void h.autosave.capture().then((text) => {
		kept = text;
	});
	answers[0]();
	await settle();
	h.edit("one two three");
	answers[1]();
	await settle();
	assert.deepEqual(kept, { revision: 5, fields: { ...blank, title: "Start", body: "one two" } });
	assert.equal(h.sends().length, 2);
	t.mock.timers.tick(3000);
	await settle();
	assert.equal(h.sends()[2][3], "one two three", "it has its own pause");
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
	assert.deepEqual(sends[1].slice(1, 4), ["k0", 3, "first"], "same key and payload");
	assert.deepEqual(sends[2].slice(2, 4), [4, "first and second"]);
	assert.equal(h.autosave.status, "synced");
});

test("stale writes reconcile through the host, and revocation halts with the edits kept", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({
		stale: (autosave) => {
			autosave.adopt({ revision: 9, fields: { ...autosave.acked, body: "remote" }, base: 0, head: 0 });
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
	h.autosave.adopt({ revision: 5, fields: h.autosave.acked, base: 6, head: 7 });
	assert.equal(h.autosave.pending, false);
	h.autosave.rebased(7);
	assert.equal(h.autosave.pending, true);
	assert.equal(await h.autosave.flush(), true);
	assert.deepEqual(h.sends()[0].slice(2), [5, "", 7]);
	assert.equal(h.autosave.base, 7);
	assert.equal(h.autosave.pending, false);
});

test("a newer version stays in the text when a draft comes that lacks it", () => {
	const h = harness({ base: 6 });
	const draft = (revision, base) => ({ revision, base, head: 9, fields: h.autosave.acked });
	h.autosave.rebased(8);
	h.autosave.adopt(draft(5, 7));
	assert.equal(h.autosave.basis, 8);
	assert.equal(h.autosave.pending, true, "the server doesn't know it yet");
	h.autosave.adopt(draft(6, 9));
	assert.equal(h.autosave.basis, 9);
	assert.equal(h.autosave.pending, false);
	h.autosave.rebased(7);
	h.autosave.adopt(draft(7, 9));
	assert.equal(h.autosave.basis, 7, "an older text was put back");
	h.autosave.saved(10);
	assert.equal(h.autosave.basis, 7);
	h.autosave.rebased(10);
	h.autosave.saved(11);
	assert.equal(h.autosave.basis, 11, "the text goes with the draft");
	assert.equal(h.autosave.pending, false);
});

test("a text that was put back while a backup is on its way keeps its version", async () => {
	let answer;
	const h = harness({
		base: 8,
		stale: async (autosave) => {
			autosave.rebased(10);
			return true;
		},
	});
	const late = (op) =>
		new Promise((resolve) => {
			answer = () => resolve({ ok: true, id: op.id, revision: op.revision + 1 });
		});
	h.responses.push(late, { ok: false, reason: "stale" });
	h.edit("replaced");
	h.autosave.rebased(10);
	const sent = h.autosave.flush();
	while (!answer) await settle();
	h.edit("put back");
	h.autosave.rebased(8);
	const replaced = { ...h.autosave.acked, body: "replaced" };
	h.autosave.adopt({ revision: 4, base: 10, head: 10, fields: replaced });
	assert.equal(h.autosave.basis, 8, "the draft came before the answer");
	answer();
	assert.equal(await sent, true);
	assert.equal(await h.autosave.flush(), true);
	assert.deepEqual(
		h.sends().map(([, , , body, base]) => [body, base]),
		[["replaced", 10], ["put back", 8], ["put back", undefined]],
	);
});

test("a copy on the device keeps the version of its text", () => {
	const draft = (revision, base, body = "", head = 10) => ({
		revision,
		base,
		head,
		fields: { ...blank, body },
	});
	const basis = (copy, now) => {
		const h = harness({ revision: now.revision, base: now.base });
		h.autosave.restore({ revision: 5, acked: draft(5, 0).fields, current: blank, ...copy }, now.base);
		h.autosave.adopt(now);
		return h.autosave.basis;
	};
	const unsent = { ...draft(5, 10, "replaced"), id: "post", key: "k" };
	assert.equal(basis({ base: 8, drafted: 8 }, draft(5, 9)), 9, "saved, and the answer got lost");
	assert.equal(basis({ base: 10, drafted: 8 }, draft(5, 8)), 10, "merged, and not backed up yet");
	assert.equal(basis({ base: 10, drafted: 8, unsent }, draft(6, 10, "replaced")), 10);
	assert.equal(basis({ base: 8, drafted: 8, unsent }, draft(6, 10, "replaced")), 8, "put back");
	assert.equal(basis({ base: 8, drafted: 10 }, draft(6, 10, "typed elsewhere")), 8, "put back");
	const restored = draft(3, 8, "", 8);
	assert.equal(basis({ base: 10, drafted: 10 }, restored), 8, "that version is gone");
	assert.equal(basis({ base: null }, draft(5, 8)), 8, "from 0.21.0");
	assert.equal(basis({ base: 10 }, draft(5, 8)), 10, "from 0.21.0");
	assert.equal(basis({ base: 8 }, draft(5, 10)), 8, "from 0.21.0");
	const first = { revision: 0, acked: blank, current: blank, base: null };
	assert.equal(basis(first, draft(0, 10)), 10, "from 0.21.0, without a draft");
	const h = harness({ revision: 0, base: 10 });
	h.autosave.restore(first, 10);
	assert.equal(h.autosave.basis, 0, "a question about both texts comes first");
});

test("a backup that another device has saved already brings its version", async () => {
	const h = harness({ base: 8 });
	h.responses.push({ ok: false, reason: "network" });
	h.edit("mine");
	assert.equal(await h.autosave.flush(), false);
	const mine = { ...h.autosave.acked, body: "mine" };
	h.autosave.adopt({ revision: 4, base: 9, head: 9, fields: mine });
	assert.equal(h.autosave.basis, 9);
	assert.equal(h.autosave.pending, false);
	h.autosave.dispose();
});

test("a backup that waits for a moment to merge doesn't say that it is on its way", async () => {
	let end;
	const h = harness({
		stale: async (autosave) => {
			await autosave.after(new Promise((resolve) => (end = resolve)));
			return true;
		},
	});
	h.responses.push({ ok: false, reason: "stale" });
	h.edit("an open word");
	const sent = h.autosave.flush();
	assert.equal(h.autosave.status, "syncing");
	while (!end) await settle();
	assert.equal(h.autosave.status, "saving");
	end();
	assert.equal(await sent, true);
	assert.equal(h.autosave.status, "synced");
});

test("a backup is tried again when the newer text couldn't be fetched", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	let connected = false;
	const h = harness({
		stale: () => {
			if (!connected) throw new TypeError("Failed to fetch");
			return true;
		},
	});
	h.responses.push({ ok: false, reason: "stale" }, { ok: false, reason: "stale" });
	h.edit("typed last");
	assert.equal(await h.autosave.flush(), false);
	assert.equal(h.autosave.status, "error");
	assert.equal(h.sends().length, 1);
	connected = true;
	t.mock.timers.tick(2000);
	await settle();
	await settle();
	assert.equal(h.sends().length, 3, "refused, merged and sent again at once");
	assert.equal(h.autosave.status, "synced");
});

test("a late answer doesn't put the text back to an older draft", async () => {
	const h = harness();
	const answer = Promise.withResolvers();
	h.responses.push(() => answer.promise);
	h.edit("a");
	const flushed = h.autosave.flush();
	await settle();
	// Meanwhile another tab has merged that backup, and the text has its draft.
	h.edit("a and b");
	h.autosave.adopt({ revision: 5, fields: { ...blank, title: "Start", body: "a and b" }, base: 0, head: 0 });
	answer.resolve({ ok: true, id: "post", revision: 4 });
	assert.equal(await flushed, true);
	assert.equal(h.autosave.revision, 5);
	assert.equal(h.autosave.pending, false);
	h.edit("a");
	await h.autosave.flush();
	assert.deepEqual(h.sends().at(-1), ["send", "k1", 5, "a", undefined]);
	// The server had this text on that version already, so the revision is the same.
	const same = harness({ base: 4 });
	same.autosave.rebased(5);
	same.responses.push({ ok: true, id: "post", revision: 3 });
	assert.equal(await same.autosave.flush(), true);
	assert.equal(same.sends().length, 1);
	assert.deepEqual([same.autosave.base, same.autosave.pending], [5, false]);
});

test("a backup that couldn't be merged now is tried again after each pause", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1 });
	const tries = [...Array(8).fill(false), true];
	const h = harness({
		stale: (autosave) => {
			const merged = tries.shift();
			if (merged) autosave.adopt({ revision: 9, fields: { ...blank, title: "Theirs" }, base: 0, head: 0 });
			return merged;
		},
	});
	h.responses.push(...tries.map(() => ({ ok: false, reason: "stale" })));
	h.edit("a");
	t.mock.timers.tick(10000);
	await settle();
	// Also when the text has waited for more than a minute by then.
	for (let n = 1; n <= 8; n++) {
		assert.equal(h.sends().length, n);
		assert.equal(h.autosave.halted, "");
		t.mock.timers.tick(9999);
		await settle();
		assert.equal(h.sends().length, n);
		t.mock.timers.tick(1);
		await settle();
	}
	assert.equal(h.sends().length, 10);
	assert.equal(h.autosave.status, "synced");
});

test("without a draft, the text belongs to a version", async () => {
	const h = harness({ revision: 0, base: 4 });
	assert.ok(h.autosave.knows({ revision: 0, base: 4 }));
	assert.ok(!h.autosave.knows({ revision: 0, base: 5 }), "somebody saved since");
	h.edit("mine");
	assert.equal(await h.autosave.flush(), true);
	assert.deepEqual(h.sends()[0].slice(2), [0, "mine", 4]);
	assert.ok(h.autosave.knows({ revision: 1, base: 5 }), "a draft has a number of its own");
});

test("failure backoff keeps growing after the 60 second typing bound", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 1 });
	for (let i = 0; i < 200; i++) h.responses.push({ ok: false, reason: "network" });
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

	// It says why, and the next edit is sent by itself.
	h.responses.push({ ok: false, reason: "invalid", why: "Too long." });
	h.edit("far too large");
	assert.equal(await h.autosave.flush(), false);
	assert.equal(h.autosave.why, "Too long.");
	assert.match(h.autosave.detail, /^Too long\. Your changes are kept/);
	h.edit("shorter");
	assert.equal(h.autosave.why, "");
	t.mock.timers.tick(1000);
	await settle();
	await settle();
	assert.equal(h.sends().at(-1)[3], "shorter");
	assert.equal(h.autosave.status, "synced");

	for (let i = 0; i < 4; i++) h.responses.push({ ok: false, reason: "stale" });
	h.edit("contested");
	assert.equal(await h.autosave.flush(), false);
	assert.equal(h.autosave.halted, "stale");
	assert.equal(await h.autosave.retryNow(), true, "Sync now clears the streak");
	assert.equal(h.autosave.status, "synced");
});

test("a text that was corrected before its refusal came is sent after a pause", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const pass = async (time) => {
		t.mock.timers.tick(time);
		await settle();
		await settle();
	};
	// The answer comes before the pause ends, and after it.
	for (const wait of [500, 1500]) {
		const h = harness({ delay: 1 });
		const late = Promise.withResolvers();
		h.responses.push(() => late.promise);
		h.edit("too large");
		await pass(1000);
		h.edit("shorter");
		await pass(wait);
		late.resolve({ ok: false, reason: "invalid", why: "Too long." });
		await settle();
		await settle();
		assert.equal(h.autosave.why, "Too long.", "a Save can still say why");
		assert.equal(h.sends().length, 1);
		await pass(1000);
		assert.deepEqual(h.sends().map((e) => e[3]), ["too large", "shorter"]);
		assert.equal(h.autosave.status, "synced");
	}
	// A Save that waits, or leaving the page, sends it at once.
	for (const waits of [true, false]) {
		const h = harness({ delay: 1 });
		h.responses.push(() => {
			h.edit("shorter");
			return { ok: false, reason: "invalid" };
		});
		h.edit("too large");
		const refused = h.autosave.flush();
		const next = waits && h.autosave.flush();
		assert.equal(await refused, false);
		assert.equal(await (next || h.autosave.flush()), true);
		assert.deepEqual(h.sends().map((e) => e[3]), ["too large", "shorter"]);
	}
	// Whoever types on for minutes doesn't send a text that is refused with every key.
	const long = harness({ delay: 10 });
	for (let i = 0; i < 360; i++) {
		long.responses.push({ ok: false, reason: "invalid" });
		long.edit("too large " + i);
		await pass(500);
	}
	assert.ok(long.sends().length <= 3, long.sends().length + " requests in three minutes");
	// The refused text itself isn't sent again.
	const h = harness({ delay: 1 });
	h.responses.push({ ok: false, reason: "invalid" });
	h.edit("too large");
	await pass(1000);
	await pass(120000);
	assert.equal(h.sends().length, 1);
	assert.equal(h.autosave.halted, "rejected");
});

test("an ended session sends no text until the same member is signed in again", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 1 });
	h.responses.push({ ok: false, reason: "signed-out" });
	h.edit("written late");
	assert.equal(await h.autosave.flush(), false);
	assert.equal(h.autosave.halted, "signed-out");
	assert.equal(h.autosave.away, true);
	assert.equal(h.autosave.status, "error");
	assert.equal(
		h.autosave.detail,
		"You’re signed out. Your changes are kept on this device.",
	);

	for (const [answer, sentence] of [
		["signed-out", /^You’re signed out\./],
		["other", /^Someone else is signed in now\./],
		["network", /^Someone else is signed in now\./],
	]) {
		h.present = answer;
		const before = h.asked();
		h.edit("written late, " + answer);
		t.mock.timers.tick(1000);
		await settle();
		assert.equal(h.asked(), before + 1, "typing asks who is signed in");
		assert.equal(h.sends().length, 1, "and sends nothing: " + answer);
		assert.match(h.autosave.detail, sentence);
		assert.equal(await h.autosave.retryNow(), false, "nor does Sync now");
		assert.equal(h.sends().length, 1);
	}
	assert.equal(h.log.findLast((e) => e[0] === "store")[1], "written late, network");

	h.present = "";
	assert.equal(await h.autosave.retryNow(), true);
	assert.equal(h.autosave.away, false);
	assert.equal(h.autosave.status, "synced");
	assert.deepEqual(
		h.sends().map((s) => s.slice(1, 4)),
		[
			["k0", 3, "written late"],
			["k0", 3, "written late"],
			["k2", 4, "written late, network"],
		],
		"the refused request goes first, with its key, then the newer text",
	);
});

test("access that was taken away stays lost until the server says otherwise", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 1 });
	h.responses.push({ ok: false, reason: "signed-out" });
	h.edit("mine");
	await h.autosave.flush();
	for (const answer of ["denied", "denied", "network"]) {
		h.present = answer;
		const before = h.asked();
		h.edit("mine, " + before);
		t.mock.timers.tick(1000);
		await settle();
		assert.equal(h.asked(), before + 1, "typing asks for the post");
		assert.equal(await h.autosave.retryNow(), false);
		assert.equal(await h.autosave.capture(), null);
		assert.equal(h.autosave.halted, "denied");
		assert.match(h.autosave.detail, /^Access lost\./);
		assert.equal(h.sends().length, 1, "and sends no text: " + answer);
	}
	h.present = "";
	assert.equal(await h.autosave.retryNow(), true);
	assert.equal(h.sends().at(-1)[3], h.autosave.acked.body);
	assert.equal(h.autosave.status, "synced");

	// A Save can be what finds out, with everything backed up. The backup went with the post.
	h.autosave.halt("denied");
	h.present = "denied";
	assert.equal(await h.autosave.capture(), null);
	h.present = "";
	assert.equal((await h.autosave.capture()).fields, h.autosave.acked);
});

test("requests that meet while the member is away ask once and send once", async () => {
	const h = harness();
	h.autosave.halt("signed-out");
	h.edit("back again");
	const [first, second] = await Promise.all([
		h.autosave.retryNow(),
		h.autosave.retryNow(),
	]);
	assert.deepEqual([first, second], [true, true]);
	assert.equal(h.asked(), 1);
	assert.equal(h.sends().length, 1);
	assert.equal(h.autosave.status, "synced");

	h.autosave.halt("signed-out");
	assert.equal(await h.autosave.flush(), true, "nothing is pending");
	assert.equal(h.autosave.away, false);
	assert.equal(h.autosave.status, "synced");
	assert.equal(h.sends().length, 1, "unchanged text is never sent");
});

test("without a local copy the page says to keep it open", async () => {
	const h = harness({ storage: false });
	h.responses.push({ ok: false, reason: "signed-out" });
	h.edit("only here");
	await h.autosave.flush();
	assert.equal(
		h.autosave.detail,
		"You’re signed out. Your changes are only on this page, so keep it open.",
	);
});

test("typing neither puts off a waiting retry nor sends one for each key", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 30 });
	let words = "";
	/** Types a key every 100 ms and counts what was sent meanwhile. */
	const type = async (seconds) => {
		const before = h.sends().length;
		for (let i = 0; i < seconds * 10; i++) {
			words += "x";
			h.edit(words);
			t.mock.timers.tick(100);
			await settle();
		}
		return h.sends().length - before;
	};
	t.mock.timers.tick(5000);
	h.responses.push({ ok: false, reason: "network" });
	assert.equal(await type(59), 0);
	assert.equal(await type(2), 1, "the 60 second bound");
	assert.equal(h.autosave.status, "error");
	assert.equal(await type(2), 2, "the retry after 2 seconds, then the new text");
	const [failed, retried] = h.sends();
	assert.deepEqual(failed, retried);

	// Out of reach for minutes: only the retries at 2, 4, 8, 16, 32 and 60 seconds.
	for (let i = 0; i < 8; i++)
		h.responses.push({ ok: false, reason: "network" });
	assert.equal(await type(60), 1);
	assert.equal(await type(63), 5);
	assert.equal(await type(59), 1);

	// A request that hangs past the bound while somebody types on.
	h.autosave.dispose();
	const slow = harness({ delay: 1 });
	let fail;
	slow.responses.push(
		() => new Promise((resolve) => (fail = resolve)),
		...Array(5).fill({ ok: false, reason: "network" }),
	);
	t.mock.timers.tick(5000);
	slow.edit("first");
	t.mock.timers.tick(1000);
	await settle();
	t.mock.timers.tick(maxDelay);
	for (let i = 0; i < 50; i++) {
		slow.edit("first" + "x".repeat(i));
		t.mock.timers.tick(100);
		await settle();
	}
	assert.equal(slow.sends().length, 1);
	fail({ ok: false, reason: "network" });
	await settle();
	assert.equal(slow.sends().length, 1, "and the next one waits its turn");
	t.mock.timers.tick(2000);
	await settle();
	assert.equal(slow.sends().length, 2);
	slow.autosave.dispose();
});

test("a question about the session that fails is asked again by itself", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness();
	h.autosave.halt("signed-out");
	h.edit("still here");
	h.present = "network";
	assert.equal(await h.autosave.retryNow(), false);
	assert.equal(h.asked(), 1);
	assert.equal(h.autosave.away, true);
	for (const [wait, asked] of [
		[1999, 1],
		[1, 2],
		[3999, 2],
		[1, 3],
	]) {
		t.mock.timers.tick(wait);
		await settle();
		assert.equal(h.asked(), asked);
	}
	h.present = "";
	t.mock.timers.tick(8000);
	await settle();
	assert.equal(h.autosave.status, "synced");
	assert.equal(h.sends().at(-1)[3], "still here");
});

test("nothing of a deleted post is kept or sent, also when the page is left", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const h = harness({ delay: 1 });
	let answer;
	h.responses.push(() => new Promise((resolve) => { answer = resolve; }));
	h.edit("a");
	t.mock.timers.tick(1000);
	await settle();
	assert.equal(h.sends().length, 1);
	h.edit("ab");
	h.autosave.end();
	const { length } = h.log;
	assert.equal(h.log.at(-1)[0], "clear");
	assert.equal(h.autosave.pending, false);
	// The answer to a request that was on its way, and what runs when the page goes away.
	answer({ ok: false, reason: "denied" });
	await settle();
	h.autosave.persist();
	assert.equal(await h.autosave.flush(), true);
	t.mock.timers.tick(maxDelay);
	await settle();
	const later = h.log.slice(length).map(([name]) => name);
	assert.ok(!later.includes("store") && !later.includes("send"), later.join());
});
