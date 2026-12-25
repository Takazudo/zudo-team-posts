import {
	type Bindings,
	type Identity,
	sameOrigin,
	viewer,
} from "./auth.js";
import { asked } from "./assets.js";
import { ArticleError, check, identifier } from "./content.js";
import { sha256Hex } from "@takazudo/zudo-artifacts-store";
import { cleanImage, type ImageDecoder, smallCopy } from "./images.js";
import { report } from "./report.js";
interface Bucket {
	put(key: string, data: ArrayBuffer): Promise<unknown>;
	get(
		key: string,
		options?: { range: { offset: number; length: number } },
	): Promise<{ body: ReadableStream<Uint8Array> } | null>;
	delete(keys: string[]): Promise<void>;
}
/** The file of a picture and the small copy that lists show. Both are deleted together. */
export const pictureFiles = (id: string) => [
	"articles/" + id,
	"articles/" + id + ".small",
];
interface Picture {
	id: string;
	mime: string;
}
/** The small copy, which pictures from earlier versions get when it is first asked for. */
async function small(env: Bindings, { id, mime }: Picture) {
	const bucket = env.MEDIA as unknown as Bucket;
	const [file, copy] = pictureFiles(id);
	const stored = await bucket.get(copy);
	if (stored) return stored.body;
	// Only a browser can scale a photo.
	if (mime !== "image/png") return;
	const data = await smallCopy(async (offset, length) => {
		const part = await bucket.get(file, { range: { offset, length } });
		if (!part) throw Error("The file is gone");
		return part.body;
	});
	await bucket.put(copy, data);
	// Somebody may have deleted the picture in the meantime.
	const known = await env.DB.prepare("SELECT 1 FROM tp_assets WHERE id=?")
		.bind(id)
		.first();
	if (!known) await bucket.delete([copy]);
	return data;
}
/**
 * Answers with a picture that the reader may see, or with nothing when its
 * file is gone. A browser may keep a picture of a page, but has to ask each
 * time before it shows it, so that it goes when the right to see it goes.
 */
export async function pictureResponse(
	request: Request,
	env: Bindings,
	picture: Picture,
	size?: string | null,
) {
	const { id, mime } = picture;
	const reduced = size === "small";
	// Browsers go back to a page without asking, and a picture can be opened as a page.
	const inPage = request.headers.get("Sec-Fetch-Dest") === "image";
	// The file of an id never changes.
	const tag = `"${id}${reduced ? ".small" : ""}"`;
	const headers = new Headers({
		"Content-Type": mime,
		"X-Content-Type-Options": "nosniff",
		"Cache-Control": inPage ? asked : "private, no-store",
		Vary: "Cookie, Sec-Fetch-Dest",
	});
	if (inPage) {
		headers.set("ETag", tag);
		if (request.headers.get("If-None-Match")?.includes(tag))
			return new Response(null, { status: 304, headers });
	}
	const body =
		(reduced &&
			(await small(env, picture).catch((error) => {
				report("a small picture", error);
			}))) ||
		(await (env.MEDIA as unknown as Bucket).get("articles/" + id))?.body;
	return body ? new Response(body, { headers }) : null;
}
export function memberMedia(
	env: Bindings,
	request: Request,
	decoder?: ImageDecoder,
	known?: Identity,
) {
	const db = env.DB,
		bucket = env.MEDIA as unknown as Bucket;
	async function owner(write = false) {
		if (!sameOrigin(request, env) || (write && request.method !== "POST"))
			throw new ArticleError("unavailable");
		const me = await viewer(request, env, known);
		if (!me) throw new ArticleError("unavailable");
		return me.id;
	}
	async function list() {
		const member = await owner();
		const assets = (
			await db
				.prepare(`WITH mine AS (SELECT id,label,folder,bytes FROM tp_assets WHERE owner=? AND purpose='article'),
 used AS (SELECT r.asset,v.post FROM mine JOIN tp_references r ON r.asset=mine.id JOIN tp_versions v ON v.seq=r.revision
 UNION SELECT a.value,d.post FROM tp_drafts d,json_each(d.assets) a)
 SELECT *,(SELECT count(*) FROM used WHERE asset=mine.id) uses FROM mine ORDER BY folder,label`)
				.bind(member)
				.all<{
					id: string;
					label: string;
					folder: string;
					bytes: number;
					uses: number;
				}>()
		).results;
		const companions = (
			await db
				.prepare(
					"SELECT id,name,image FROM tp_companions WHERE owner=? ORDER BY last_used DESC",
				)
				.bind(member)
				.all<{ id: string; name: string; image: string | null }>()
		).results;
		return { assets, companions };
	}
	async function get(id: string, size?: string | null) {
		const member = await owner();
		const picture = await db
			.prepare(`SELECT a.id,a.mime FROM tp_assets a WHERE a.id=? AND EXISTS(
 SELECT 1 FROM tp_members WHERE id=? AND role!='revoked') AND (
 a.owner=? OR EXISTS(SELECT 1 FROM tp_companions c JOIN tp_posts p ON p.companion=c.id WHERE c.image=a.id AND p.published IS NOT NULL)
 OR EXISTS(SELECT 1 FROM tp_references r JOIN tp_versions v ON v.seq=r.revision JOIN tp_posts p ON p.id=v.post
 WHERE r.asset=a.id AND (v.version=p.published OR p.owner=? OR EXISTS(
 SELECT 1 FROM tp_editors e WHERE e.post=p.id AND e.member=?))))`)
			.bind(id, member, member, member, member)
			.first<Picture>();
		const response = picture && (await pictureResponse(request, env, picture, size));
		if (!response) throw new ArticleError("unavailable");
		return response;
	}
	async function remove(id: string) {
		const member = await owner(true);
		const result = await db
			.prepare(`DELETE FROM tp_assets WHERE id=?1 AND owner=?2 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?2 AND role!='revoked')
 AND NOT EXISTS(SELECT 1 FROM tp_references WHERE asset=?1) AND NOT EXISTS(SELECT 1 FROM tp_companions WHERE image=?1)
 AND NOT EXISTS(SELECT 1 FROM tp_drafts WHERE instr(body,'asset:'||?1))
 AND NOT EXISTS(SELECT 1 FROM tp_pending WHERE instr(body,'asset:'||?1))`)
			.bind(id, member)
			.run();
		if (!result.meta.changes) throw new ArticleError("in-use");
		await bucket.delete(pictureFiles(id));
	}
	async function upload(
		file: File,
		label: string,
		folder = "",
		companion?: string,
		/** The small copy of a JPEG. That of a PNG is made here. */
		copy?: Blob,
	) {
		const member = await owner(true);
		check(
			label.trim() &&
				label.length <= 100 &&
				folder.length <= 60 &&
				!/[\p{Cc}\p{Cf}]/u.test(label + folder),
			"Use a short label and folder",
		);
		if (companion !== undefined)
			check(identifier.test(companion), "Invalid companion");
		const old = companion ? await owned(companion, member) : null;
		const { mime, data, small } = await cleanImage(
			file,
			!!companion,
			decoder,
			copy,
		);
		const id = crypto.randomUUID();
		const files = pictureFiles(id);
		await bucket.put(files[0], data);
		if (small)
			await bucket.put(files[1], small).catch(async (error) => {
				// The one of a PNG is made when it is first asked for.
				if (mime === "image/png") return report("a small picture", error);
				await bucket.delete(files);
				throw error;
			});
		const insert = db
			.prepare(`INSERT INTO tp_assets SELECT ?,?,?,?,?,?,? WHERE EXISTS(
 SELECT 1 FROM tp_members WHERE id=? AND role!='revoked')`)
			.bind(
				id,
				member,
				folder,
				label.trim(),
				mime,
				data.byteLength,
				companion ? "portrait" : "article",
				member,
			);
		const operations = [insert];
		if (companion)
			operations.push(
				db
					.prepare(
						"UPDATE tp_companions SET image=? WHERE id=? AND owner=? AND image IS ? AND EXISTS(SELECT 1 FROM tp_assets WHERE id=?)",
					)
					.bind(id, companion, member, old?.image, id),
			);
		operations.push(
			db
				.prepare(
					"INSERT INTO tp_asset_hashes(asset,sha256) SELECT id,? FROM tp_assets WHERE id=?",
				)
				.bind(await sha256Hex(new Uint8Array(data)), id),
		);
		const results = await db.batch(operations);
		if (!results[0].meta.changes) {
			await bucket.delete(files);
			throw new ArticleError("unavailable");
		}
		if (companion && !results[1].meta.changes) {
			await remove(id);
			throw new ArticleError("stale");
		}
		if (old?.image) await remove(old.image);
		return id;
	}
	async function owned(id: string, member: string) {
		const row = await db
			.prepare("SELECT image FROM tp_companions WHERE id=? AND owner=?")
			.bind(id, member)
			.first<{ image: string | null }>();
		if (!row) throw new ArticleError("unavailable");
		return row;
	}
	async function clear(id: string) {
		const member = await owner(true),
			old = await owned(id, member);
		if (!old.image) return;
		const result = await db
			.prepare(
				"UPDATE tp_companions SET image=NULL WHERE id=? AND owner=? AND image=? AND EXISTS(SELECT 1 FROM tp_members WHERE id=? AND role!='revoked')",
			)
			.bind(id, member, old.image, member)
			.run();
		if (!result.meta.changes) throw new ArticleError("stale");
		await remove(old.image);
	}
	return { get, list, upload, remove, clear };
}
