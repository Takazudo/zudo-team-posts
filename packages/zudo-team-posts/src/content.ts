export type Block =
	| { kind: "heading"; depth: number; id: string; text: string }
	| { kind: "code" | "paragraph"; text: string }
	| { kind: "table"; rows: string[][] }
	| {
			kind: "Note" | "Tip" | "Info" | "Warning" | "details" | "tab";
			label: string;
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
		ids = new Set<string>();
	const plain = (text: string) => {
		check(
			!/[<>{}]|^\s*(?:import|export)\b|!?\[[^\]]*\]\s*\(/u.test(text),
			"Use plain text, a fenced code block or a single supported link per line",
		);
		return text;
	};
	let tabs = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line) continue;
		if (line === "<Tabs>" && !tabs) {
			tabs = true;
			continue;
		}
		if (line === "</Tabs>" && tabs) {
			tabs = false;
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
			/^<(Note|Tip|Info|Warning|Details|TabItem)(?: (?:label|title)="([^"<>]+)")?>$/,
		);
		if (box) {
			const [, tag, label] = box;
			check(
				(tag === "TabItem") === tabs && (tag !== "TabItem" || label),
				"Use labelled tab blocks inside Tabs",
			);
			const text = [];
			while (++i < lines.length && lines[i].trim() !== "</" + tag + ">")
				text.push(plain(lines[i]));
			check(i < lines.length, "Close " + tag);
			blocks.push({
				kind:
					tag === "Details"
						? "details"
						: tag === "TabItem"
							? "tab"
							: (tag as "Note" | "Tip" | "Info" | "Warning"),
				text: text.join("\n"),
				label: plain(label ?? tag),
			});
			continue;
		}
		check(!tabs, "Expected a tab");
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
			const base =
				text
					.normalize("NFC")
					.toLowerCase()
					.replace(/[^\p{Letter}\p{Number}]+/gu, "-")
					.replace(/^-|-$/g, "") || "section";
			let id = base,
				n = 2;
			while (ids.has(id)) id = base + "-" + n++;
			ids.add(id);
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
