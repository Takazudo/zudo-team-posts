import { entity } from "./content.js";
import { componentNames, tagRest } from "./notation.js";

/** Code, an escaped sign, a sign's name, or a tag. In a tag a backslash escapes nothing. */
const literal = new RegExp(
	"(?<!`)(`+)(?!`)(.+?)(?<!`)\\1(?!`)|\\\\([!-/:-@[-`{-~]|$)|&#?\\w{1,32};|" +
		`</?(?:${componentNames.join("|")})${tagRest}>`,
	"gm",
);
// The words can hold brackets, an address parentheses, as in "https://example.com/Fold_(paper)", and a title both.
const link = String.raw`\[((?:[^[\]]|\[[^[\]]*\])*)\]\(\s*(?:<[^<>\n]*>|(?:[^\s()<>]|\([^\s()]*\))*)(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)`;
const images = new RegExp("!" + link, "g"),
	links = new RegExp(link, "g");
/** The first line of a block of code. It can begin with a list mark. */
const opening = /^[ \t]*(?:(?:(?:[-*+]|\d+[.)])[ \t]+)+(?=`))?(```+|~~~+(?!~))[^`\n]*\n/gm;
/** Finds the blocks of code in a text. The last one can end with the text. */
export function codeBlocks(text: string) {
	const blocks: { from: number; to: number; mark: string; code: string; closed: boolean }[] = [];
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
			blocks.push({ from, to, mark, code: text.slice(start, end?.index), closed: !!end });
		}
	}
	return blocks;
}
/** The address of links such as "[words][name]". */
const source =
	/^ {0,3}\[([^[\]]+)\]:[ \t]*<?https:\/\/\S+(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*$/gim;
const sourceName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
/**
 * The words of a piece of Markdown on one line, without its notation. Code stays as written.
 * The sources of its links can stand elsewhere in the whole text.
 */
export function plainText(text: string, whole = text) {
	const kept: string[] = [];
	const keep = (words: string) => "\ue000" + (kept.push(words) - 1) + "\ue000";
	const sources = new Set(
		Array.from(whole.matchAll(source), ([, name = ""]) => sourceName(name)),
	);
	const withoutCode = (part: string, blocks: ReturnType<typeof codeBlocks>) => {
		let rest = "",
			at = 0;
		for (const block of blocks) {
			rest += part.slice(at, block.from) + keep(block.code);
			at = block.to;
		}
		return rest + part.slice(at);
	};
	return withoutCode(text, codeBlocks(text))
		.replace(/^(?:[ \t]*>.*\n?)+/gm, (quote) => {
			const words = quote.replace(/^(?:[ \t]*>)+[ \t]?/gm, "");
			// In a piece of a post, a mark without an end can be the end of code that began before it.
			return withoutCode(words, codeBlocks(words).filter(({ closed }) => closed));
		})
		.replace(literal, (all, _marks, code, sign) =>
			all.startsWith("<") ? " " : keep(code ?? sign ?? entity(all)),
		)
		.replace(/^(?:[ \t]*(?:```|~~~|:::).*|[ \t:|*_-]+)$/gm, "")
		// The empty line keeps the marks of an item, a heading or a cell apart from those of the next one.
		.replace(
			/^[ \t]*(?:(?:>[ \t]?|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)+(?:#{1,6}[ \t]+)?|#{1,6}[ \t]+)/gm,
			"\n",
		)
		.replace(/^[ \t]*\|.*/gm, (row) => row.replaceAll("|", "\n\n"))
		.replace(images, "$1")
		.replace(links, "$1")
		.replace(/<(https:\/\/[^\s<>]+)>/gi, "$1")
		.replace(/!?\[([^[\]]*)\](?:\[([^[\]]*)\]|(?!:))/g, (all, words, name) =>
			sources.has(sourceName(name || words)) ? words : all,
		)
		// It is no mark in a word, as in "file_name", or in an address.
		.replace(
			/(?<![\p{L}\p{N}_/.=&?#%+:~-])(_{1,3})([^\s_](?:[^_\n]*[^\s_])?)\1(?![\p{L}\p{N}_/])/gu,
			"$2",
		)
		.replace(/(\*\*|~~)(?=\S)((?:(?!\1).|\n(?!\s*\n))+?)(?<=\S)\1/g, "$2")
		.replace(
			/(?<!\*)\*(?=[^\s*])((?:[^\n*]|\*{2,}(?!\*)|(?<=\s)\*(?=\s)|\n(?!\s*\n))+?)(?<=[^\s*])\*(?!\*)/g,
			"$1",
		)
		.replace(/`+/g, "")
		.replace(/[\s|]+/g, " ")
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
