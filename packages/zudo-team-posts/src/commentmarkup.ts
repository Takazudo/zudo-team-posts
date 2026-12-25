import { ArticleError, type Block, parseArticle } from "./content.js";
import { type Element, view } from "./view.js";

export const commentLimit = 3000;
export const commentNoun = (count: number) => (count === 1 ? "comment" : "comments");

/** Comments use the article grammar without private images or attachments. */
export function commentBlocks(source: string): Block[] {
	const body = typeof source === "string" ? source.replace(/\r\n?/g, "\n") : "";
	if (!body.trim()) throw new ArticleError("invalid", "Write a comment");
	if ([...body].length > commentLimit)
		throw new ArticleError(
			"invalid",
			"Keep comments to 3,000 characters or fewer",
		);
	const { blocks, assets } = parseArticle(body);
	if (assets.length)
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

/**
 * Elements of a comment body. The server thread and the composer preview share
 * this function so the preview is the posted rendering.
 */
export function commentView(body: string): Element[] {
	try {
		return view(commentBlocks(body), { comment: true });
	} catch {
		// Stored bodies are validated on write; anything else stays inert text.
		return body
			.split(/\n\s*\n/)
			.filter((part) => part.trim())
			.map((part) => ({ tag: "p", attributes: {}, children: [part.trim()] }));
	}
}
