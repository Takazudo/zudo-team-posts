import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { createLowlight } from "lowlight";
import { limits } from "./notation.js";

const lowlight = createLowlight({
	bash,
	css,
	diff,
	go,
	ini,
	javascript,
	json,
	markdown,
	python,
	rust,
	scss,
	sql,
	typescript,
	xml,
	yaml,
});
const aliases: Record<string, string[]> = {
	bash: ["sh", "shell", "zsh", "console"],
	diff: ["patch"],
	go: ["golang"],
	ini: ["toml", "conf"],
	javascript: ["js", "jsx", "mjs", "cjs"],
	json: ["jsonc", "json5"],
	markdown: ["md", "mdx"],
	python: ["py"],
	rust: ["rs"],
	typescript: ["ts", "tsx", "mts", "cts"],
	xml: ["html", "svg", "xhtml", "vue"],
	yaml: ["yml"],
};
const languages = new Map(
	lowlight
		.listLanguages()
		.flatMap((name) =>
			[name, ...(aliases[name] ?? [])].map((alias) => [alias, name] as const),
		),
);
/** Every accepted language name, for the guide. */
export const languageNames = [...languages.keys()].sort();

// zudo-doc's nine syntax roles.
const roles: Record<string, string> = {
	comment: "comment",
	quote: "comment",
	string: "string",
	regexp: "string",
	"char.escape": "string",
	number: "number",
	literal: "number",
	symbol: "number",
	keyword: "keyword",
	"selector-tag": "keyword",
	section: "keyword",
	doctag: "keyword",
	meta: "keyword",
	title: "callable",
	built_in: "callable",
	type: "type",
	class_: "type",
	attr: "name",
	attribute: "name",
	property: "name",
	variable: "name",
	"template-variable": "name",
	name: "name",
	"selector-class": "name",
	"selector-id": "name",
	"selector-attr": "name",
	"selector-pseudo": "name",
	addition: "inserted",
	deletion: "deleted",
};
export type Token = { role: string; text: string };

/** Splits code into runs with a syntax role, or null for plain code. */
export function highlight(code: string, language: string): Token[] | null {
	const name = languages.get(language.toLowerCase());
	if (!name || code.length > limits.highlight) return null;
	// Several grammars take quadratic time on one very long word.
	if (code.split("\n").some((line) => line.length > limits.highlightLine))
		return null;
	// In a script or style without an end, the html grammar reads the rest again at each further one.
	// The JavaScript grammars use it for JSX and html`…`.
	const open = (tag: string) =>
		Math.max(
			...code
				.split(new RegExp(`</${tag}>`, "i"))
				.map((part) => part.split(new RegExp(`<${tag}[\\s>]`, "i")).length - 1),
		);
	if (
		["xml", "javascript", "typescript"].includes(name) &&
		(open("script") + open("style")) * code.length > 200_000
	)
		return null;
	const out: Token[] = [];
	type Node = ReturnType<typeof lowlight.highlight>["children"][number];
	const walk = (nodes: Node[], role: string, depth: number): boolean => {
		if (depth > 100) return false;
		for (const node of nodes) {
			if (node.type === "text") {
				const last = out.at(-1);
				if (last?.role === role) last.text += node.value;
				else out.push({ role, text: node.value });
			} else if (node.type === "element") {
				const names = (node.properties.className as string[]).map((c) =>
					c.replace(/^hljs-/, ""),
				);
				// "title class_" is a type and "title function_" is callable.
				const own = names.includes("class_")
					? "type"
					: names[0] === "subst"
						? ""
						: (roles[names[0]] ?? role);
				if (!walk(node.children as Node[], own, depth + 1)) return false;
			}
		}
		return true;
	};
	// The ini grammar rescans the text ahead for every name, so it gets one line at a time.
	const parts =
		name === "ini"
			? code.split(/(?<=\n)/).map((line) => (line.length > 200 ? "" : line))
			: [code];
	if (code && parts.includes("")) return null;
	const read = parts.every((part) =>
		walk(lowlight.highlight(name, part).children, "", 0),
	);
	// The css grammar adds a line break after a "[" that stays open, as in css`a[b=${c}]`.
	return read && out.map(({ text }) => text).join("") === code ? out : null;
}
