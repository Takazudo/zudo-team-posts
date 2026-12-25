import assert from "node:assert/strict";
import { test } from "node:test";
import { keepPlaces } from "../scripts/writing/places.ts";

/** An editor with a caret, marked "|", or a selection between two of them. */
function editor(marked) {
	const parts = marked.split("|");
	const from = parts[0].length;
	let text = parts.join("");
	const places = keepPlaces(() => text);
	const pick = (at = from, to = at + (parts.length > 2 ? parts[1].length : 0)) => places.add(at, to);
	return {
		places,
		pick,
		text: () => text,
		/** Somebody types, deletes or pastes. */
		change(next) {
			text = next;
			places.follow();
		},
		arrive(place, name) {
			const { from, to } = places.take(place, `[${name}]`);
			text = text.slice(0, from) + `[${name}]` + text.slice(to);
			places.follow();
		},
	};
}
const typed = (edit, ...steps) => {
	for (const step of steps) edit.change(step);
};

test("a picture goes where it was pasted, whatever is written meanwhile", () => {
	for (const [what, start, steps, end] of [
		["nothing", "one two|", [], "one two[a]"],
		["on in the same place", "one two|", ["one twoT", "one twoThree"], "one two[a]Three"],
		["the same letters again", "aa|aa", ["aaaaa", "aaaaaa"], "aa[a]aaaa"],
		["a new line there", "one|\n\ntwo", ["one\n\n\ntwo", "one\nx\n\ntwo"], "one[a]\nx\n\ntwo"],
		["before it", "one| two", ["zero one two"], "zero one[a] two"],
		["behind it", "one| two", ["one two three"], "one[a] two three"],
		["both, one after the other", "one| two", ["one two three", "zero one two three"], "zero one[a] two three"],
		["less before it", "one two|", ["one tw", "one t", "one "], "one [a]"],
		["another last word", "one tow| three", ["one two three"], "one two[a] three"],
		["the last word anew", "one tow|", ["one to", "one t", "one tw", "one two", "one two now"], "one two[a] now"],
		["another word before it", "one two|", ["one tw", "one t", "one ", "one n", "one new"], "one new[a]"],
		["no blank before it", "one |", ["one", "oneT", "oneTwo"], "one[a]Two"],
		["the words around it", "a\nThe picture| below.", ["a\nThe p.", "a\nThe plot."], "a\n[a]The plot."],
		["all of it anew", "one| two", ["x", "xyz"], "[a]xyz"],
		["all lines indented", "one\ntwo|\nthree", ["  one\n  two\n  three"], "  one\n  two[a]\n  three"],
		["a word everywhere", "a b| a\na b", ["xy b xy\nxy b"], "[a]xy b xy\nxy b"],
		["a word in every other line", "a\nb|\na", ["xyz\nb\nxyz"], "xyz\nb[a]\nxyz"],
		["fewer lines around it", "one\ntwo\nthr|ee\nfour", ["one\ntwelve"], "one\n[a]twelve"],
		["nothing at all any more", "one| two", [""], "[a]"],
		["another half of an emoji", "😀| x", ["😁 x"], "😁[a] x"],
		["another emoji with the same end", "\u{1f600}| x", ["\u{1fa00} x"], "\u{1fa00}[a] x"],
		["an emoji around it", "a\u{1f600}|b\u{1f600}", ["a\u{1f601}"], "[a]a\u{1f601}"],
	]) {
		const edit = editor(start);
		const place = edit.pick();
		typed(edit, ...steps);
		edit.arrive(place, "a");
		assert.equal(edit.text(), end, what);
		assert.ok(edit.text().isWellFormed(), what);
	}
});

test("a picture replaces the selection, but never what was written instead", () => {
	for (const [what, start, steps, end] of [
		["nothing", "one |two| three", [], "one [a] three"],
		["before it", "one |two| three", ["zero one two three"], "zero one [a] three"],
		["behind it", "one |two| three", ["one two three four"], "one [a] three four"],
		["behind it, at the end", "one |two|", ["zero one two"], "zero one [a]"],
		["over the selection", "one |two| three", ["one n three", "one new three"], "one [a]new three"],
		["into the selection", "one |two| three", ["one t.wo three"], "one [a]t.wo three"],
		["right in front of it", "one |two| three", ["one xtwo three"], "one x[a] three"],
		["right behind it", "one |two| three", ["one twox three"], "one [a]x three"],
		["the end of the word before it", "one|two| three", ["ontwo three", "onetwo three"], "one[a] three"],
	]) {
		const edit = editor(start);
		const place = edit.pick();
		typed(edit, ...steps);
		edit.arrive(place, "a");
		assert.equal(edit.text(), end, what);
	}
});

test("pictures for the same place keep the order in which they were chosen", () => {
	for (const start of ["one|", "one|two|"])
		for (const order of ["abc", "acb", "bac", "bca", "cab", "cba"]) {
			const edit = editor(start);
			const chosen = { a: edit.pick(), b: edit.pick(), c: edit.pick() };
			edit.change(edit.text() + " more");
			for (const name of order) edit.arrive(chosen[name], name);
			assert.equal(edit.text(), "one[a][b][c] more", start + " " + order);
		}
	// Also behind a word that was typed anew.
	for (const order of ["ab", "ba"]) {
		const edit = editor("on|");
		const chosen = { a: edit.pick(), b: edit.pick() };
		typed(edit, "o", "", "t", "tw", "two", "two.\n");
		for (const name of order) edit.arrive(chosen[name], name);
		assert.equal(edit.text(), "two.[a][b]\n", order);
	}
	// The second one replaces what was selected after the first one.
	for (const order of ["ab", "ba"]) {
		const edit = editor("one| two");
		const chosen = { a: edit.pick(), b: edit.pick(3, 7) };
		for (const name of order) edit.arrive(chosen[name], name);
		assert.equal(edit.text(), "one[a][b]", order);
	}
});

test("several changes at once, from another device, keep the place between them", () => {
	const edit = editor("one two| three four");
	const place = edit.pick();
	const gone = edit.pick();
	edit.places.drop(gone);
	edit.places.drop(gone);
	const next = "1 two three 4 five";
	let text = "one two three four";
	const changes = [
		{ from: 0, to: 3, insert: "1" },
		{ from: 14, to: 18, insert: "4 five" },
	];
	for (const { from, to, insert } of changes.toReversed())
		text = text.slice(0, from) + insert + text.slice(to);
	assert.equal(text, next);
	const places = keepPlaces(() => text);
	text = "one two three four";
	const other = places.add(7);
	text = next;
	places.follow(changes);
	assert.deepEqual(other, { from: 5, to: 5 });
	edit.arrive(place, "a");
	assert.equal(edit.text(), "one two[a] three four");
});
