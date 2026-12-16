import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { TeamPanel } from "./index.js";
export interface Bindings {
	DB: {
		prepare(sql: string): {
			bind(value: string): { first<T>(): Promise<T | null> };
			first<T>(): Promise<T | null>;
		};
	};
	MEDIA: { head(key: string): Promise<unknown> };
}
export interface Delivery {
	mail(text: string): Promise<void>;
	slack(text: string): Promise<void>;
}
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
export async function handle(
	request: Request,
	env: Bindings,
	route: "home" | "ready",
) {
	const reply = (status: number) => new Response(null, { status, headers });
	if (request.method !== "GET") return reply(405);
	try {
		if (route === "ready") {
			const row = await env.DB.prepare(
				"SELECT id FROM tp_migrations WHERE id='0001'",
			).first();
			await env.MEDIA.head("readiness");
			return reply(row ? 204 : 503);
		}
		const token = request.headers
			.get("Cookie")
			?.match(/(?:^|;\s*)preview=([a-f0-9]{64})(?:;|$)/)?.[1];
		if (!token) return reply(401);
		const row = await env.DB.prepare(
			"SELECT name FROM preview_sessions WHERE token=? AND expires>unixepoch()",
		)
			.bind(token)
			.first<{ name: string }>();
		if (!row) return reply(401);
		return new Response(documentHtml(row.name), {
			headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
		});
	} catch {
		return reply(503);
	}
}
export function documentHtml(name: string) {
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Team Posts</title><link rel="stylesheet" href="/team.css"></head><body>${renderToString(TeamPanel({ name }))}</body></html>`;
}
