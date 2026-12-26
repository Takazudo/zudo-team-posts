import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeBody } from "../scripts/writing/merge.ts";

test("two changes in different places are combined", () => {
	for (const [base, mine, theirs, both] of [
		["One. Two.", "One! Two.", "One. Two, three.", "One! Two, three."],
		["alpha beta", "alpha beta and more", "Alpha beta", "Alpha beta and more"],
		["- a\n- b", "- a\n- b\n- c", "- A\n- b", "- A\n- b\n- c"],
		["会議は月曜日に開催します。", "会議は火曜日に開催します。", "会議は月曜日に開催します。以上", "会議は火曜日に開催します。以上"],
		["12月25日の10時から", "12月28日の10時から", "12月25日の11時から", "12月28日の11時から"],
		["10時から12時", "11時から12時", "10時から13時", "11時から13時"],
		["3年生の会", "4年生の会", "3年生の集会", "4年生の集会"],
		["- one\n- 200", "- two\n- 200", "- one\n- 300", "- two\n- 300"],
	])
		assert.equal(mergeBody(base, mine, theirs), both);
});

test("two changes of one word, number, time or address need an answer", () => {
	for (const [base, mine, theirs] of [
		["Costs 100 yen", "Costs 105 yen", "Costs 200 yen"],
		["Costs 100 yen, 205 in all", "Costs 105 yen, 205 in all", "Costs 200 yen, 205 in all"],
		["At 10:30", "At 10:45", "At 12:30"],
		["Until 2026-12-25", "Until 2026-12-28", "Until 2027-12-25"],
		["2026年12月25日", "2026年12月28日", "2027年12月25日"],
		["10時30分から", "10時45分から", "12時30分から"],
		["１０：３０から", "１０：４５から", "１２：３０から"],
		["3万5千円です", "4万5千円です", "3万6千円です"],
		["1,200万5千円", "1,300万5千円", "1,200万6千円"],
		["10万円です", "20万円です", "10千円です"],
		["10〜20万円", "15〜20万円", "10〜20千円"],
		["100ドルです", "200ドルです", "100ユーロです"],
		["3分の1", "3分の2", "4分の1"],
		["Costs $100 now", "Costs €100 now", "Costs $105 now"],
		["Costs 100€ now", "Costs 200€ now", "Costs 100$ now"],
		["Costs US$100", "Costs US$200", "Costs HK$100"],
		["Up to 10%", "Up to 20%", "Up to 10‰"],
		["Balance: +100", "Balance: -100", "Balance: +105"],
		["https://example.com/docs/setup", "https://example.com/guide/setup", "https://example.com/docs/install"],
		["[A](https://example.com/a(b)/c)", "[A](https://example.com/x(b)/c)", "[A](https://example.com/a(b)/y)"],
		["The colour", "The color", "The colours"],
		["午前中に行います。", "午前中に行いません。", "午前中に行われます。"],
	])
		assert.equal(mergeBody(base, mine, theirs), null, base);
});

test("what both changed in the same way is no question", () => {
	for (const [base, mine, theirs, both] of [
		["Teh cat. It sat.", "The cat. It sat. More", "The cat! It sat.", "The cat! It sat. More"],
		["Shared", "All shared here", "All shared", "All shared here"],
		["- milk", "- milk\n- tea", "- milk\n- tea", "- milk\n- tea"],
		["Costs 100 yen.", "Costs 105 yen. Thanks", "It costs 105 yen.", "It costs 105 yen. Thanks"],
	])
		assert.equal(mergeBody(base, mine, theirs), both);
	for (const [base, mine, theirs] of [
		["Teh cat, 100 yen", "The cat, 105 yen", "The cat, 200 yen"],
		["Costs 100 yen", "Costs 205 yen", "Costs 200 yen"],
		["Costs 100 yen of 205", "Costs 205 yen of 205", "Costs 200 yen of 205"],
		["At 10:30", "At 12:30", "At 12:45"],
	])
		assert.equal(mergeBody(base, mine, theirs), null, base);
});
