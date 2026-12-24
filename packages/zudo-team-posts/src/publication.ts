import { sameOrigin, type Bindings, type Identity } from "./auth.js";

// The pointer is authoritative. Publishing can reuse an immutable named
// checkpoint originally recorded as a draft (v.live=0).
export const currentPublication =
	"tp_versions v JOIN tp_posts p ON p.id=v.post AND p.published=v.version";
/** With public reading on, every published version is open to everyone. */
export const released =
	currentPublication + " JOIN tp_public_site s ON s.enabled=1";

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
	if (Number(request.headers.get("content-length")) > 1024) return 413;
	const raw = await request.text();
	if (raw.length > 1024) return 413;
	const form = new URLSearchParams(raw);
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
