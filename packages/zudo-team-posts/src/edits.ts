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
/** Stored with the version, because History can't compare every version each time. */
export function describeEdits(before: Fields | null, after: Fields): string {
	const old = before ? articleLines(before) : "";
	const now = articleLines(after);
	const parts = diffLines(old, now, { timeout: 150, maxEditLength: 750 }) ?? [
		{ removed: true, added: false, value: old, count: 0 },
		{ removed: false, added: true, value: now, count: 0 },
	];
	const touched = new Set<string>();
	// The first four lines are the title, the topic, the summary and an empty one.
	const fieldLines = 4;
	const place = (line: number, heading: string) =>
		line <= fieldLines ? "fields" : heading ? "section:" + heading : "start";
	let oldHeading = "",
		newHeading = "",
		oldLine = 0,
		newLine = 0,
		plus = 0,
		minus = 0;
	for (const part of parts)
		for (const line of part.value.replace(/\n$/, "").split("\n")) {
			const heading = /^#{2,3} (.+)$/.exec(line)?.[1];
			if (!part.added) {
				oldLine++;
				if (heading) oldHeading = heading;
			}
			if (!part.removed) {
				newLine++;
				if (heading) newHeading = heading;
			}
			if (part.added) plus++;
			if (part.removed) minus++;
			if ((part.added || part.removed) && line.trim())
				touched.add(part.removed ? place(oldLine, oldHeading) : place(newLine, newHeading));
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
