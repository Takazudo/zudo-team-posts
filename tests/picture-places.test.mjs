// Where a picture lands that is still on its way while somebody writes on.
import assert from "node:assert/strict";
import { test } from "node:test";
import { edits } from "../scripts/writing/merge.ts";
import { keepPlaces } from "../scripts/writing/places.ts";

/** A small editor. "|" marks the cursor, or both ends of the selection. */
function pad(marked, { exact = false } = {}) {
	const [first, second, third] = marked.split("|");
	let text = marked.replaceAll("|", "");
	let from = first.length;
	let to = third === undefined ? from : from + second.length;
	const editor = { getText: () => text, getSelection: () => ({ anchor: from, head: to }) };
	const places = keepPlaces(() => editor, edits);
	let done = [],
		undone = [];
	function edit(start, end, insert) {
		done.push([start, start + insert.length, text.slice(start, end)]);
		text = text.slice(0, start) + insert + text.slice(end);
		from = to = start + insert.length;
		places.follow(exact ? [{ from: start, to: end, insert }] : undefined, true);
	}
	return {
		places,
		text: () => text,
		paste: () => places.add(from, to),
		type(words) {
			for (const letter of words) edit(from, to, letter);
			return this;
		},
		insert(words) {
			edit(from, to, words);
			return this;
		},
		/** Backspace. An emoji goes as a whole. */
		back(times = 1) {
			for (; times; times--)
				if (from < to) edit(from, to, "");
				else if (from) edit(from - [...text.slice(0, from)].at(-1).length, from, "");
			return this;
		},
		erase() {
			if (from < to) edit(from, to, "");
			else if (to < text.length) edit(to, to + [...text.slice(to)][0].length, "");
			return this;
		},
		select(start, end = start) {
			from = start;
			to = end;
			return this;
		},
		undo() {
			const [steps, others] = [done, undone];
			while (steps.length) {
				done = others;
				edit(...steps.pop());
			}
			[done, undone] = [steps, others];
			return this;
		},
		redo() {
			[done, undone] = [undone, done];
			this.undo();
			[done, undone] = [undone, done];
			return this;
		},
		/** An edit from another device. Among very many changes nobody knows the single ones. */
		remote(start, end, insert, { known = true } = {}) {
			text = text.slice(0, start) + insert + text.slice(end);
			from = to = text.length;
			places.follow(known ? [{ from: start, to: end, insert }] : null);
			return this;
		},
		/** A command that changes any part of the text, and keeps a selection or the cursor. */
		command(next, start = 0, end = next.length) {
			text = next;
			from = start;
			to = end;
			places.follow();
		},
		arrive(place, name) {
			const at = places.take(place, `[${name}]`);
			text = text.slice(0, at.from) + `[${name}]` + text.slice(at.to);
			from = to = text.length;
			places.follow();
		},
	};
}

/** Chooses a picture, does the steps and gives the text after the picture has arrived. */
function landed(start, steps = () => {}) {
	const editor = pad(start);
	const place = editor.paste();
	steps(editor);
	editor.arrive(place, "a");
	return editor.text();
}

test("a picture goes where it was pasted, and what is typed there comes after it", () => {
	for (const [start, steps, end] of [
		["one two|", undefined, "one two[a]"],
		["one two|", (e) => e.type("Three"), "one two[a]Three"],
		["one two| three", (e) => e.type(" and"), "one two[a] and three"],
		["aa|aa", (e) => e.type("aa"), "aa[a]aaaa"],
		["one|\n\ntwo", (e) => e.type("\nx"), "one[a]\nx\n\ntwo"],
		["one\n\n|\ntwo", (e) => e.type("\n\nx"), "one\n\n[a]\n\nx\ntwo"],
		["one|", (e) => e.insert("\ntwo\nthree"), "one[a]\ntwo\nthree"],
		["one| two", (e) => e.select(0).type("zero "), "zero one[a] two"],
		["one| two", (e) => e.select(7).type(" three"), "one[a] two three"],
		["one| two", (e) => e.type("!").select(0).type("zero ").select(8).type("?"), "zero one[a]?! two"],
		["one| two", (e) => e.command(""), "[a]"],
	])
		assert.equal(landed(start, steps), end);
});

test("a picture stays behind the word before it, also when that is corrected", () => {
	for (const [start, steps, end] of [
		["one two|", (e) => e.back(2), "one t[a]"],
		["one tow|", (e) => e.back(2).type("wo and on"), "one two[a] and on"],
		["one two|", (e) => e.back(3).type("new"), "one new[a]"],
		["one two| three", (e) => e.back().type("O"), "one twO[a] three"],
		["今日は晴れた|。明日は雨。", (e) => e.back().type("で"), "今日は晴れで[a]。明日は雨。"],
		["晴れた|", (e) => e.back().type("でした。次は雨"), "晴れでした。[a]次は雨"],
		// Without its line there is no word before it any more.
		["one\ntwo|", (e) => e.back(3).type("## New"), "one\n[a]## New"],
		["one tow|", (e) => e.back(2).type("w").select(5).back().type("t"), "one tw[a]"],
		// What was typed before the correction still comes after it.
		["one tow|", (e) => e.type("Next words").select(7).back(2).type("wo"), "one two[a]Next words"],
		["今日は晴れた|", (e) => e.type("次の文です").select(6).back().type("る"), "今日は晴れる[a]次の文です"],
		// One step of an input method or of a spelling correction.
		["one tow|", (e) => e.select(4, 7).insert("two").type(" x"), "one two[a] x"],
		// Blanks and line breaks before it aren't a word.
		["one |", (e) => e.back().type("Two"), "one[a]Two"],
		["a\n\n\n|b", (e) => e.back().type("XY"), "a\n\n[a]XYb"],
		["a\n\n|\nb", (e) => e.back().type("XY"), "a\n[a]XY\nb"],
		["a\n|\n\nb", (e) => e.erase().type("XY"), "a\n[a]XY\nb"],
	])
		assert.equal(landed(start, steps), end);
});

test("a picture is where it was when undo and redo bring the text back", () => {
	for (const [start, steps, end] of [
		["one two|", (e) => e.select(0, 7).erase().insert("one two"), "one two[a]"],
		["one two|", (e) => e.select(3, 7).erase().select(0, 3).erase().undo().type("!"), "one two[a]!"],
		["one |two| three", (e) => e.type("new").undo(), "one [a] three"],
		["one| two", (e) => e.select(1, 6).type("x").undo(), "one[a] two"],
	])
		assert.equal(landed(start, steps), end);
});

test("a picture goes in front of the line when the words around it are replaced", () => {
	for (const [start, steps, end] of [
		["a\nThe picture| below.", (e) => e.select(6, 19).type("plot"), "a\n[a]The plot."],
		["one| two", (e) => e.select(0, 7).type("xyz"), "[a]xyz"],
		["one| two", (e) => e.back().select(0, 6).type("xyz"), "[a]xyz"],
		["one\ntwo\nthr|ee\nfour", (e) => e.select(4, 18).type("twelve"), "one\n[a]twelve"],
	])
		assert.equal(landed(start, steps), end);
});

test("a picture never cuts an emoji in two", () => {
	// The first two share their first half, the last two share their second half.
	for (const [start, next, end] of [
		["😀| x", "😁 x", "😁[a] x"],
		["a|😀", "aa😁", "a[a]a😁"],
		["\u{1f600}| x", "\u{1fa00} x", "\u{1fa00}[a] x"],
	])
		assert.equal(landed(start, (e) => e.command(next)), end);
});

test("a command that changes several parts leaves the picture where it was", () => {
	for (const [start, next, end, cursor] of [
		["one\ntwo|\nthree", "  one\n  two\n  three", "  one\n  two[a]\n  three"],
		["one\n|\nthree", "> one\n> \n> three", "> one\n[a]> \n> three"],
		["a\nb|\na", "xyz\nb\nxyz", "xyz\nb[a]\nxyz"],
		["x\na b| a\na b", "x\nxy b xy\nxy b", "x\nxy b[a] xy\nxy b"],
		["It is good| today", "It is **good** today", "It is **good**[a] today"],
		// A new item gives the ones below it other numbers.
		["1. one\n2. two|\n3. three", "1. one\n2. \n3. two\n4. three", "1. one\n2. \n3. two[a]\n4. three", 10],
		// The same line twice.
		["- a\n|", "- a\n- a\n", "- a\n- a\n[a]", 7],
	])
		assert.equal(landed(start, (e) => e.command(next, cursor, cursor)), end);
	// The cursor isn't always where the text changed.
	assert.equal(landed("one two| three x", (e) => e.command("one two thr x", 5, 5)), "one two[a] thr x");
	assert.equal(landed("one two| three", (e) => e.command("a two three", 9, 9)), "a two[a] three");
});

test("a picture replaces the selection, but never what was written instead", () => {
	for (const [steps, end] of [
		[undefined, "one [a] three"],
		[(e) => e.select(0).type("zero "), "zero one [a] three"],
		[(e) => e.select(7).type(", too"), "one [a], too three"],
		[(e) => e.select(4).type("x"), "one x[a] three"],
		[(e) => e.select(3).back(2), "o [a] three"],
		[(e) => e.type("new"), "one [a]new three"],
		[(e) => e.type("today"), "one [a]today three"],
		[(e) => e.select(5).type("."), "one [a]t.wo three"],
		[(e) => e.select(2, 5).type("n"), "[a]onnwo three"],
	])
		assert.equal(landed("one |two| three", steps), end);
	assert.equal(landed("one (|two|)", (e) => e.select(5).back()), "one [a])");
	assert.equal(landed("one (|two|)", (e) => e.select(6).type(".").select(5).back()), "one [a]t.wo)");
});

test("pictures for the same place keep the order in which they were chosen", () => {
	for (const [start, steps, end] of [
		["one|", (e) => e.type(" more"), "one[a][b][c] more"],
		["one|two|", (e) => e.select(6).type(" more"), "one[a][b][c] more"],
		["oen|", (e) => e.back(2).type("ne more"), "one[a][b][c] more"],
	])
		for (const order of ["abc", "acb", "bac", "bca", "cab", "cba"]) {
			const editor = pad(start);
			const chosen = { a: editor.paste(), b: editor.paste(), c: editor.paste() };
			steps(editor);
			for (const name of order) editor.arrive(chosen[name], name);
			assert.equal(editor.text(), end, order);
		}
	// The second one goes further up.
	const both = pad("one tow|");
	const [first, second] = [both.paste(), both.select(3).paste()];
	both.select(7).back(2).type("wo").arrive(first, "a");
	both.arrive(second, "b");
	assert.equal(both.text(), "one[b] two[a]");
	// Or into the word that is being corrected before the first one.
	for (const order of ["ab", "ba"]) {
		const editor = pad("晴れた|");
		const chosen = { a: editor.paste(), b: editor.back().type("でした次").select(5).paste() };
		for (const name of order) editor.arrive(chosen[name], name);
		assert.equal(editor.text(), "晴れでした[a][b]次", order);
	}
});

test("a picture that replaces a selection leaves the others where they are", () => {
	for (const [first, second, order, end] of [
		[[5, 8], [8, 8], "ab", "see ([a][b])three four"],
		[[5, 8], [8, 8], "ba", "see ([a][b])three four"],
		[[5, 8], [7, 7], "ab", "see ([a][b])three four"],
		[[5, 8], [7, 7], "ba", "see ([a]tw[b]o)three four"],
		[[7, 7], [5, 8], "ab", "see ([b]tw[a]o)three four"],
		[[7, 7], [5, 8], "ba", "see ([b][a])three four"],
		[[4, 4], [5, 8], "ba", "see [a]([b])three four"],
	]) {
		const editor = pad("see (two|)three four");
		const chosen = { a: editor.select(...first).paste(), b: editor.select(...second).paste() };
		for (const name of order) editor.arrive(chosen[name], name);
		assert.equal(editor.text(), end);
	}
});

test("edits from another device keep the place between them", () => {
	let text = "a b c d";
	const editor = { getText: () => text, getSelection: () => ({ anchor: 0, head: 0 }) };
	const places = keepPlaces(() => editor, edits);
	const place = places.add(3);
	places.drop(places.add(0));
	text = "long b d";
	places.follow([
		{ from: 0, to: 1, insert: "long" },
		{ from: 3, to: 5, insert: "" },
	]);
	assert.deepEqual(places.take(place, "[a]"), { from: 6, to: 6 });
	// The person here didn't correct that word, and writes on after the picture.
	for (const known of [true, false])
		assert.equal(landed("one two|", (e) => e.remote(4, 7, "2", { known }).type("Next")), "one 2[a]Next");
	// Without its text a picture has no place.
	const gone = places.add(2);
	places.clear();
	assert.equal(places.take(gone, "[b]"), null);
});

test("the text and the cursor say as much as the edits themselves", () => {
	let seed = 7;
	const random = (limit) => {
		seed = (seed * 48271) % 2147483647;
		return seed % limit;
	};
	// Many equal ones side by side, because those are hard to tell apart.
	const letters = ["a", "a", "b", " ", "\n", "\n", "😀", "😁"];
	const word = () => letters[random(letters.length)];
	let undone = 0;
	for (let round = 0; round < 2000; round++) {
		const before = Array.from({ length: random(6) }, word).join("");
		const start = before + "|" + Array.from({ length: random(6) }, word).join("");
		const known = pad(start, { exact: true });
		const seen = pad(start);
		const places = [known.paste(), seen.paste()];
		const told = [known.text()];
		for (let step = random(7); step >= 0; step--) {
			const letter = word();
			const run = [
				(e) => e.type(letter),
				(e) => e.back(),
				(e) => e.erase(),
				(e) => e.insert("ab\na"),
			][random(4)];
			const ends = [0];
			for (const { length } of known.text()) ends.push(ends.at(-1) + length);
			const at = random(3) ? undefined : ends[random(ends.length)];
			for (const editor of [known, seen]) {
				if (at !== undefined) editor.select(at);
				run(editor);
			}
			told.push(known.text());
			assert.equal(seen.text(), known.text());
			assert.deepEqual(places[1], places[0], start + JSON.stringify(told));
		}
		// With equal letters, a text can come twice with the place somewhere else.
		if (new Set(told).size < told.length) continue;
		const last = [seen.text(), { ...places[1] }];
		seen.undo();
		assert.deepEqual([seen.text(), places[1].from], [told[0], before.length], start + JSON.stringify(told));
		seen.redo();
		assert.deepEqual([seen.text(), places[1]], last, start + JSON.stringify(told));
		undone++;
	}
	assert.ok(undone > 1000, undone + " rounds were taken back");
});
