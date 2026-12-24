import { migrate, post, seed, worker } from "../scripts/local.mjs";
import { memberLifecycle } from "../packages/zudo-team-posts/dist/server.js";

const key = () => crypto.randomUUID();
export const bodies = {
	first:
		"## The pocket test\n\nOur first A3 proof looked fine on the table.\n\nThe fold ran through the ferry stop.",
	second:
		"## The pocket test\n\nOur first A3 proof looked fine on the table. At the pier, the fold ran straight through the orange dot.\n\nThe fold ran through the ferry stop.",
	published:
		"## The pocket test\n\nOur first A3 proof looked fine on the table. At the pier, the fold ran straight through the orange dot.\n\n## Moving the fold\n\nWe kept the pier where it was.",
	east: "## The pocket test\n\nOur first A3 proof looked fine on the table. At the pier, the fold ran straight through the orange dot.\n\n## Moving the fold\n\nWe kept the pier where it was and shifted the crease one square east.",
	schedule:
		"## The pocket test\n\nOur first A3 proof looked fine on the table. At the pier, the fold ran straight through the orange dot.\n\n## Moving the fold\n\nWe kept the pier where it was and shifted the crease one square east.\n\n## Print schedule\n\nProofs go out on Friday.",
	working:
		"## The pocket test\n\nOur first A3 proof looked fine on the table. At the pier, the fold ran straight through the orange dot.\n\n## Moving the fold\n\nWe kept the pier where it was and shifted the crease one square east.\n\n## Print schedule\n\nProofs go out on Friday. 折り目は桟橋の東側に移しました。",
};
const fields = (body, summary = "Moving the crease one square east.") => ({
	title: "A fold through the harbour",
	summary,
	topic: "Design",
	body,
});

/** Synthetic members and a post with checkpoints, a publication and autosaves. */
export async function historyFixture(extra = {}) {
	const mf = await worker(false, undefined, [], undefined, undefined, extra);
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const env = await mf.getBindings(),
		url = await mf.ready;
	const admin = await seed(mf, "Kit Vale");
	const join = async (email, name) => {
		await post(mf, { action: "invite", email }, admin);
		const result = await post(mf, {
			action: "verify",
			code: mf.messages.at(-1).code,
		});
		const cookie = result.headers.get("set-cookie").split(";")[0];
		await post(mf, { action: "profile", name }, cookie);
		return cookie;
	};
	const coeditor = await join("mina@example.test", "Mina Sato"),
		reader = await join("ren@example.test", "Ren Ito");
	const lookup = (email) =>
		db.prepare("SELECT id FROM user WHERE email=?").bind(email).first("id");
	const ids = {
		owner: await lookup("admin@example.test"),
		coeditor: await lookup("mina@example.test"),
		reader: await lookup("ren@example.test"),
	};
	const request = (cookie) =>
		new Request(url, {
			method: "POST",
			headers: { cookie, origin: url.origin },
		});
	const as = (cookie) => memberLifecycle(env, request(cookie));
	const kit = as(admin),
		mina = as(coeditor);
	const edit = async (who, body, summary) => {
		const state = await who.draft(id);
		await who.sync(id, {
			revision: state.revision,
			fields: fields(body, summary),
			key: key(),
		});
		return who.draft(id);
	};
	const save = async (who, name, notes = "") => {
		const state = await who.draft(id);
		return who.checkpoint(id, {
			head: state.head,
			revision: state.revision,
			name,
			notes,
			key: key(),
		});
	};
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields(bodies.first, "Testing a folded harbour map."),
		key: key(),
	});
	await save(kit, "Add the first map proof");
	// As before migration 0017, when a new co-editor made a version. History leaves it out.
	await db
		.prepare("INSERT INTO tp_sharing VALUES(?,1,?,?,1)")
		.bind(id, ids.owner, ids.coeditor)
		.run();
	await edit(mina, bodies.second, "Testing a folded harbour map.");
	await save(
		mina,
		"Test the second proof",
		"The crease still hides the ferry stop.",
	);
	await edit(kit, bodies.published);
	let state = await kit.draft(id);
	await kit.publish(id, {
		head: state.head,
		revision: state.revision,
		key: key(),
	});
	await edit(kit, bodies.east);
	await save(
		kit,
		"Move the fold east",
		"Keeps the ferry marker visible when folded in one hand.",
	);
	await edit(mina, bodies.schedule);
	await save(mina, "Add print schedule");
	await edit(kit, bodies.working);
	// Spread the synthetic history across days so date grouping is visible.
	const day = 86400,
		now = Math.floor(Date.now() / 1000);
	const plan = [
		[1, now - 3 * day + 3600],
		[3, now - day - 3600 * 5],
		[4, now - day - 3600 * 2],
		[5, now - 3600 * 3],
		[6, now - 3600 * 2],
	];
	for (const [version, at] of plan)
		await db
			.prepare("UPDATE tp_versions SET recorded=? WHERE post=? AND version=?")
			.bind(at, id, version)
			.run();
	await db
		.prepare("UPDATE tp_publications SET recorded=? WHERE post=?")
		.bind(now - day - 3600 * 2, id)
		.run();
	const saves = (
		await db
			.prepare("SELECT id FROM tp_saves WHERE post=? ORDER BY id")
			.bind(id)
			.all()
	).results.map((r) => r.id);
	const saveTimes = [
		now - 3 * day + 1800,
		now - day - 3600 * 6,
		now - day - 3600 * 3,
		now - 3600 * 4,
		now - 3600 * 2.5,
		now - 600,
	];
	for (const [i, sid] of saves.entries())
		await db
			.prepare("UPDATE tp_saves SET recorded=?,started=? WHERE id=?")
			.bind(
				saveTimes[Math.min(i, saveTimes.length - 1)],
				saveTimes[Math.min(i, saveTimes.length - 1)],
				sid,
			)
			.run();
	state = await kit.draft(id);
	return {
		mf,
		db,
		env,
		url,
		id,
		ids,
		cookies: { admin, coeditor, reader },
		as,
		kit,
		mina,
		edit,
		state,
	};
}
