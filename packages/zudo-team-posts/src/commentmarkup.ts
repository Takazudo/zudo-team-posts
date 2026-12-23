import { ArticleError, parseArticle, type Block } from "./content.js";

export const commentLimit = 3000;
export const commentScript = "/?view=notifications&asset=comment";

const escapeHtml = (text: string) =>
	text.replace(
		/[&<>"']/g,
		(ch) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
				ch
			] as string,
	);
const inline = (text: string) =>
	text
		.split(/(`[^`]+`)/)
		.map((part, index) =>
			index % 2
				? "<code>" + escapeHtml(part.slice(1, -1)) + "</code>"
				: escapeHtml(part),
		)
		.join("");

/** Comments use the article grammar without private images or attachments. */
export function commentBlocks(source: string): Block[] {
	const body = typeof source === "string" ? source.replace(/\r\n?/g, "\n") : "";
	if (!body.trim()) throw new ArticleError("invalid", "Write a comment");
	if ([...body].length > commentLimit)
		throw new ArticleError(
			"invalid",
			"Keep comments to 3,000 characters or fewer",
		);
	const { blocks } = parseArticle(body);
	if (blocks.some((b) => b.kind === "image" || b.kind === "asset"))
		throw new ArticleError(
			"invalid",
			"Comments cannot include private images or attachments",
		);
	return blocks;
}

/** The validation message for a comment, or null when it can be posted. */
export function commentProblem(body: string) {
	try {
		commentBlocks(body);
		return null;
	} catch (error) {
		return error instanceof ArticleError
			? error.message
			: "Check the comment syntax";
	}
}

function render(b: Block) {
	switch (b.kind) {
		case "heading":
			return `<p class="comment-heading" data-level="${b.depth}"><strong>${inline(b.text)}</strong></p>`;
		case "paragraph":
			return "<p>" + escapeHtml(b.text) + "</p>";
		case "code":
			return "<pre><code>" + escapeHtml(b.text) + "</code></pre>";
		case "link":
			return `<p><a rel="noreferrer nofollow ugc" href="${escapeHtml(b.target)}">${escapeHtml(b.text)}</a></p>`;
		case "table":
			return (
				"<table><thead><tr>" +
				b.rows[0].map((cell) => "<th>" + escapeHtml(cell) + "</th>").join("") +
				"</tr></thead><tbody>" +
				b.rows
					.slice(1)
					.map(
						(row) =>
							"<tr>" +
							row.map((cell) => "<td>" + escapeHtml(cell) + "</td>").join("") +
							"</tr>",
					)
					.join("") +
				"</tbody></table>"
			);
		case "tab":
			return `<section data-tab="${b.group}"><strong>${escapeHtml(b.label)}</strong><p>${inline(b.text)}</p></section>`;
		case "details":
			return `<details><summary>${escapeHtml(b.label)}</summary><p>${escapeHtml(b.text)}</p></details>`;
		case "image":
		case "asset":
			return "<p>" + escapeHtml(b.text) + "</p>";
		default:
			return `<blockquote><strong>${escapeHtml(b.label)}</strong><p>${escapeHtml(b.text)}</p></blockquote>`;
	}
}

/**
 * Escaped HTML for a comment body. The server thread and the composer preview
 * share this function so the preview is the posted rendering.
 */
export function commentMarkup(body: string) {
	try {
		return commentBlocks(body).map(render).join("");
	} catch {
		// Stored bodies are validated on write; anything else stays inert text.
		return body
			.split(/\n\s*\n/)
			.filter((part) => part.trim())
			.map((part) => "<p>" + escapeHtml(part.trim()) + "</p>")
			.join("");
	}
}
