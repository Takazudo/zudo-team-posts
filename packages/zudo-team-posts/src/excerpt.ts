import { entity } from "./content.js";
import { componentNames, tagRest } from "./notation.js";

/** Code, an escaped sign, a sign's name, or a tag. In a tag a backslash escapes nothing. */
const literal = new RegExp(
	"(?<!`)(`+)(?!`)(.+?)(?<!`)\\1(?!`)|\\\\([!-/:-@[-`{-~]|$)|&#?\\w{1,32};|" +
		`</?(?:${componentNames.join("|")})${tagRest}>`,
	"gm",
);
// The words can hold brackets but no link, an address parentheses, as in
// "https://example.com/Fold_(paper)", and a title both.
const link = String.raw`\[((?:[^[\]]|\[[^[\]]*\](?!\())*)\]\(\s*(?:<[^<>\n]*>|(?:[^\s()<>]|\([^\s()]*\))*)(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)`;
const images = new RegExp("!" + link, "g"),
	links = new RegExp(link, "g");
/** The first line of a block of code, also in a quotation or after a list mark. */
const opening =
	/^([ \t]*(?:(?:(?:[-*+]|\d+[.)])[ \t]+)*>[ \t]*){0,9})(?:(?:(?:[-*+]|\d+[.)])[ \t]+)+(?=`))?(```+|~~~+(?!~))[^`\n]*\n/gm;
/** Finds the blocks of code in a text. The last one can end with the text. */
function codeBlocks(text: string) {
	const blocks: { from: number; start: number; end: number; to: number; quote: string }[] = [];
	const lone: { size: number; until: number }[] = [];
	let to = 0;
	for (const { 0: line, 1: marks, 2: mark, index: from } of text.matchAll(opening)) {
		const depth = marks.split(">").length - 1;
		const before = lone[depth];
		if (from < to || (mark[0] === "~" && from < before?.until && mark.length >= before.size))
			continue;
		const start = from + line.length;
		const quote = `(?:[ \\t]*>){${depth}}`;
		// The code in a quotation ends with it.
		const last = new RegExp(
			`^(?!${quote})|^${quote}[ \\t]*${mark[0]}{${mark.length},}[ \\t]*$`,
			"gm",
		);
		last.lastIndex = start;
		const found = last.exec(text);
		const end = found?.index ?? text.length;
		// A "~~~" without an end is a line of text.
		if (!found?.[0] && mark[0] === "~") lone[depth] = { size: mark.length, until: end };
		else {
			to = end + (found?.[0].length ?? 0);
			blocks.push({ from, start, end, to, quote });
		}
	}
	return blocks;
}
/** A table: its header, the line below it, and the rows until an empty line, also in a quotation. */
const table =
	/^(?=.*\|)(.*\n)([ \t>]*(?=[|:]|-\S)(?=[ \t|:]*-)[ \t|:-]+)$((?:\n(?=[ \t>]*[^\s>]).*)*)/gm;
const columns = (row: string) =>
	row
		.replace(/^[ \t>]+/, "")
		.trim()
		.replace(/^\||(?<!\\)\|$/g, "")
		.split(/(?<!\\)\|/).length;
/** The address of links such as "[words][name]". */
const source =
	/^ {0,3}\[([^[\]]+)\]:[ \t]*<?https:\/\/\S+(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*$/gim;
const sourceName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
/**
 * The words of a piece of Markdown on one line, without its notation. Code stays as written.
 * The piece can begin or end in a block of code, and the sources of its links can stand elsewhere.
 */
export function plainText(text: string, from = 0, to = text.length) {
	const kept: string[] = [];
	const keep = (words: string) => "\ue000" + (kept.push(words) - 1) + "\ue000";
	const sources = new Set(
		Array.from(text.matchAll(source), ([, name = ""]) => sourceName(name)),
	);
	// Of the same length, so that every place in the text stays the same.
	const cells = (rows: string) =>
		rows.replaceAll("\\|", "\ue002|").replace(/(?<!\ue002)\|/g, "\ue001");
	const prose = text.replace(table, (all, head, line, rows) =>
		// The numbers of columns can differ when both lines begin with a "|".
		/^\s*\|.*\n\s*\|/.test(head + line) || columns(head) === columns(line)
			? cells(head) + " ".repeat(line.length) + cells(rows)
			: all,
	);
	let words = "",
		at = from;
	for (const block of codeBlocks(text)) {
		if (block.to <= from || block.from >= to) continue;
		const code = text.slice(Math.max(block.start, from), Math.min(block.end, to));
		words +=
			prose.slice(at, block.from) +
			keep(code.replace(new RegExp(`^${block.quote}[ \\t]?`, "gm"), "")) +
			"\n";
		at = block.to;
	}
	return (words + prose.slice(at, to))
		.replace(/^(?:[ \t]*>)+[ \t]?/gm, "")
		.replace(literal, (all, _marks, code, sign) =>
			all.startsWith("<") ? " " : keep(code ?? sign ?? entity(all)),
		)
		// A fence, a line across the page, and an empty item.
		.replace(/^[ \t]*(?:(?:```|~~~|:::).*|([-*_])(?:[ \t]*\1){2,}[ \t]*|-[ \t]*)$/gm, "")
		// The empty line keeps the marks of an item, a heading or a cell apart from those of the next one.
		.replace(
			/^[ \t]*(?:(?:>[ \t]?|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)+(?:#{1,6}[ \t]+)?|#{1,6}[ \t]+)/gm,
			"\n",
		)
		.replaceAll("\ue001", "\n\n")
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
		.replace(/\ue000(\d+)\ue000/g, (_all, index) => kept[index] ?? "")
		.replaceAll("\ue002", "")
		.replace(/\s+/g, " ")
		.trim();
}
/** The start of a text. */
export const brief = (text: string, size = 98) =>
	text.length > size
		? // A cut can fall inside a surrogate pair.
			text.slice(0, size - 1).replace(/[\ud800-\udbff]$/, "").trimEnd() + "…"
		: text;
