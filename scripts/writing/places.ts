import type { Editor } from "@takazudo/zudo-editor";
import type { Edit, edits } from "./merge.js";

/** Where a picture goes once it has arrived. */
export type Place = {
	from: number;
	/** Differs from `from` if the picture replaces a selection. */
	to: number;
	/** The word right before the place was taken back, so what is typed there first ends that word. */
	open: boolean;
	/** The end of what was typed there since then. */
	tail: number;
};

/**
 * The part of the text that changed. If that is possible, what follows the cursor stayed,
 * so of several equal letters or line breaks it is the ones at the cursor that are new or gone.
 */
function changed(before: string, after: string, cursor: number): Edit {
	let end = before.endsWith(after.slice(cursor)) ? cursor : after.length,
		to = before.length - after.length + end,
		from = 0;
	while (from < Math.min(to, end) && before.charCodeAt(from) === after.charCodeAt(from)) from++;
	while (to > from && end > from && before.charCodeAt(to - 1) === after.charCodeAt(end - 1)) {
		to--;
		end--;
	}
	return { from, to, insert: after.slice(from, end) };
}

/** Where `at` is after the edits. What is inserted right there comes behind it, or before it with `behind`. */
function moved(at: number, edits: readonly Edit[], behind: boolean) {
	let by = 0;
	for (const { from, to, insert } of edits) {
		if (behind ? from > at : from >= at) break;
		by += insert.length - (Math.min(to, at) - from);
	}
	return at + by;
}

/** What is inserted right at a place comes after its picture, unless that was chosen `later`. */
function shift(place: Place, edits: readonly Edit[], later = false) {
	const { from: at, to: end } = place;
	// A selection that was changed isn't replaced any more. The picture goes in front of it.
	const intact = at < end && !edits.some(({ from, to }) => from < end && to > at);
	place.from = moved(at, edits, intact || later);
	place.to = intact ? moved(end, edits, false) : place.from;
	place.tail = moved(place.tail, edits, true);
}

/**
 * Keeps the places of the pictures that are still on their way, in the order they were chosen.
 * The editor's own ranges end as soon as somebody writes on in the same place.
 */
export function keepPlaces(
	editor: () => Pick<Editor, "getText" | "getSelection">,
	compare: typeof edits,
) {
	const waiting: Place[] = [];
	/** The text that the places are in. */
	let text = "";
	/** Where they were when words around them were taken away. "Undo" and "Redo" bring these texts back. */
	const earlier = new Map<string, Map<Place, Place>>();
	/**
	 * After every change of the text. The ones from outside come with their edits, or with
	 * null when the texts were too different for that.
	 */
	function follow(known?: readonly Edit[] | null, mine = known === undefined) {
		if (!waiting.length) return;
		const now = editor().getText();
		if (now === text) return;
		const whole = known ?? [changed(text, now, editor().getSelection().head)];
		let parts = known;
		const before = earlier.get(now);
		if (waiting.some((place) => whole.some(({ from, to }) => from < Math.max(place.from, place.to) && to >= place.from))) {
			earlier.set(text, new Map(waiting.map((place) => [place, { ...place }])));
			if (earlier.size > 50) earlier.delete([...earlier.keys()][0]);
		}
		for (const place of waiting) {
			if (before?.has(place)) {
				Object.assign(place, before.get(place));
				continue;
			}
			const around = ({ from, to }: Edit) => from < place.from && to > place.from;
			let edits = whole;
			// One command can change several lines, or a list and its numbers. Then the parts say more.
			if (whole.some(around)) {
				parts ??= compare(text, now) ?? whole;
				edits = parts;
			}
			const { from: at, to: end, open } = place;
			if (
				mine &&
				at === end &&
				edits.some(({ from, to }) => from < to && to === at && /\S/.test(text.charAt(at - 1)))
			)
				place.open = true;
			// If the words around the place were replaced, it goes in front of their line and cuts none of them.
			for (let i = edits.length - 1; i >= 0; i--) {
				if (!around(edits[i])) continue;
				place.from = place.to = place.tail = text.slice(0, edits[i].from).lastIndexOf("\n") + 1;
			}
			shift(place, edits);
			if (!open) place.tail = place.from;
			if (/^\n?$/.test(now.charAt(place.from - 1))) place.open = false;
		}
		text = now;
	}
	function drop(place: Place) {
		const at = waiting.indexOf(place);
		if (at >= 0) waiting.splice(at, 1);
		if (!waiting.length) earlier.clear();
	}
	return {
		follow,
		drop,
		/** When the text was replaced. The pictures belong to the one that is gone. */
		clear() {
			for (const place of [...waiting]) drop(place);
		},
		add(from: number, to = from): Place {
			text = editor().getText();
			const place = { from, to, open: false, tail: from };
			waiting.push(place);
			return place;
		},
		/**
		 * Says where the picture goes in, right before that. The ones that were chosen later come after it.
		 * Null if its text was replaced.
		 */
		take(place: Place, insert: string) {
			if (!waiting.includes(place)) return null;
			for (let i = waiting.length - 1; i >= 0; i--) {
				const each = waiting[i];
				if (!each.open) continue;
				// The word ends at a blank or with the sentence, and in Japanese a comma ends it too.
				const after = text.slice(each.from, each.tail).replace(/^[^\s。、！？]*[。、！？]?/, "");
				const next = waiting.slice(i + 1).map(({ from }) => from).filter((from) => from >= each.from);
				each.from = each.to = Math.min(each.tail - after.length, ...next);
				each.open = false;
			}
			const { from, to } = place;
			const order = waiting.indexOf(place);
			for (const [i, other] of waiting.entries()) {
				if (other === place) continue;
				shift(other, [{ from, to, insert }], i > order);
			}
			drop(place);
			text = text.slice(0, from) + insert + text.slice(to);
			return { from, to };
		},
	};
}
