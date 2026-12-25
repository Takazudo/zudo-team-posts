import { diffLines } from "diff";
import { articleLines, type Fields } from "./fields.js";

/** What a version changed. History shows it when nobody wrote a comment. */
export interface Edits {
	/** The first part that changed: the title, topic and summary, the text before the first heading, or a section. */
	part: "fields" | "start" | "section" | "none";
	/** The heading of that section. */
	section: string;
	/** How many other parts changed. */
	more: number;
	plus: number;
	minus: number;
}
interface Lines {
	added: boolean;
	removed: boolean;
	value: string;
}
/**
 * The lines of two texts that differ. After more changes than that, everything
 * between the lines that both begin and end with counts as rewritten.
 */
export function changedLines(before: string, after: string): { parts: Lines[]; exact: boolean } {
	const exact = diffLines(before, after, { maxEditLength: 750 });
	if (exact) return { parts: exact, exact: true };
	const old = before.split(/(?<=\n)/),
		now = after.split(/(?<=\n)/);
	const shorter = Math.min(old.length, now.length);
	let start = 0,
		end = 0;
	while (start < shorter && old[start] === now[start]) start++;
	while (end < shorter - start && old.at(-1 - end) === now.at(-1 - end)) end++;
	const part = (lines: string[], from: number, to: number, removed = false, added = false) => ({
		removed,
		added,
		value: lines.slice(from, to).join(""),
	});
	const parts = [
		part(old, 0, start),
		part(old, start, old.length - end, true),
		part(now, start, now.length - end, false, true),
		part(now, now.length - end, now.length),
	];
	return { parts: parts.filter(({ value }) => value), exact: false };
}
/** Tells for one line after the other in which part of the article it is. */
function places(fields: Fields | null) {
	// All that comes before the body. A summary can have several lines.
	let left = fields ? articleLines({ ...fields, body: "" }).split("\n").length - 2 : 0;
	let heading = "",
		fence = "";
	return (line: string) => {
		if (left > 0) {
			left--;
			return "fields";
		}
		const [, mark, rest] = /^ {0,3}(`{3,}(?!.*`)|~{3,})(.*)$/.exec(line) ?? [];
		if (!fence) {
			if (mark) fence = mark;
			else heading = /^#{2,3} (.+)$/.exec(line)?.[1] ?? heading;
		} else if (mark?.startsWith(fence) && !rest.trim()) fence = "";
		return heading ? "section:" + heading : "start";
	};
}
/** Stored with the version, because History can't compare every version each time. */
export function describeEdits(before: Fields | null, after: Fields): string {
	const now = articleLines(after);
	const { parts } = changedLines(before ? articleLines(before) : "", now);
	const touched = new Set<string>();
	const oldPlace = places(before),
		newPlace = places(after);
	let plus = 0,
		minus = 0;
	for (const part of parts)
		for (const line of part.value.replace(/\n$/, "").split("\n")) {
			const old = part.added ? "" : oldPlace(line);
			const place = part.removed ? old : newPlace(line);
			if (part.added) plus++;
			if (part.removed) minus++;
			if ((part.added || part.removed) && line.trim()) touched.add(place);
		}
	const [first = "none"] = touched;
	const [part, section = ""] = first.split(/:(.*)/s);
	const edits: Edits = {
		part: part as Edits["part"],
		section: [...section].slice(0, 120).join(""),
		more: Math.max(0, touched.size - 1),
		plus: before ? plus : now.split("\n").length - 1,
		minus: before ? minus : 0,
	};
	return JSON.stringify(edits);
}
/** One line about a version without a comment. */
export function editsText(edits: Edits | null, version: number | null): string {
	if (version === 1) return "First version";
	if (!edits) return version === null ? "Unsaved changes" : "Version " + version;
	const { part, section, more } = edits;
	if (part === "none") return edits.plus + edits.minus ? "Edited blank lines" : "No changes to the text";
	const first = {
		fields: "Edited the title or summary",
		start: "Edited the text",
		section: `Edited “${section}”`,
	}[part];
	const others = `${part === "fields" ? "" : "more "}${more === 1 ? "section" : "sections"}`;
	return first + (more ? ` and ${more} ${others}` : "");
}
