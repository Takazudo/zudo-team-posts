import type { Bindings } from "./auth.js";

// Uncorrelated so SQLite can evaluate the decision once for a whole result set.
export const namesEnabled =
	"EXISTS(SELECT 1 FROM tp_ai_identity WHERE enabled=1)";
export const disclosedName = `CASE WHEN ${namesEnabled} THEN p.agent END`;

export async function aiIdentity(db: Bindings["DB"]) {
	return (
		(await db
			.prepare(
				"SELECT enabled,generation FROM tp_ai_identity WHERE singleton=1",
			)
			.first<{ enabled: number; generation: number }>()) ?? {
			enabled: 0,
			generation: 0,
		}
	);
}

export async function changeIdentity(
	db: Bindings["DB"],
	actor: string,
	form: URLSearchParams,
) {
	const generation = form.get("generation") ?? "";
	const enabled = form.get("enabled");
	if (
		form.size !== 3 ||
		form.get("action") !== "identity" ||
		!/^(0|[1-9]\d{0,14})$/.test(generation) ||
		(enabled !== "0" && enabled !== "1")
	)
		return 400;
	const result = await db
		.prepare(`INSERT INTO tp_ai_identity(singleton,enabled,generation)
 SELECT 1,?1,?2+1 WHERE ?2=coalesce((SELECT generation FROM tp_ai_identity),0)
 AND ?1!=coalesce((SELECT enabled FROM tp_ai_identity),0)
 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?3 AND role='admin')
 AND NOT EXISTS(SELECT 1 FROM tp_closure)
 ON CONFLICT(singleton) DO UPDATE SET enabled=excluded.enabled,generation=excluded.generation`)
		.bind(Number(enabled), Number(generation), actor)
		.run();
	return result.meta.changes ? 303 : 409;
}
