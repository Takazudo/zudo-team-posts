export type Block =
	| { kind: "heading"; depth: number; id: string; text: string }
	| { kind: "code" | "paragraph"; text: string }
	| { kind: "table"; rows: string[][] }
	| {
			kind: "Note" | "Tip" | "Info" | "Warning" | "details";
			label: string;
			text: string;
	  }
	| {
			kind: "tab";
			group: number;
			groupId?: string;
			label: string;
			value: string;
			selected: boolean;
			text: string;
	  }
	| { kind: "link" | "image" | "asset"; target: string; text: string };

export class ArticleError extends Error {
	constructor(
		public code:
			| "invalid"
			| "unavailable"
			| "stale"
			| "replay"
			| "in-use"
			| "codec",
		message: string = code,
	) {
		super(message);
	}
}
export function check(value: unknown, field: string): asserts value {
	if (!value) throw new ArticleError("invalid", field);
}
export const identifier = /^[a-zA-Z0-9_-]{1,80}$/;
export function parseArticle(source: string) {
	check(
		typeof source === "string" && source.length <= 100000,
		"Body must be at most 100000 characters",
	);
	const lines = source.replace(/\r\n?/g, "\n").split("\n");
	const blocks: Block[] = [],
		assets = new Set<string>(),
		ids = new Set<string>(["content", "save"]);
	const parents: string[] = [];
	const plain = (text: string) => {
		check(
			!/[<>{}]|^\s*(?:import|export)\b|!?\[[^\]]*\]\s*\(/u.test(text),
			"Use plain text, a fenced code block or a single supported link per line",
		);
		return text;
	};
	let tabs = false,
		group = 0,
		groupId: string | undefined,
		hasDefault = false;
	const values = new Set<string>();
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line) continue;
		const open = line.match(/^<Tabs(?: groupId="([a-zA-Z0-9_-]{1,80})")?>$/);
		if (open && !tabs) {
			group++;
			groupId = open[1];
			hasDefault = false;
			values.clear();
			tabs = true;
			continue;
		}
		if (line === "</Tabs>" && tabs) {
			check(values.size, "Add a labelled TabItem");
			tabs = false;
			continue;
		}
		if (tabs) {
			const tab = line.match(
				/^<TabItem label="([^"<>]+)"(?: value="([^"<>]+)")?( default)?>(?:(.*)<\/TabItem>)?$/,
			);
			check(
				tab,
				"Use TabItem with a label and optional literal value and default",
			);
			const label = plain(tab[1]).replaceAll("&amp;", "&"),
				value = plain(tab[2] ?? label);
			check(
				label.trim() && value.trim() && !values.has(value),
				"Choose a unique tab value and a nonempty label",
			);
			check(!(tab[3] && hasDefault), "Select only one default tab");
			values.add(value);
			if (tab[3]) hasDefault = true;
			const text: string[] = [];
			if (tab[4] !== undefined) text.push(plain(tab[4]));
			else {
				while (++i < lines.length && lines[i].trim() !== "</TabItem>")
					text.push(plain(lines[i]));
				check(i < lines.length, "Close TabItem");
			}
			blocks.push({
				kind: "tab",
				group,
				groupId,
				label,
				value,
				selected: !!tab[3],
				text: text.join("\n").trim(),
			});
			continue;
		}
		const inline = line.match(
			/^<(Note|Tip|Info|Warning|Details)(?: title="([^"<>]+)")?>(.*)<\/\1>$/,
		);
		if (inline && !tabs) {
			blocks.push({
				kind:
					inline[1] === "Details"
						? "details"
						: (inline[1] as "Note" | "Tip" | "Info" | "Warning"),
				label: plain(inline[2] ?? inline[1]),
				text: plain(inline[3]),
			});
			continue;
		}
		const box = line.match(
			/^<(Note|Tip|Info|Warning|Details)(?: (?:label|title)="([^"<>]+)")?>$/,
		);
		if (box) {
			const [, tag, label] = box;
			const text = [];
			while (++i < lines.length && lines[i].trim() !== "</" + tag + ">")
				text.push(plain(lines[i]));
			check(i < lines.length, "Close " + tag);
			blocks.push({
				kind:
					tag === "Details"
						? "details"
						: (tag as "Note" | "Tip" | "Info" | "Warning"),
				text: text.join("\n"),
				label: plain(label ?? tag),
			});
			continue;
		}

		if (/^```[\w-]*$/.test(line)) {
			const text = [];
			while (++i < lines.length && lines[i].trim() !== "```")
				text.push(lines[i]);
			check(i < lines.length, "Close the code fence");
			blocks.push({ kind: "code", text: text.join("\n") });
			continue;
		}
		const heading = line.match(/^(#{1,6})\s+(.+)$/);
		if (heading) {
			const text = plain(heading[2]);
			const depth = heading[1].length;
			parents.length = depth - 1;
			const slug =
				text
					.normalize("NFC")
					.toLowerCase()
					.replace(/[^\p{Letter}\p{Number}_-]+/gu, "-")
					.replace(/^-|-$/g, "") || "section";
			// Each ancestor already includes its resolved path and duplicate suffix.
			const parent = parents.filter(Boolean).at(-1);
			const base = parent ? parent + "-" + slug : slug;
			let id = base,
				n = 1;
			while (ids.has(id)) id = base + "-" + n++;
			ids.add(id);
			parents.push(id);
			blocks.push({ kind: "heading", depth: heading[1].length, id, text });
			continue;
		}
		if (
			line.startsWith("|") &&
			/^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(lines[i + 1]?.trim() ?? "")
		) {
			const cells = (s: string) =>
				plain(s.trim().slice(1, -1))
					.split("|")
					.map((x) => x.trim());
			const rows = [cells(line)];
			i++;
			while (lines[i + 1]?.trim().startsWith("|")) rows.push(cells(lines[++i]));
			check(
				rows.every((r) => r.length === rows[0].length),
				"Table columns must match",
			);
			blocks.push({ kind: "table", rows });
			continue;
		}
		const link = line.match(/^(!?)\[([^\]]+)\]\(([^\s()<>]+)\)$/);
		if (link) {
			const text = plain(link[2]),
				target = link[3];
			if (target.startsWith("asset:")) {
				const id = target.slice(6);
				check(identifier.test(id), "Use a private asset ID");
				assets.add(id);
				blocks.push({ kind: link[1] ? "image" : "asset", text, target: id });
			} else {
				check(
					!link[1] &&
						/^https:\/\/[^\\]+$/.test(target) &&
						URL.canParse(target) &&
						!new URL(target).username &&
						!new URL(target).password,
					"Use HTTPS links or asset: images",
				);
				blocks.push({ kind: "link", text, target });
			}
			continue;
		}
		blocks.push({ kind: "paragraph", text: plain(line) });
	}
	check(!tabs, "Close Tabs");
	return {
		blocks,
		assets: [...assets],
		outline: blocks.filter((b) => b.kind === "heading"),
	};
}
