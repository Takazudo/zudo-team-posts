import type { Editor } from "@takazudo/zudo-editor";
import type { Edit } from "./merge.js";

/** Where a picture goes once it has arrived. */
export type Place = {
	from: number;
	/** Differs from `from` if the picture replaces a selection. */
	to: number;
	/** The end of what was typed right at the place. */
	tail: number;
	/** The word right before the place was taken back, so what is typed there first ends that word. */
	open: boolean;
};

/**
 * The one part in which two texts differ. Of several equal letters or line breaks, the ones
 * before the cursor were typed or deleted.
 */
function difference(before: string, after: string, cursor = after.length): Edit {
	const shorter = Math.min(before.length, after.length);
	let from = 0;
	while (from < shorter && before.charCodeAt(from) === after.charCodeAt(from)) from++;
	let to = before.length,
		end = after.length;
	while (to > from && end > from && before.charCodeAt(to - 1) === after.charCodeAt(end - 1)) {
		to--;
		end--;
	}
	const back = end - cursor;
	if (back > 0 && back <= from && before.endsWith(after.slice(cursor))) {
		from -= back;
		to -= back;
		end -= back;
	}
	return { from, to, insert: after.slice(from, end) };
}

/** Line by line, because one command can indent or quote several lines. */
function changesBetween(before: string, after: string, cursor?: number): Edit[] {
	const old = before.split("\n");
	const lines = after.split("\n");
	if (lines.length !== old.length) return [difference(before, after, cursor)];
	let start = 0,
		left = cursor ?? -1;
	return old.flatMap((line, i) => {
		const next = lines[i];
		const here = left >= 0 && left <= next.length ? left : undefined;
		const { from, to, insert } = difference(line, next, here);
		const edit = { from: start + from, to: start + to, insert };
		start += line.length + 1;
		left -= next.length + 1;
		return line === next ? [] : [edit];
	});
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
export function keepPlaces(editor: () => Pick<Editor, "getText" | "getSelection">) {
	const waiting: Place[] = [];
	/** The text that the places are in. */
	let text = "";
	/** After every change of the text, with the edits if they are known. */
	function follow(known?: readonly Edit[] | null) {
		if (!waiting.length) return;
		const now = editor().getText();
		if (now === text) return;
		const { anchor, head } = editor().getSelection();
		const edits = known ?? changesBetween(text, now, anchor === head ? head : undefined);
		for (const place of waiting) {
			const { from: at, to: end } = place;
			if (at === end && edits.some(({ from, to }) => from < to && to === at && /\S/.test(text.charAt(at - 1))))
				place.open = true;
			// If the words around the place were replaced, it goes in front of their line and cuts none of them.
			for (let i = edits.length - 1; i >= 0; i--) {
				const { from, to } = edits[i];
				if (from >= place.from || to <= place.from) continue;
				const start = text.slice(0, from).lastIndexOf("\n") + 1;
				Object.assign(place, { from: start, to: start, tail: start, open: false });
			}
			shift(place, edits);
		}
		text = now;
	}
	function drop(place: Place) {
		const at = waiting.indexOf(place);
		if (at >= 0) waiting.splice(at, 1);
	}
	return {
		follow,
		drop,
		add(from: number, to = from): Place {
			text = editor().getText();
			const place = { from, to, tail: from, open: false };
			waiting.push(place);
			return place;
		},
		/** Says where the picture goes in, right before that. The ones that were chosen later come after it. */
		take(place: Place, insert: string) {
			for (const each of waiting) {
				if (!each.open) continue;
				// The word ends at a blank or with the sentence, and in Japanese a comma ends it too.
				const after = text.slice(each.from, each.tail).replace(/^[^\s。、！？]*[。、！？]?/, "");
				each.from = each.to = each.tail - after.length;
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
