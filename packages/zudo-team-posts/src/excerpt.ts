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
/** The address of links such as "[words][name]". */
const source =
	/^ {0,3}\[([^[\]]+)\]:[ \t]*<?https:\/\/\S+(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*$/gim;
const sourceName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
/** Code and addresses stay as written, and so does a mark after a backslash. */
const literal =
	/(`+)(.+?)\1|<?(https:\/\/[^\s<>()[\]|`"]*[^\s<>()[\]|`"*])>?|\\([!#-/:-@[-`{-~]|$)/gim;
/**
 * The words of a piece of Markdown on one line, without its notation.
 * Its sources can stand elsewhere in the whole text.
 */
export function plainText(text: string, whole = text) {
	const kept: string[] = [];
	const keep = (words: string) => "\ue000" + (kept.push(words) - 1) + "\ue000";
	const sources = new Set(
		Array.from(whole.matchAll(source), ([, name = ""]) => sourceName(name)),
	);
	let rest = "",
		at = 0;
	for (const block of codeBlocks(text)) {
		rest += text.slice(at, block.from) + keep(block.code);
		at = block.to;
	}
	return (rest + text.slice(at))
		.replace(literal, (_all, _marks, code, address, mark) =>
			keep(code ?? address ?? mark),
		)
		.replace(/^(?:[ \t]*(?:```|~~~|:::).*|[ \t:|-]+)$/gm, "")
		.replace(tags, " ")
		.replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+\.[ \t]+)/gm, "")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/!?\[([^[\]]*)\](?:\[([^[\]]*)\]|(?!:))/g, (all, words, name) =>
			sources.has(sourceName(name || words)) ? words : all,
		)
		// Inside a word, as in "file_name", it is no mark.
		.replace(
			/(?<![\p{L}\p{N}_])(_{1,3})([^\s_|](?:[^_|\n]*[^\s_|])?)\1(?![\p{L}\p{N}_])/gu,
			"$2",
		)
		.replace(/`+/g, "")
		.replace(/[\s|]+/g, " ")
		.replace(/(\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
		.replace(/\*(?=\S)(.+?)(?<=\S)\*/g, "$1")
		.replace(/\ue000(\d+)\ue000/g, (_all, index) => kept[index] ?? "")
		.replace(/\s+/g, " ")
		.trim();
}
/** The start of a text. */
export const brief = (text: string, size = 98) =>
	text.length > size
		? // A cut can fall inside a surrogate pair.
			text.slice(0, size - 1).replace(/[\ud800-\udbff]$/, "").trimEnd() + "…"
		: text;
