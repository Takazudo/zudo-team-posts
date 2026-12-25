import {
	type CommitTrailer,
	type SnapshotManifestV1,
	sha256Hex,
} from "@takazudo/zudo-artifacts-store";
import type { Fields } from "./fields.js";

/** What a version looks like as a commit, and how to read it back. docs/history.md describes it. */

export const ARTICLE_PATH = "article.md";
/** Trailers of a commit. Rebuilding the versions of a post from Git depends on them. */
export const trailer = {
	version: "Team-Posts-Version",
	kind: "Team-Posts-Kind",
	/** `auto` when nobody wrote the first line. */
	message: "Team-Posts-Message",
	/** `added` when the text had no line break at its end and the file got one. */
	ending: "Team-Posts-Final-Newline",
	/** The id of an image whose file storage no longer has. */
	lostImage: "Team-Posts-Lost-Image",
} as const;
export type CommitKind = "save" | "agent";

const encoder = new TextEncoder();

async function hmacHex(salt: string, message: string) {
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(salt),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
	return Array.from(new Uint8Array(bytes), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}

/** Opaque repository name: unlinkable to the post id and to other installations. */
export async function repositoryKeyFor(salt: string, post: string) {
	return "tp-" + (await hmacHex(salt, "post:" + post)).slice(0, 32);
}

/**
 * Pseudonymous Git identity. It depends on the post, so one member can't be
 * linked between posts. Names, emails and avatars stay in D1.
 */
export async function memberAddress(salt: string, post: string, member: string) {
	const key = await hmacHex(salt, "actor:" + post);
	return "m-" + (await hmacHex(key, "member:" + member)).slice(0, 32) + "@members.invalid";
}

/** The committed article: JSON strings are valid YAML double-quoted scalars. */
export function renderArticle(fields: Fields) {
	const body = fields.body.endsWith("\n") ? fields.body : fields.body + "\n";
	return (
		"---\n" +
		`title: ${JSON.stringify(fields.title)}\n` +
		`summary: ${JSON.stringify(fields.summary)}\n` +
		`topic: ${JSON.stringify(fields.topic)}\n` +
		"---\n" +
		body
	);
}
/** The exact fields of a file that `renderArticle` wrote; null for any other file. */
export function parseArticleFile(
	file: string,
	trailers: readonly CommitTrailer[],
): Fields | null {
	const head = /^---\ntitle: ("[^\n]*")\nsummary: ("[^\n]*")\ntopic: ("[^\n]*")\n---\n/.exec(file);
	if (!head) return null;
	try {
		const [title, summary, topic] = head.slice(1).map((v) => JSON.parse(v) as string);
		const body = file.slice(head[0].length);
		const added = trailers.some(({ key }) => key === trailer.ending);
		if (added && !body.endsWith("\n")) return null;
		return { title, summary, topic, body: added ? body.slice(0, -1) : body };
	} catch {
		return null;
	}
}

const oneLine = (text: string) =>
	text.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
const subjectLength = 60;
/** The message for a version. Without a comment it names the article, and says that nobody wrote it. */
export function commitText(input: {
	version: number;
	title: string;
	name?: string | null;
	notes?: string | null;
}): { message: string; auto: boolean } {
	const name = oneLine(input.name ?? "");
	const notes = (input.notes ?? "")
		.replace(/\r\n?/g, "\n")
		.replaceAll("\0", "")
		.trim();
	const title = [...oneLine(input.title)];
	const short =
		title.length > subjectLength
			? title.slice(0, subjectLength - 1).join("").trimEnd() + "…"
			: title.join("");
	const subject =
		name || `${input.version === 1 ? "Add" : "Update"} "${short || "Untitled"}"`;
	return {
		message: notes ? `${subject}\n\n${notes}` : subject,
		auto: !name,
	};
}
export function commitTrailers(input: {
	version: number;
	kind: CommitKind;
	auto: boolean;
	body: string;
	lostImages: readonly string[];
}): CommitTrailer[] {
	return [
		{ key: trailer.version, value: String(input.version) },
		{ key: trailer.kind, value: input.kind },
		...(input.auto ? [{ key: trailer.message, value: "auto" }] : []),
		...(input.body.endsWith("\n") ? [] : [{ key: trailer.ending, value: "added" }]),
		...input.lostImages.map((value) => ({ key: trailer.lostImage, value })),
	];
}

export interface AssetHash {
	id: string;
	mime: string;
	bytes: number;
	sha256: string;
}

export async function snapshotManifest(
	fields: Fields,
	assets: readonly AssetHash[],
): Promise<SnapshotManifestV1> {
	const article = encoder.encode(renderArticle(fields));
	return {
		schema: "zudo-artifacts-store/snapshot",
		version: 1,
		files: [
			{
				path: ARTICLE_PATH,
				mode: "100644",
				byteLength: article.byteLength,
				sha256: await sha256Hex(article),
			},
		],
		assets: {
			schema: "zudo-artifacts-store/asset-manifest",
			version: 1,
			assets: [...assets]
				.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
				.map((a) => ({
					id: a.id,
					path: `assets/${a.id}.${a.mime === "image/jpeg" ? "jpg" : "png"}`,
					byteLength: a.bytes,
					sha256: a.sha256,
					mediaType: a.mime,
				})),
		},
	};
}

/** What a row of tp_repositories gets so that all versions are copied to a new repository. */
export const startAgain = `generation=generation+1,copied=0,head=NULL,sending=NULL,target=NULL,checked=0,switched=0,
 problem=NULL,attempts=0,retry=NULL`;
