import { sameOrigin, type Bindings, type Identity } from "./auth.js";
import { formFields } from "./body.js";

// The pointer is authoritative. Publishing can reuse an immutable named
// checkpoint originally recorded as a draft (v.live=0).
// CROSS JOIN makes SQLite start with the posts, which are fewer than the versions.
export const currentPublication =
	"tp_posts p CROSS JOIN tp_versions v ON v.post=p.id AND v.version=p.published";
/**
 * When readers got the version `v` of the post `p`, which can be weeks after its Save.
 * Without an entry it is the time of the Save: nobody published the version, or
 * an earlier release did so together with the Save.
 */
export const publishedAt = `coalesce((SELECT e.recorded FROM tp_publications e
 WHERE e.post=p.id AND e.version=v.version AND e.action='publish' ORDER BY e.seq DESC LIMIT 1),v.recorded)`;
/** With public reading on, every published version is open to everyone. */
export const released =
	currentPublication + " JOIN tp_public_site s ON s.enabled=1";
/** Whether a published post names the AI companion `c`. */
export const credited =
	"EXISTS(SELECT 1 FROM tp_posts p WHERE p.companion=c.id AND p.published IS NOT NULL)";

export const publicReading = async (env: Bindings) =>
	!!(await env.DB.prepare(
		"SELECT 1 FROM tp_public_site WHERE enabled=1",
	).first());

export async function decide(request: Request, env: Bindings, me: Identity) {
	if (
		request.method !== "POST" ||
		!sameOrigin(request, env) ||
		me.role !== "admin"
	)
		return 403;
	if (
		request.headers.get("content-type")?.split(";")[0] !==
		"application/x-www-form-urlencoded"
	)
		return 415;
	const form = await formFields(request, 1024);
	if (!form) return 413;
	for (const key of form.keys())
		if (
			!["generation", "action", "ack"].includes(key) ||
			form.getAll(key).length !== 1
		)
			return 400;
	const action = form.get("action") ?? "",
		generation = form.get("generation") ?? "";
	if (
		!/^(0|[1-9]\d{0,14})$/.test(generation) ||
		!["enable", "disable"].includes(action) ||
		(action === "enable" && form.get("ack") !== "yes")
	)
		return 400;
	const result =
		await env.DB.prepare(`INSERT INTO tp_public_log(generation,actor,action)
 SELECT generation+1,?1,?2 FROM tp_public_site
 WHERE generation=?3 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?1 AND role='admin')
 AND enabled=(?2='disable') AND NOT EXISTS(SELECT 1 FROM tp_closure)`)
			.bind(me.id, action, Number(generation))
			.run();
	return result.meta.changes ? 303 : 409;
}
