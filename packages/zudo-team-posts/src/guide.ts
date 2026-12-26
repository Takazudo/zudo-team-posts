// Text for AI clients and the public notation page, derived from the registry.
import { languageNames } from "./highlight.js";
import {
	componentNames,
	limits,
	type Notation,
	notation,
} from "./notation.js";

const notices = notation
	.filter((n) => n.kind === "admonition")
	.map((n) => n.directive)
	.join(", ");
const titled = notation.flatMap((n) =>
	n.attributes.some((a) => a.name === "title") ? (n.directive ?? []) : [],
);
const number = (value: number) => value.toLocaleString("en-US");
const block = (source: string) => "````markdown\n" + source + "\n````";

/** The body parameter of every writing tool, for a client that skips the guide. */
export const bodyNotation = `Article text in Markdown, up to ${number(limits.body)} characters. Do not repeat the title; start at ## headings. Supports bold, italic, links to https:// addresses, nested and task lists, tables, quotes and fenced code with a language (\`\`\`ts title="file.ts"). A newline is a line break. Notices: :::note[Title], the text, then ::: on its own line (${notices}); :::details[Title] folds content. Components: <Tabs><TabItem label="…">…</TabItem></Tabs> and <CodeGroup>, each tag on its own line. No HTML (also no <br>), no other components, no images. Call authoring_guide for examples.`;

/** Writing that fails to parse, with what to write instead. */
export const rejected = [
	{
		of: "A line that starts with HTML such as `<div>` or `<img>`",
		instead: "Markdown, or a code block to show it as text",
		source: "<div>x</div>",
	},
	{
		of: "Other components",
		instead: componentNames.map((n) => "`" + n + "`").join(", "),
		source: "<Card>\nx\n</Card>",
	},
	{
		of: "`<Note title={x}>`",
		instead: '`<Note title="text">`',
		source: "<Note title={x}>\nx\n</Note>",
	},
	{
		of: "Links to `http://`, relative or `javascript:` addresses",
		instead: "An `https://` link",
		source: "[a](http://example.com)",
	},
	{
		of: "Images from other sites",
		instead:
			"A link to the page. Members add images in the editor. AI clients cannot attach images or files, but keep the `asset:` links that an article has",
		source: "![a](https://example.com/a.png)",
	},
	{
		of: "A notice, component or code block without its closing line",
		instead: "The closing line, alone on its line",
		source: ":::note\nx",
	},
	{
		of: "`Tabs` or `CodeGroup` inside `Tabs` or `CodeGroup`",
		instead: "`Details` or headings inside a tab",
		source:
			'<Tabs>\n<TabItem label="A">\n<CodeGroup>\n```js\nx\n```\n</CodeGroup>\n</TabItem>\n</Tabs>',
	},
];
/** Writing that is saved but does nothing. */
export const literal = [
	{
		of: "HTML inside a line, such as `<br>` in a table cell or `<kbd>`",
		instead: "A new line, a list or `code`",
		source: "| a |\n| --- |\n| x<br>y |",
	},
	{
		of: "A line of `===` or `---` under a heading, and code that is only indented",
		instead: "`## Heading` and a code fence",
		source: "Heading\n---\n\n    const a = 1;",
	},
	{
		of: "`import` and `export` lines",
		instead: "Nothing. The components need no import",
		source: 'import X from "y"',
	},
	{
		of: "Mermaid, math and footnotes",
		instead: "A list, a table or plain text",
		source: "```mermaid\ngraph TD\n```\n\n$$x$$ and a[^1]",
	},
];
const table = (rows: typeof rejected) =>
	[
		"| Instead of | Write |",
		"| --- | --- |",
		...rows.map((row) => `| ${row.of} | ${row.instead} |`),
	].join("\n");

/** ChatGPT reads the first 512 characters on their own. */
export const instructions = `zudo-team-posts is a team blog. An article body is Markdown plus notices (:::note, :::tip, :::info, :::warning, :::danger, :::caution), :::details, and the components ${componentNames
	.filter((name) => ["Tabs", "TabItem", "CodeGroup"].includes(name))
	.join(
		", ",
	)}. HTML is not supported. Call authoring_guide once before the first write and use this notation where it helps readers. Use create_draft unless the member asked to publish. If a write is invalid, fix what the message names and retry with a new key.

Search finds published articles only. Fetch also reads the articles you created, as they were last saved, and list_drafts finds your drafts. Every write needs a key you choose: repeat the same key only to repeat the same request. To change an article, fetch it unless you just wrote it, and pass its id and version as expected.`;

function entry(item: Notation) {
	const spelling = [
		item.directive ? `\`:::${item.directive}\`` : "",
		`\`<${item.name}>\``,
	]
		.filter(Boolean)
		.join(" or ");
	const attributes = item.attributes.map(
		(a) =>
			`- \`${a.type === "flag" ? a.name : a.name + '="…"'}\`${a.required ? " (required)" : ""}: ${a.description}`,
	);
	return [
		`### ${item.name}`,
		`${item.description} Write ${spelling}.`,
		...(attributes.length ? [attributes.join("\n")] : []),
		block(item.example),
	].join("\n\n");
}

export const authoringGuide =
	[
		"# Writing articles for zudo-team-posts",
		"The title, topic and summary are separate fields. The body is Markdown and starts below the title, so its first heading is `##`. The same notation works in articles and comments.",
		"## Markdown",
		block(
			[
				"## Section",
				"",
				"**Bold**, *italic*, ~~struck~~, `code` and [a link](https://example.com).",
				"A new line is a line break.",
				"",
				"- List",
				"  - Nested item",
				"- [x] Done",
				"- [ ] Open",
				"",
				"1. First",
				"2. Second",
				"",
				"> Quote",
				"",
				"| Name | Count |",
				"| :--- | ---: |",
				"| Paper | 3 |",
				"",
				'```ts title="src/fold.ts"',
				"export const fold = 24;",
				"```",
			].join("\n"),
		),
		"Links go to `https://` addresses or to a heading of the same article. A heading id is lowercase with hyphens for spaces, and follows the id of the heading above it: `### Install steps` under `## Setup` is `#setup-install-steps`.",
		`Give every code fence a language. These have colours: ${languageNames.join(", ")}. Other names and code over ${number(limits.highlight)} characters are shown plain. \`title="…"\` after the language adds a caption.`,
		"## Notices and components",
		`Notices start with \`:::name[Optional title]\` and end with \`:::\`, both alone on their line. The names are ${titled.join(", ")}. \`:::code-group\` takes no title. When a notice holds another \`:::\` block, close the inner one first. The tag spelling is \`<Name title="…">\` and \`</Name>\`, each alone on its line. Attribute values are quoted text. Expressions in \`{ }\` are not supported. Content is Markdown again, so code, lists and other notices work inside.`,
		...notation.map(entry),
		"## What is rejected",
		"A rejected write saves nothing. The message names the line and the fix. Correct it and send it again with a new key.",
		table(rejected),
		"## What has no effect",
		"These are saved and shown to readers as plain text, without a message.",
		table(literal),
		"## Limits",
		[
			`- Body: ${number(limits.body)} characters. Comments: 3,000.`,
			`- A title or label of a block: ${number(limits.text)} characters.`,
			`- Blocks inside blocks: ${limits.depth} levels.`,
			`- Headings: ${number(limits.headings)}.`,
		].join("\n"),
	].join("\n\n") + "\n";
