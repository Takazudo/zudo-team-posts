import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeBody } from "../scripts/writing/merge.ts";

test("two changes in different places are combined", () => {
	for (const [base, mine, theirs, both] of [
		["One. Two.", "One! Two.", "One. Two, three.", "One! Two, three."],
		["alpha beta", "alpha beta and more", "Alpha beta", "Alpha beta and more"],
		["- a\n- b", "- a\n- b\n- c", "- A\n- b", "- A\n- b\n- c"],
		["会議は月曜日に開催します。", "会議は火曜日に開催します。", "会議は月曜日に開催します。以上", "会議は火曜日に開催します。以上"],
	])
		assert.equal(mergeBody(base, mine, theirs), both);
});

test("two changes of one word, number, time or address need an answer", () => {
	for (const [base, mine, theirs] of [
		["Costs 100 yen", "Costs 105 yen", "Costs 200 yen"],
		["Costs 100 yen, 205 in all", "Costs 105 yen, 205 in all", "Costs 200 yen, 205 in all"],
		["At 10:30", "At 10:45", "At 12:30"],
		["Until 2026-12-25", "Until 2026-12-28", "Until 2027-12-25"],
		["https://example.com/docs/setup", "https://example.com/guide/setup", "https://example.com/docs/install"],
		["The colour", "The color", "The colours"],
		["午前中に行います。", "午前中に行いません。", "午前中に行われます。"],
	])
		assert.equal(mergeBody(base, mine, theirs), null, base);
});
