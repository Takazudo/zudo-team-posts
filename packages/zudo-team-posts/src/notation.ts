// The one list of authored notation. The parser, the guide for AI clients, the
// MCP tool text and the docs page are all derived from it.

export type Variant =
	| "note"
	| "tip"
	| "info"
	| "warning"
	| "danger"
	| "caution";
export type Attribute = {
	name: string;
	/** Another accepted spelling, kept for stored articles. */
	alias?: string;
	type: "text" | "id" | "flag";
	required?: boolean;
	description: string;
};
export type Notation = {
	name: string;
	kind: "admonition" | "details" | "tabs" | "tab" | "codes";
	variant?: Variant;
	/** The `:::name` spelling, for blocks that have one. */
	directive?: string;
	attributes: Attribute[];
	children: "Markdown" | "TabItem" | "code blocks";
	description: string;
	example: string;
};

export const limits = {
	/** Characters in one article body. */
	body: 100000,
	/** Characters in one text attribute. */
	text: 500,
	/** Lists, quotes and components inside each other. */
	depth: 12,
	/** Headings in one article, and characters in one heading id. */
	headings: 2000,
	id: 200,
	/** Elements in one article. */
	nodes: 50000,
	/** Characters highlighted in one code block, and in one article. */
	highlight: 20000,
	highlightTotal: 60000,
	/** A longer line in a code block leaves the block plain. */
	highlightLine: 1000,
};

const title = (fallback: string): Attribute => ({
	name: "title",
	alias: "label",
	type: "text",
	description: `Heading of the box. Default: ${fallback}.`,
});
const groupId: Attribute = {
	name: "groupId",
	type: "id",
	description:
		"Tab sets with the same groupId switch together. 1 to 80 letters, digits, hyphens or underscores.",
};
function admonition(
	name: string,
	description: string,
	example: string,
): Notation {
	return {
		name,
		kind: "admonition",
		variant: name.toLowerCase() as Variant,
		directive: name.toLowerCase(),
		attributes: [title(name)],
		children: "Markdown",
		description,
		example,
	};
}

export const notation: Notation[] = [
	admonition(
		"Note",
		"Background a reader should not miss.",
		":::note\nThe export runs **once a day**, at 03:00.\n:::",
	),
	admonition(
		"Tip",
		"A shortcut or a better way.",
		":::tip[Faster search]\nPress `/` to jump to the search box.\n:::",
	),
	admonition(
		"Info",
		"Neutral extra information.",
		'<Info title="Who can see this">\nEveryone in the team.\n</Info>',
	),
	admonition(
		"Warning",
		"Something that can go wrong.",
		":::warning\nThe old links stop working on Friday.\n:::",
	),
	admonition(
		"Danger",
		"Data loss, security or another serious risk.",
		':::danger[No undo]\nThis command deletes the table:\n\n```sql title="reset.sql"\nDROP TABLE drafts;\n```\n:::',
	),
	admonition(
		"Caution",
		"An action that needs care.",
		"<Caution>\nStop the writers before you restore a backup.\n</Caution>",
	),
	{
		name: "Details",
		kind: "details",
		directive: "details",
		attributes: [
			{
				...title("Details"),
				description: "Line that opens and closes the block. Default: Details.",
			},
		],
		children: "Markdown",
		description: "Long or optional content, closed until the reader opens it.",
		example:
			":::details[Full log]\n```bash\npnpm build\n# done in 12 s\n```\n:::",
	},
	{
		name: "Tabs",
		kind: "tabs",
		attributes: [groupId],
		children: "TabItem",
		description:
			"Alternatives of the same thing. Holds only TabItem blocks and does not nest.",
		example:
			'<Tabs groupId="os">\n<TabItem label="macOS" value="mac" default>\nRun `brew install node`.\n</TabItem>\n<TabItem label="Windows" value="windows">\nRun `winget install OpenJS.NodeJS`.\n</TabItem>\n</Tabs>',
	},
	{
		name: "TabItem",
		kind: "tab",
		attributes: [
			{
				name: "label",
				type: "text",
				required: true,
				description: "Text of the tab.",
			},
			{
				name: "value",
				type: "text",
				description: "Unique name inside the tab set. Default: the label.",
			},
			{
				name: "default",
				type: "flag",
				description: "Opens this tab first. At most one per tab set.",
			},
		],
		children: "Markdown",
		description: "One tab. Only inside Tabs.",
		example:
			'<Tabs>\n<TabItem label="Before">\nThree steps by hand.\n</TabItem>\n<TabItem label="After" default>\nOne command.\n</TabItem>\n</Tabs>',
	},
	{
		name: "CodeGroup",
		kind: "codes",
		directive: "code-group",
		attributes: [groupId],
		children: "code blocks",
		description:
			"Code blocks as tabs. Each tab is named by the title of its code block, or by its language. Cannot be placed inside a tab.",
		example:
			'<CodeGroup groupId="pm">\n```bash title="npm"\nnpm install lowlight\n```\n```bash title="pnpm"\npnpm add lowlight\n```\n</CodeGroup>',
	},
];

/** What a tag can hold after its name, for a regular expression. A title can hold a ">". */
export const tagRest = `(?:\\s(?:[^>"'\\n]|"[^"\\n]*"|'[^'\\n]*')*)?`;
export const componentNames = notation.map((n) => n.name);
export const directiveNames = notation.flatMap((n) => n.directive ?? []);
