import { componentNames, tagRest } from "./notation.js";

const tags = new RegExp(`</?(?:${componentNames.join("|")})${tagRest}>`, "g");
/** The first line of a block of code. It can begin with a list mark. */
const opening = /^[ \t]*(?:(?:(?:[-*+]|\d+[.)])[ \t]+)+(?=`))?(```+|~~~+(?!~))[^`\n]*\n/gm;
/** Finds the blocks of code in a text. The last one can end with the text. */
export function codeBlocks(text: string) {
	const blocks: { from: number; to: number; mark: string; code: string }[] = [];
	let to = 0,
		lone = Infinity;
	for (const { 0: line, 1: mark, index: from } of text.matchAll(opening)) {
		if (from < to || (mark[0] === "~" && mark.length >= lone)) continue;
		const start = from + line.length;
		const last = new RegExp(`^[ \\t]*${mark[0]}{${mark.length},}[ \\t]*$`, "gm");
		last.lastIndex = start;
		const end = last.exec(text);
		// A "~~~" without an end is a line of text.
		if (!end && mark[0] === "~") lone = mark.length;
		else {
			to = end ? last.lastIndex : text.length;
			blocks.push({ from, to, mark, code: text.slice(start, end?.index) });
		}
	}
	return blocks;
}
/** The words of a piece of Markdown on one line, without its notation. Code stays as written. */
export function plainText(text: string) {
	const code: string[] = [];
	const keep = (words: string) => "\ue000" + (code.push(words) - 1) + "\ue000";
	let rest = "",
		at = 0;
	for (const block of codeBlocks(text)) {
		rest += text.slice(at, block.from) + keep(block.code);
		at = block.to;
	}
	return (rest + text.slice(at))
		.replace(/(`+)(.+?)\1/g, (_all, _marks, words) => keep(words))
		.replace(/^(?:[ \t]*(?:```|~~~|:::).*|[ \t:|-]+)$/gm, "")
		.replace(tags, " ")
		.replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+\.[ \t]+)/gm, "")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/`+/g, "")
		.replace(/[\s|]+/g, " ")
		.replace(/(\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
		.replace(/\*(?=\S)(.+?)(?<=\S)\*/g, "$1")
		.replace(/\ue000(\d+)\ue000/g, (_all, index) => code[index] ?? "")
		.replace(/\s+/g, " ")
		.trim();
}
/** The start of a text. */
export const brief = (text: string, size = 98) =>
	text.length > size
		? // A cut can fall inside a surrogate pair.
			text.slice(0, size - 1).replace(/[\ud800-\udbff]$/, "").trimEnd() + "…"
		: text;
