import MarkdownIt from "markdown-it/browser";
import type { StateBlock, Token } from "markdown-it/browser";
import cjkFriendly from "markdown-it-cjk-friendly";
import {
	componentNames,
	directiveNames,
	limits,
	notation,
	tagRest,
	type Notation,
	type Variant,
} from "./notation.js";

export type Inline =
	| { kind: "text" | "code"; text: string }
	| { kind: "break" }
	| { kind: "strong" | "emphasis" | "strike"; children: Inline[] }
	| { kind: "link" | "asset"; target: string; children: Inline[] }
	| { kind: "image"; target: string; text: string };
export type Code = {
	kind: "code";
	text: string;
	language: string;
	title: string;
};
export type Tab = {
	label: string;
	value: string;
	selected: boolean;
	children: Block[];
};
export type Block =
	| {
			kind: "heading";
			depth: number;
			id: string;
			text: string;
			children: Inline[];
	  }
	/** `tight` marks the text of a compact list item, which has no spacing. */
	| { kind: "paragraph"; text: string; tight: boolean; children: Inline[] }
	| Code
	| { kind: "quote"; children: Block[] }
	| {
			kind: "list";
			ordered: boolean;
			start: number;
			items: { checked: boolean | null; children: Block[] }[];
	  }
	| {
			kind: "table";
			align: ("left" | "center" | "right" | null)[];
			head: Inline[][];
			rows: Inline[][][];
	  }
	| { kind: "rule" }
	| {
			kind: "admonition";
			variant: Variant;
			label: string;
			children: Block[];
	  }
	| { kind: "details"; label: string; children: Block[] }
	| { kind: "tabs"; group: number; groupId?: string; items: Tab[] }
	/** An image or a private file alone on its line. */
	| { kind: "image" | "asset"; target: string; text: string };
export type Heading = Extract<Block, { kind: "heading" }>;

export class ArticleError extends Error {
	constructor(
		public code:
			| "invalid"
			| "unavailable"
			| "stale"
			| "replay"
			| "in-use"
			| "codec"
			/** Artifacts isn't set up, so nothing can be saved. */
			| "setup"
			/** The Save didn't happen. Trying again is safe. */
			| "unsaved"
			/** Nobody knows yet whether the Save happened. The same request finds out. */
			| "checking"
			/** Git holds versions that the database doesn't know. */
			| "stopped"
			/** The text of an old version is in Git only, and Git didn't answer. */
			| "unread",
		message: string = code,
	) {
		super(message);
	}
}
/** For a text with an image that its writer may not use. Doesn't tell whether the image exists. */
export const unusableImage = () =>
	new ArticleError(
		"unavailable",
		"An image in this text belongs to somebody else or was deleted. Insert it yourself or remove it",
	);
export function check(value: unknown, field: string): asserts value {
	if (!value) throw new ArticleError("invalid", field);
}
export const identifier = /^[a-zA-Z0-9_-]{1,80}$/;

const components = new Map(notation.map((n) => [n.name, n]));
const directives = new Map(
	notation.flatMap((n) => (n.directive ? [[n.directive, n] as const] : [])),
);
// CommonMark's HTML block tags, plus embedded content authors often paste.
const htmlTags = new Set(
	(
		"address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link main menu menuitem meta nav noframes ol optgroup option p param script search section style summary table tbody td template textarea tfoot th thead title tr track ul pre " +
		"audio br button canvas embed img input object svg video"
	).split(" "),
);

type Attributes = Record<string, string | true>;
type Env = {
	/** Source line of each normalized line. */
	origin: number[];
	parents: string[];
	references: Record<string, unknown>;
	/** Labels of the definitions that a link or image points to. */
	used: Set<string>;
	/** Lines on which an open ~~~ is known to have no end. */
	unclosed?: { from: number; to: number; indent: number; length: number };
	/** By nesting level: before line `to`, no "~~~" of this length or more has an end. */
	lone: Map<number, { to: number; length: number }>;
	/** The line after one or more definitions whose addresses aren't allowed. */
	refused?: number;
};
const envOf = (state: StateBlock) => state.env as unknown as Env;

function reject(env: Env, line: number, message: string): never {
	throw new ArticleError(
		"invalid",
		`Line ${(env.origin[line] ?? line) + 1}: ${message}`,
	);
}
const list = (names: string[]) => names.join(", ");

/** https without credentials. */
function external(href: string) {
	if (!/^https:\/\/[^\\]+$/i.test(href) || !URL.canParse(href)) return false;
	const { username, password } = new URL(href);
	return !username && !password;
}
const allowedTarget = (href: string) =>
	/^#[^\s]+$/.test(href) ||
	/^asset:[a-zA-Z0-9_-]{1,80}$/.test(href) ||
	external(href);

export const entity = (text: string) => md.utils.unescapeAll(text);

function attributes(
	env: Env,
	line: number,
	{ name, attributes: known }: Notation,
	source: string,
) {
	const values: Attributes = {};
	const usage = known.map((a) =>
		a.type === "flag" ? a.name : `${a.name}="…"`,
	);
	let rest = source.trim();
	while (rest) {
		const match = rest.match(
			/^([A-Za-z][\w-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?(?=\s|$)/,
		);
		if (!match)
			reject(
				env,
				line,
				/^[A-Za-z][\w-]*\s*=/.test(rest)
					? `Write ${name} attributes as quoted text, for example ${usage[0]}. Expressions in { } are not supported`
					: `Cannot read the attributes of ${name}. It accepts: ${list(usage)}`,
			);
		const attribute = known.find(
			(a) => a.name === match[1] || a.alias === match[1],
		);
		if (!attribute)
			reject(
				env,
				line,
				`${name} has no attribute "${match[1]}". It accepts: ${list(usage)}`,
			);
		if (Object.hasOwn(values, attribute.name))
			reject(env, line, `Write ${attribute.name} only once on ${name}`);
		const raw = match[2] ?? match[3];
		if (attribute.type === "flag") {
			if (raw !== undefined)
				reject(env, line, `Write ${attribute.name} without a value`);
			values[attribute.name] = true;
		} else {
			if (raw === undefined)
				reject(env, line, `Write ${attribute.name}="…" with quoted text`);
			const value = entity(raw).trim();
			if (attribute.type === "id" && !identifier.test(value))
				reject(
					env,
					line,
					`${attribute.name} takes 1 to 80 letters, digits, hyphens or underscores`,
				);
			if (!value || value.length > limits.text)
				reject(
					env,
					line,
					`${attribute.name} needs 1 to ${limits.text} characters`,
				);
			values[attribute.name] = value;
		}
		rest = rest.slice(match[0].length).trimStart();
	}
	for (const attribute of known)
		if (attribute.required && !Object.hasOwn(values, attribute.name))
			reject(
				env,
				line,
				`Add ${attribute.name}="…" to ${name}, for example <${name} ${attribute.name}="Example">`,
			);
	return values;
}

const lineOf = (state: StateBlock, line: number) =>
	state.src
		.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line])
		.trimEnd();
/** Code can start on the line of a list mark, as in "1. ```sh". A "~~~" there is often a decoration. */
const fenceStart = /^(?:(?:[-*+]|\d{1,9}[.)])\s+)*(`{3,})[^`]*$|^(~{3,})/;
const componentStart = new RegExp(`^<([A-Z][A-Za-z]*)${tagRest}>$`);
const endsFence = (text: string, mark: string) =>
	text.startsWith(mark) && !text.replaceAll(mark[0], "");

function openCode(env: Env, line: number, mark: string): never {
	return reject(
		env,
		line,
		`The code block is not closed. Add ${mark} on its own line after the code`,
	);
}
/** Finds the line that closes a block, skipping fenced code. */
function closing(
	state: StateBlock,
	start: number,
	end: number,
	[opening, last]: [string, string],
	step: (text: string) => boolean,
) {
	const env = envOf(state);
	const outside = (line: number) =>
		!state.isEmpty(line) && state.sCount[line] < state.blkIndent;
	let line = start + 1;
	for (; line < end && !outside(line); line++) {
		const text = lineOf(state, line);
		const fence = text.match(fenceStart);
		const mark = fence?.[1] ?? fence?.[2] ?? "";
		const lone = env.lone.get(state.level);
		if (
			!mark ||
			(mark[0] === "~" &&
				lone &&
				line < lone.to &&
				mark.length >= lone.length)
		) {
			if (step(text)) return line;
			continue;
		}
		let to = line + 1;
		while (to < end && !outside(to) && !endsFence(lineOf(state, to), mark))
			to++;
		if (to < end && !outside(to)) line = to;
		else if (mark[0] === "`") openCode(env, line, mark);
		// A "~~~" without an end is a line of text.
		else env.lone.set(state.level, { to, length: mark.length });
	}
	const next = `line ${(env.origin[line] ?? line) + 1}`;
	return reject(
		env,
		start,
		line < end && state.blkIndent
			? `${opening} is not closed inside the list item, which ends at ${next}. Indent every line down to ${last} as far as ${opening}, or add ${last} before ${next}`
			: `${opening} is not closed. Add ${last} on its own line after the content`,
	);
}

/** Reads the lines between an opening and a closing line as blocks. */
function body(
	state: StateBlock,
	component: Notation,
	values: Attributes,
	start: number,
	close: number,
) {
	const env = envOf(state);
	if (env.parents.length >= limits.depth)
		reject(env, start, `Nest blocks at most ${limits.depth} levels deep`);
	const open = state.push("component_open", "", 1);
	open.map = [start, close + 1];
	open.meta = { component, values };
	const { lineMax, parentType } = state;
	state.lineMax = close;
	state.parentType = "root";
	env.parents.push(component.name);
	if (component.kind === "tabs") {
		for (let line = start + 1; line < close; ) {
			if (state.isEmpty(line)) {
				line++;
				continue;
			}
			if (!/^<TabItem(?:\s|>)/.test(lineOf(state, line)))
				reject(
					env,
					line,
					'Tabs holds only <TabItem label="…"> blocks. Move this line into a TabItem or out of Tabs',
				);
			element(state, line, close, false);
			line = state.line;
		}
	} else state.md.block.tokenize(state, start + 1, close);
	env.parents.pop();
	state.lineMax = lineMax;
	state.parentType = parentType;
	state.push("component_close", "", -1);
	state.line = close + 1;
}

/** `<Name …>` on its own line, or `<Name …>text</Name>` in one line. */
function element(
	state: StateBlock,
	start: number,
	end: number,
	silent: boolean,
) {
	const text = lineOf(state, start);
	if (text[0] !== "<") return false;
	const env = envOf(state);
	const tag = text.match(/^<(\/?)([A-Za-z][\w.:-]*)(?=[\s/>]|$)/);
	const name = tag?.[2] ?? "";
	const component = components.get(name);
	const html =
		htmlTags.has(name.toLowerCase()) && !component
			? `<${name}>`
			: /^<(?:!--|![A-Z]|\?)/.test(text)
				? "HTML comments and declarations"
				: "";
	// A phone begins `<https://…>` with a capital letter.
	if (!html && (!/^[A-Z]/.test(name) || /^https?:$/i.test(name))) return false;
	if (silent) return true;
	if (html)
		reject(
			env,
			start,
			`HTML is not supported (${html}). Use Markdown or one of: ${list(componentNames)}. To show it as text, put it in a code block`,
		);
	if (!component)
		reject(
			env,
			start,
			`Unknown component <${name}>. Use one of: ${list(componentNames)}. To show it as text, put it in backticks or a code block`,
		);
	if (tag?.[1])
		reject(env, start, `</${name}> has no opening <${name}> before it`);
	const opening = text.match(
		/^<[A-Za-z]+((?:\s+[A-Za-z][\w-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>(.*)$/,
	);
	if (!opening) {
		// Names the attribute at fault when the tag itself is complete.
		const inner = text.match(/^<[A-Za-z]+(\s[^>]*[^/>])\/?>/);
		if (inner) attributes(env, start, component, inner[1]);
		reject(
			env,
			start,
			`Write the whole <${name} …> tag on one line and end it with >`,
		);
	}
	const [, source, empty, rest] = opening;
	if (empty)
		reject(
			env,
			start,
			`${name} needs content. Write <${name}>, the content and </${name}> on separate lines`,
		);
	const parent = env.parents.at(-1);
	if (component.kind === "tab" && parent !== "Tabs")
		reject(env, start, "Put TabItem directly inside Tabs");
	if (
		(component.kind === "tabs" || component.kind === "codes") &&
		env.parents.some((p) => p === "Tabs" || p === "CodeGroup")
	)
		reject(
			env,
			start,
			`${component.name} cannot be placed inside Tabs or CodeGroup. Use Details or headings there`,
		);
	const values = attributes(env, start, component, source);
	const end_ = `</${name}>`;
	if (rest) {
		if (!rest.endsWith(end_) || component.children !== "Markdown")
			reject(
				env,
				start,
				`Put the content of <${name}> and ${end_} on their own lines`,
			);
		const content = rest.slice(0, -end_.length).trim();
		const open = state.push("component_open", "", 1);
		open.map = [start, start + 1];
		open.meta = { component, values };
		if (content) {
			state.push("paragraph_open", "p", 1).map = [start, start + 1];
			const inline = state.push("inline", "", 0);
			inline.content = content;
			inline.map = [start, start + 1];
			inline.children = [];
			state.push("paragraph_close", "p", -1);
		}
		state.push("component_close", "", -1);
		state.line = start + 1;
		return true;
	}
	let depth = 1;
	const opens = new RegExp(`^<${name}${tagRest}>$`);
	const closes = new RegExp(`^</${name}\\s*>$`);
	const close = closing(state, start, end, [`<${name}>`, end_], (line) => {
		if (closes.test(line)) depth--;
		else if (opens.test(line)) depth++;
		return !depth;
	});
	body(state, component, values, start, close);
	return true;
}

/** `:::name[Title]` … `:::` */
function directive(
	state: StateBlock,
	start: number,
	end: number,
	silent: boolean,
) {
	const text = lineOf(state, start);
	const opening = text.match(/^(:{3,})\s*([A-Za-z][\w-]*)(.*)$/);
	if (!opening) return false;
	if (silent) return true;
	const env = envOf(state);
	const [, colons, name, rest] = opening;
	const component = directives.get(name.toLowerCase());
	if (!component)
		reject(
			env,
			start,
			`Unknown block :::${name}. Use one of: ${list(directiveNames)}`,
		);
	const label = rest.match(/^\s*\[(.*)\]\s*$/)?.[1].trim();
	const titled = component.attributes.some((a) => a.name === "title");
	if (rest.trim() && (label === undefined || !titled))
		reject(
			env,
			start,
			titled
				? `Write the title in brackets: :::${name}[Title]`
				: `Write :::${name} alone on its line`,
		);
	if (label !== undefined && label.length > limits.text)
		reject(env, start, `Keep the title to ${limits.text} characters`);
	if (
		component.kind === "codes" &&
		env.parents.some((p) => p === "Tabs" || p === "CodeGroup")
	)
		reject(
			env,
			start,
			`${component.name} cannot be placed inside Tabs or CodeGroup. Use Details or headings there`,
		);
	const open = [colons.length];
	const close = closing(state, start, end, [colons + name, colons], (line) => {
		const mark = line.match(/^(:{3,})\s*([A-Za-z])?/);
		if (!mark) return false;
		if (mark[2]) open.push(mark[1].length);
		else if (
			!line.replaceAll(":", "") &&
			mark[1].length >= open[open.length - 1]
		)
			open.pop();
		return !open.length;
	});
	body(state, component, label ? { title: entity(label) } : {}, start, close);
	return true;
}

const md = new MarkdownIt({
	html: false,
	linkify: true,
	breaks: true,
	maxNesting: 100,
}).use(cjkFriendly);
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false });
for (const schema of ["http:", "ftp:", "mailto:", "//"])
	md.linkify.add(schema, null);
const { linkify } = new MarkdownIt();
/** An address in bold or struck words ends before their marks. */
const withoutMarks = (address: string) => address.replace(/([^*~\\])(?:\*|~~)+$/, "$1");
md.linkify.add("https:", {
	validate(text, at) {
		const [, start = "", next = ""] = /^([\x21-\x7e]*)(.?)/su.exec(text.slice(at)) ?? [];
		const bare = withoutMarks(start);
		// Japanese goes on right after an address, as in "https://example.com/aを見る".
		// After a slash it can belong to the path, but no word begins with を.
		const ends =
			next === "を" ||
			(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(next) &&
				(bare !== start || /[\w)-]/.test(start.slice(-1))));
		const length = linkify.testSchemaAt(
			ends ? text.slice(0, at + bare.length) : text,
			"https:",
			at,
		);
		return withoutMarks(text.slice(at, at + length)).length;
	},
});
// Indented lines and "text then ---" were plain text before Markdown support.
md.disable(["code", "lheading", "html_block", "html_inline"]);
// A rejected target must reach the converter, which names its line. A
// definition with one stays visible as text instead.
let definitions = true;
md.validateLink = (href) => !definitions || allowedTarget(href);
md.core.ruler.after("block", "definitions_done", () => {
	definitions = false;
	return true;
});
const alt = { alt: ["paragraph", "reference", "blockquote", "list"] };
md.block.ruler.before("table", "component", element, alt);
md.block.ruler.before("table", "directive", directive, alt);
function original(name: string) {
	const only = new MarkdownIt();
	only.block.ruler.enableOnly(name);
	return only.block.ruler.getRules("")[0] as Parameters<
		typeof md.block.ruler.at
	>[1];
}
const fence = original("fence");
const reference = original("reference");
/** Also with an address that isn't allowed. "[Mina]: yes" is part of a conversation. */
const defines = (line: string) => {
	const [, label, address] =
		/^\[((?:\\.|[^[\]\\])+)\]:\s*(\S+)(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?$/.exec(
			line,
		) ?? [];
	return !!address && (/^\d+$/.test(label ?? "") || /[:/]|\.\w/.test(address));
};
// A definition that nothing uses was a visible line in stored articles.
md.block.ruler.at(
	"reference",
	(state, start, end, silent) => {
		const env = envOf(state);
		// Only one whose address isn't allowed begins a paragraph. The next ones still count.
		if (silent && env.refused !== start) return false;
		if (!reference(state, start, end, silent)) {
			if (defines(lineOf(state, start))) env.refused = start + 1;
			return false;
		}
		if (silent) return true;
		const token = state.push("definition", "", 0);
		token.map = [start, state.line];
		token.content = state.getLines(start, state.line, state.blkIndent, false);
		return true;
	},
	{ alt: ["paragraph"] },
);
md.block.ruler.at(
	"fence",
	(state, start, end, silent) => {
		const count = state.tokens.length;
		const env = envOf(state);
		const { unclosed } = env;
		const length = lineOf(state, start).match(/^~{3,}/)?.[0].length ?? 0;
		if (
			unclosed &&
			length >= unclosed.length &&
			start > unclosed.from &&
			start < unclosed.to &&
			state.blkIndent === unclosed.indent
		)
			return false;
		if (!fence(state, start, end, silent)) return false;
		if (silent) return true;
		const { markup } = state.tokens[count];
		const last = lineOf(state, state.line - 1);
		if (
			state.line - 1 > start &&
			last.startsWith(markup) &&
			!last.replaceAll(markup[0], "")
		)
			return true;
		if (markup[0] === "`") openCode(env, start, markup);
		// A lone ~~~ is a decorative line in stored articles.
		state.tokens.length = count;
		env.unclosed = {
			from: start,
			to: state.line,
			indent: state.blkIndent,
			length,
		};
		state.line = start;
		return false;
	},
	alt,
);

const indentOf = (line: string) => line.length - line.trimStart().length;
/** The same in columns. A tab reaches to the next multiple of four. */
function columnOf(line: string) {
	let at = 0;
	for (const space of line.slice(0, indentOf(line))) at += space === "\t" ? 4 - (at % 4) : 1;
	return at;
}

/**
 * Finds the end of each fence and moves blocks whose content is written further
 * left than their first line, which Markdown would end early inside a list.
 */
export function closings(lines: string[]) {
	const close = new Map<number, number>();
	const missing = { "`": Infinity, "~": Infinity };
	const align = (from: number, to: number) => {
		const indent = indentOf(lines[from]);
		// Padding multiplies the text, so only plausible list indents are moved.
		if (!indent || indent > 40) return;
		let least = indent;
		for (let i = from + 1; i <= to && least >= indent; i++)
			if (lines[i].trim()) least = Math.min(least, indentOf(lines[i]));
		if (least >= indent) return;
		const pad = lines[from].slice(0, indent);
		for (let i = from + 1; i < to; i++) if (lines[i]) lines[i] = pad + lines[i];
		lines[to] = pad + lines[to].trim();
	};
	/** Moves code into the column of its fence, which can stand after a list mark. */
	const follow = (from: number, to: number) => {
		const mark = lines[from].match(/^\s*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)+/)?.[0];
		const indent = columnOf(mark ? mark.replace(/\S/g, " ") + "." : lines[from]);
		if (!indent || indent > 40) return;
		const pad = mark ? " ".repeat(indent) : lines[from].slice(0, indentOf(lines[from]));
		const written = (line: string) => /[^ \t]/.test(line);
		const code = lines.slice(from + 1, to).filter(written);
		const first = code[0] ?? "";
		// Only what all lines begin with goes away, so they keep their places to each other.
		let shared = 0;
		while (
			/[ \t]/.test(first[shared] ?? "") &&
			columnOf(first.slice(0, shared + 1)) <= indent &&
			code.every((line) => line[shared] === first[shared])
		)
			shared++;
		for (let i = from + 1; i < to; i++)
			if (written(lines[i])) lines[i] = pad + lines[i].slice(shared);
		// One tab is enough for an end that spaces would put there.
		const short = (line: string) => columnOf(line) < indent || indentOf(line) < pad.length;
		if (mark || [...code, lines[to]].some(short)) lines[to] = pad + lines[to].trim();
	};
	const ends = new Map<string, number[]>();
	let aligned = -1;
	for (const [i, line] of lines.entries()) {
		const name = line.match(/^\s*<\/([A-Z][A-Za-z]*)>\s*$/)?.[1];
		if (!name) continue;
		if (!ends.has(name)) ends.set(name, []);
		ends.get(name)?.push(i);
	}
	for (let i = 0; i < lines.length; i++) {
		const text = lines[i].trim();
		const open = text.match(fenceStart);
		if (open) {
			const mark = open[1] ?? open[2];
			const char = mark[0] as "`" | "~";
			if (mark.length >= missing[char]) continue;
			let end = i + 1;
			while (end < lines.length && !endsFence(lines[end].trim(), mark)) end++;
			if (end === lines.length) {
				missing[char] = mark.length;
				continue;
			}
			follow(i, end);
			close.set(i, end);
			i = end;
			continue;
		}
		const name = text.match(componentStart)?.[1];
		if (!name || !components.has(name) || i <= aligned) continue;
		const end = ends.get(name)?.find((line) => line > i);
		if (!end) continue;
		align(i, end);
		aligned = end;
	}
	return close;
}

/**
 * Stored articles ignored indentation, ended a table at the first line without
 * a leading pipe and accepted a full-width space after heading marks. Lines
 * outside lists keep that behavior.
 */
function normalize(source: string) {
	const lines: string[] = [],
		origin: number[] = [];
	let inList = false,
		inTable = false,
		fenced = "",
		strip = "";
	const input = source.replace(/\r\n?/g, "\n").split("\n");
	const close = closings(input);
	const push = (text: string, line: number) => {
		lines.push(text);
		origin.push(line);
	};
	for (const [index, line] of input.entries()) {
		const text = line.trim();
		if (fenced) {
			const ends = endsFence(text, fenced);
			if (ends) fenced = "";
			if (inList) push(line, index);
			else if (ends) push(text, index);
			else {
				let cut = 0;
				while (cut < strip.length && (line[cut] === strip[cut] || /[ \t]/.test(line[cut] ?? ""))) cut++;
				push(line.slice(cut), index);
			}
			continue;
		}
		if (!text) {
			inTable = false;
			push("", index);
			continue;
		}
		const indent = indentOf(line);
		if (/^(?:[-*+]|\d{1,9}[.)])(?:\s|$)/.test(text)) {
			if (!inList || !indent) inList = true;
		} else if (!indent) inList = false;
		const open = text.match(fenceStart);
		if (open && (open[1] || close.has(index))) {
			fenced = open[1] ?? open[2];
			strip = line.slice(0, indent);
		}
		if (inTable && !text.startsWith("|") && !inList) {
			push("", index);
			inTable = false;
		}
		if (
			text.startsWith("|") &&
			!inTable &&
			/^\|(?:\s*:?-+:?\s*\|)+$/.test(input[index + 1]?.trim() ?? "")
		) {
			inTable = true;
			// The separator did not have to match the number of columns.
			const cells = (row: string) =>
				row
					.trim()
					.replace(/^\||\|$/g, "")
					.split(/(?<!\\)\|/);
			const next = input[index + 1];
			const marks = cells(next);
			const columns = cells(text);
			if (marks.length !== columns.length)
				input[index + 1] =
					next.slice(0, indentOf(next)) +
					`|${columns.map((_, i) => marks[i] ?? "---").join("|")}|`;
		}
		push(
			inList ? line : text.replace(/^(#{1,6})[^\S \t]+(?=\S)/u, "$1 "),
			index,
		);
	}
	return { text: lines.join("\n"), origin };
}

/** The words of inline content, without markup. */
export function plainText(nodes: Inline[]): string {
	return nodes
		.map((node) =>
			node.kind === "break"
				? "\n"
				: "children" in node
					? plainText(node.children)
					: node.text,
		)
		.join("");
}

function convert(tokens: Token[], env: Env) {
	const assets = new Set<string>(),
		ids = new Set(["content", "save"]),
		repeats = new Map<string, number>();
	let at = 0,
		nodes = 0,
		headings = 0,
		group = 0,
		line = 0;
	const count = () => {
		if (++nodes > limits.nodes)
			throw new ArticleError(
				"invalid",
				"The article has too many elements. Split it into several posts",
			);
	};

	// Headings outside boxes take their ids first, as when boxes held plain text.
	const later: (() => void)[] = [];
	function name(heading: Heading, source: string, parents: string[]) {
		parents.length = heading.depth - 1;
		const slug =
			source
				.normalize("NFC")
				.toLowerCase()
				.replace(/[^\p{Letter}\p{Number}_-]+/gu, "-")
				.replace(/^-|-$/g, "") || "section";
		// Each ancestor already includes its resolved path and duplicate suffix.
		const parent = parents.filter(Boolean).at(-1);
		const base = [...(parent ? parent + "-" + slug : slug)]
			.slice(0, limits.id)
			.join("");
		let id = base,
			n = repeats.get(base) ?? 1;
		while (ids.has(id)) id = base + "-" + n++;
		repeats.set(base, n);
		ids.add(id);
		parents.push(id);
		heading.id = id;
	}

	function inline(source: Token[] | null): Inline[] {
		const root: Inline[] = [];
		const stack: Inline[][] = [root];
		const text = (value: string) => {
			if (!value) return;
			const siblings = stack[stack.length - 1];
			const last = siblings.at(-1);
			if (last?.kind === "text") last.text += value;
			else siblings.push({ kind: "text", text: value });
		};
		const nest = (kind: "strong" | "emphasis" | "strike") => {
			const siblings = stack[stack.length - 1];
			// Deeper marks add nothing a reader can see, and the tree stays shallow.
			if (stack.length > limits.depth) return stack.push(siblings);
			const children: Inline[] = [];
			siblings.push({ kind, children });
			stack.push(children);
		};
		const literal: boolean[] = [];
		for (const token of source ?? []) {
			if (token.type !== "text") count();
			switch (token.type) {
				case "text":
				case "text_special":
					text(token.content);
					break;
				case "code_inline":
					stack[stack.length - 1].push({ kind: "code", text: token.content });
					break;
				case "softbreak":
				case "hardbreak":
					line++;
					stack[stack.length - 1].push({ kind: "break" });
					break;
				case "strong_open":
					nest("strong");
					break;
				case "em_open":
					nest("emphasis");
					break;
				case "s_open":
					nest("strike");
					break;
				case "strong_close":
				case "em_close":
				case "s_close":
					stack.pop();
					break;
				case "link_open": {
					const href = String(token.attrGet("href") ?? "");
					const auto = token.info === "auto";
					if (!(auto ? external(href) : allowedTarget(href))) {
						// `<word:text>` is not a link here, so it stays as written.
						if (auto) {
							literal.push(true);
							if (token.markup === "autolink") text("<");
							break;
						}
						reject(
							env,
							line,
							"Links need an https:// address without a password, #heading in this article, or asset: with an ID",
						);
					}
					literal.push(false);
					const children: Inline[] = [];
					if (href.startsWith("asset:")) {
						const target = href.slice(6);
						assets.add(target);
						stack[stack.length - 1].push({ kind: "asset", target, children });
					} else
						stack[stack.length - 1].push({
							kind: "link",
							target: href,
							children,
						});
					stack.push(children);
					break;
				}
				case "link_close":
					if (literal.pop()) {
						if (token.markup === "autolink") text(">");
					} else stack.pop();
					break;
				case "image": {
					const src = String(token.attrGet("src") ?? "");
					if (!src.startsWith("asset:") || !allowedTarget(src))
						reject(
							env,
							line,
							"Images must be uploaded to zudo-team-posts first: ![Description](asset:ID). For an image elsewhere, write a normal link",
						);
					const target = src.slice(6);
					assets.add(target);
					stack[stack.length - 1].push({
						kind: "image",
						target,
						text: plainText(inline(token.children)),
					});
					break;
				}
				default:
					text(token.content);
			}
		}
		return root;
	}

	/** An image or file alone on its line stands on its own, as before. */
	function paragraph(children: Inline[], tight: boolean): Block[] {
		const out: Block[] = [];
		let run: Inline[] = [];
		const flush = () => {
			while (run[0]?.kind === "break") run.shift();
			while (run.at(-1)?.kind === "break") run.pop();
			if (run.length)
				out.push({
					kind: "paragraph",
					text: plainText(run),
					tight,
					children: run,
				});
			run = [];
		};
		let begin = 0;
		for (let i = 0; i <= children.length; i++) {
			if (i < children.length && children[i].kind !== "break") continue;
			const alone = children
				.slice(begin, i)
				.filter((node) => node.kind !== "text" || node.text.trim());
			const [only] = alone;
			if (
				alone.length === 1 &&
				(only.kind === "image" || only.kind === "asset")
			) {
				flush();
				out.push({
					kind: only.kind,
					target: only.target,
					text: only.kind === "image" ? only.text : plainText(only.children),
				});
			} else for (const node of children.slice(begin, i)) run.push(node);
			if (i < children.length) run.push(children[i]);
			begin = i + 1;
		}
		flush();
		return out;
	}

	function table(): Block {
		const align: ("left" | "center" | "right" | null)[] = [],
			rows: Inline[][][] = [];
		while (tokens[++at].type !== "table_close") {
			const token = tokens[at];
			if (token.map) line = token.map[0];
			if (token.type === "tr_open") rows.push([]);
			if (token.type === "th_open") {
				const style = String(token.attrGet("style") ?? "");
				align.push(
					(["left", "center", "right"] as const).find((a) =>
						style.endsWith(a),
					) ?? null,
				);
			}
			if (token.type === "inline") {
				count();
				rows[rows.length - 1].push(inline(token.children));
			}
		}
		return { kind: "table", align, head: rows[0], rows: rows.slice(1) };
	}

	function fenced(token: Token): Code {
		const info = token.info.trim();
		const title = info.match(/(?:^|\s)title=(?:"([^"]*)"|'([^']*)')/);
		const language = info.match(/^[^\s={}]+(?=[\s{]|$)/)?.[0] ?? "";
		return {
			kind: "code",
			text: token.content.replace(/\n$/, ""),
			language: language.slice(0, 40),
			title: entity(title?.[1] ?? title?.[2] ?? "").slice(0, limits.text),
		};
	}

	function component(open: Token, depth: number): Block {
		const { component, values } = open.meta as {
			component: Notation;
			values: Record<string, string>;
		};
		const start = open.map?.[0] ?? 0;
		if (component.kind === "tabs") {
			const items: Tab[] = [];
			group++;
			const set = group;
			while (tokens[++at].type !== "component_close") {
				const item = tokens[at];
				const {
					label,
					value = label,
					default: selected,
				} = (item.meta as { values: Attributes }).values as {
					label: string;
					value?: string;
					default?: true;
				};
				const line = item.map?.[0] ?? start;
				if (items.some((other) => other.value === value))
					reject(
						env,
						line,
						`Another tab is already called "${value}". Give each TabItem its own label or value`,
					);
				if (selected && items.some((other) => other.selected))
					reject(env, line, "Only one TabItem can be the default");
				count();
				items.push({
					label,
					value,
					selected: !!selected,
					children: blocks("component_close", depth + 1, null),
				});
			}
			if (!items.length)
				reject(env, start, 'Add at least one <TabItem label="…"> to Tabs');
			return { kind: "tabs", group: set, groupId: values.groupId, items };
		}
		if (component.kind === "codes") {
			group++;
			const set = group;
			const children = blocks("component_close", depth + 1, null);
			const used = new Set<string>();
			const items = children.map((code) => {
				if (code.kind !== "code")
					reject(env, start, `${component.name} holds only code blocks`);
				const label = code.title || code.language || "Code";
				let value = label;
				for (let n = 2; used.has(value); n++) value = label + "-" + n;
				used.add(value);
				return {
					label,
					value,
					selected: false,
					// The tab already shows the title.
					children: [{ ...code, title: "" }],
				};
			});
			if (!items.length)
				reject(env, start, `Add at least one code block to ${component.name}`);
			return { kind: "tabs", group: set, groupId: values.groupId, items };
		}
		const label = values.title ?? component.name;
		const children = blocks("component_close", depth + 1, null);
		return component.kind === "details"
			? { kind: "details", label, children }
			: {
					kind: "admonition",
					variant: component.variant as Variant,
					label,
					children,
				};
	}

	/** Reads until `end`. Headings inside another block start their own path. */
	function blocks(
		end: string,
		depth: number,
		shared: string[] | null,
	): Block[] {
		const out: Block[] = [];
		const parents = shared ?? [];
		for (at++; at < tokens.length && tokens[at].type !== end; at++) {
			const token = tokens[at];
			if (token.map) line = token.map[0];
			if (depth > limits.depth)
				reject(env, line, `Nest blocks at most ${limits.depth} levels deep`);
			count();
			switch (token.type) {
				case "paragraph_open": {
					const children = inline(tokens[++at].children);
					for (const block of paragraph(children, !!token.hidden))
						out.push(block);
					at++;
					break;
				}
				case "heading_open": {
					const { content, children } = tokens[++at];
					at++;
					const words = inline(children);
					const text = plainText(words);
					const level = Number(token.tag[1]);
					if (!text.trim() && !words.length) {
						const mark = "#".repeat(level);
						out.push({
							kind: "paragraph",
							text: mark,
							tight: false,
							children: [{ kind: "text", text: mark }],
						});
						break;
					}
					// Stored links use slugs of the source text, marks included.
					const source = children?.some(
						(t) =>
							t.type === "image" ||
							(t.type === "link_open" && t.markup !== "linkify"),
					)
						? text
						: content;
					if (++headings > limits.headings)
						reject(env, line, `Use at most ${limits.headings} headings`);
					const heading: Heading = {
						kind: "heading",
						depth: level,
						id: "",
						text,
						children: words,
					};
					if (shared) name(heading, source, parents);
					else later.push(() => name(heading, source, parents));
					out.push(heading);
					break;
				}
				case "fence":
					out.push(fenced(token));
					break;
				case "definition": {
					const label = token.content.match(/^\s*\[((?:\\.|[^\]\\])*)\]:\s*/);
					if (!label || env.used.has(md.utils.normalizeReference(label[1])))
						break;
					const lead = label[0].trimStart();
					const rest = token.content.slice(label[0].length).trimEnd();
					const address = rest.match(/^\S+/)?.[0] ?? "";
					const linked = external(address);
					out.push({
						kind: "paragraph",
						text: lead + rest,
						tight: false,
						children: linked
							? [
									{ kind: "text", text: lead },
									{
										kind: "link",
										target: md.normalizeLink(address),
										children: [{ kind: "text", text: md.normalizeLinkText(address) }],
									},
									...(rest.length > address.length
										? [
												{
													kind: "text" as const,
													text: rest.slice(address.length),
												},
											]
										: []),
								]
							: [{ kind: "text", text: lead + rest }],
					});
					break;
				}
				case "hr":
					out.push({ kind: "rule" });
					break;
				case "blockquote_open":
					out.push({
						kind: "quote",
						children: blocks("blockquote_close", depth + 1, null),
					});
					break;
				case "bullet_list_open":
				case "ordered_list_open": {
					const ordered = token.type === "ordered_list_open";
					const close = token.type.replace("open", "close");
					const items: Extract<Block, { kind: "list" }>["items"] = [];
					while (tokens[++at].type !== close) {
						count();
						const children = blocks("list_item_close", depth + 1, null);
						items.push({ checked: task(children), children });
					}
					out.push({
						kind: "list",
						ordered,
						start: Number(token.attrGet("start") ?? 1),
						items,
					});
					break;
				}
				case "table_open":
					out.push(table());
					break;
				case "component_open":
					out.push(component(token, depth));
					break;
			}
		}
		return out;
	}
	/** Takes `[ ]` or `[x]` off the start of a list item. */
	function task(children: Block[]) {
		const [first] = children;
		if (first?.kind !== "paragraph" || first.children[0]?.kind !== "text")
			return null;
		const mark = first.children[0].text.match(/^\[([ xX])\]\s+/);
		if (!mark) return null;
		first.children[0].text = first.children[0].text.slice(mark[0].length);
		first.text = first.text.slice(mark[0].length);
		return mark[1] !== " ";
	}

	at = -1;
	const tree = blocks("", 0, []);
	for (const run of later) run();
	return { blocks: tree, assets: [...assets] };
}

// A standalone rectangular table of plain text needs no intermediate Markdown
// tokens. Leave alignment, escapes, uneven rows and mixed content to Markdown.
function plainTable(source: string): Block | undefined {
	if (!source.startsWith("|") || /[^\p{L}\p{N} |\n-]/u.test(source)) return;
	const lines = source.trimEnd().split("\n");
	if (lines.length < 2 || !/^\|(?:-+\|)+$/.test(lines[1])) return;
	const width = lines[1].split("|").length - 2;
	// convert counts the table itself and every header and body cell.
	if (1 + width * (lines.length - 1) > limits.nodes) return;
	const rows: Inline[][][] = [];
	for (const [i, line] of lines.entries()) {
		if (i === 1) continue;
		if (!line.startsWith("|")) return;
		const cells = line.trimEnd().slice(1).replace(/\|$/, "").split("|");
		if (cells.length !== width) return;
		const row: Inline[][] = [];
		for (const cell of cells) {
			const text = cell.trim();
			if (!text) return;
			row.push([{ kind: "text", text }]);
		}
		rows.push(row);
	}
	return { kind: "table", align: Array(width).fill(null), head: rows[0], rows: rows.slice(1) };
}

export function parseArticle(source: string) {
	check(
		typeof source === "string" && source.length <= limits.body,
		`Body must be at most ${limits.body} characters`,
	);
	const table = plainTable(source);
	if (table) return { blocks: [table], assets: [], outline: [] };
	const { text, origin } = normalize(source);
	const used = new Set<string>();
	const env: Env = {
		origin,
		parents: [],
		lone: new Map(),
		used,
		references: new Proxy(Object.create(null) as Record<string, unknown>, {
			get(target, label) {
				if (!definitions) used.add(String(label));
				return target[String(label)];
			},
		}),
	};
	definitions = true;
	const { blocks, assets } = convert(
		md.parse(text, env as unknown as Record<string, unknown>),
		env,
	);
	return {
		blocks,
		assets,
		outline: blocks.filter((b): b is Heading => b.kind === "heading"),
	};
}

/** For stored text: a body that no longer parses is shown as written. */
export function readArticle(source: string): {
	blocks: Block[] | null;
	outline: Heading[];
} {
	try {
		return parseArticle(source);
	} catch {
		return { blocks: null, outline: [] };
	}
}
