import assert from "node:assert/strict";
import test from "node:test";
import { confirmFixtureSave } from "../scripts/fixtures/confirm-save.mjs";
import { historyFixture } from "./history-fixture.mjs";
import { closedFixture, visualFixture } from "./visual/fixture.mjs";

test("only an unconfirmed fixture Save repeats with its original key", async () => {
	const request = { key: crypto.randomUUID(), revision: 7 };
	const waits = [];
	const checking = Object.assign(Error("Unconfirmed"), { code: "checking" });
	const send = async (input) => {
		assert.equal(input, request);
		if (waits.length < 2) throw checking;
		return 8;
	};
	const wait = async (ms) => waits.push(ms);
	assert.equal(await confirmFixtureSave(request, send, wait), 8);
	assert.deepEqual(waits, [1000, 2000]);
	waits.length = 0;
	const fail = (error) => async () => {
		throw error;
	};
	const refused = Object.assign(Error("Refused"), { code: "unsaved" });
	await assert.rejects(
		confirmFixtureSave(request, fail(refused), wait),
		(e) => e === refused,
	);
	assert.deepEqual(waits, []);
	await assert.rejects(
		confirmFixtureSave(request, fail(checking), wait),
		(e) => e === checking,
	);
	assert.deepEqual(waits, [1000, 2000, 4000]);
});

// A caller cannot register a cleanup hook until setup returns its Workers.
for (const [name, build] of [
	["history", (start) => historyFixture({}, start)],
	["visual", visualFixture],
	["closed team", closedFixture],
]) {
	test(
		name + " setup disposes its Worker before reporting a failure",
		async () => {
			const failed = Error("Synthetic fixture failure");
			const original = crypto.randomUUID;
			let disposed = 0;
			const start = async () => ({
				async getD1Database() {
					throw failed;
				},
				async dispose() {
					await new Promise((resolve) => setImmediate(resolve));
					disposed++;
				},
			});
			await assert.rejects(build(start), (error) => error === failed);
			assert.equal(crypto.randomUUID, original);
			assert.equal(disposed, 1);
		},
	);
}
