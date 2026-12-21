import { googleCallback } from "./google.js";
import { guest } from "./publicview.js";
import { validRegistry, type Client } from "./registry.js";
import type { Bindings } from "./auth.js";
import { type SiteAccess, siteGate, staticAsset } from "./gate.js";
import {
	agentArticles,
	ArticleError,
	type Grant,
	type Article,
} from "./domain.js";
import {
	authorization,
	payload,
	resolveConnection,
	error,
	headers,
} from "./connections.js";

const string = { type: "string" };
const expected = { type: "integer", minimum: 1 };
const content = {
	title: string,
	body: string,
	topic: string,
	summary: string,
	key: string,
};
const create = { ...content, agentName: string };
const base = ["title", "body", "key"];
function tool(
	name: string,
	description: string,
	scope: Grant["scopes"][number],
	properties: Record<string, { type: string }>,
	required: string[],
) {
	return {
		scope,
		definition: {
			name,
			description,
			inputSchema: {
				type: "object",
				properties,
				required,
				additionalProperties: false,
			},
		},
	};
}
const tools = [
	tool(
		"search",
		"Search published team articles",
		"read",
		{ q: string, cursor: string, topic: string },
		[],
	),
	tool("fetch", "Read one published team article", "read", { id: string }, [
		"id",
	]),
	tool(
		"create_draft",
		"Save privately without publishing",
		"draft",
		create,
		base,
	),
	tool(
		"update",
		"Replace a draft at its current revision without publishing",
		"draft",
		{ ...content, id: string, expected },
		[...base, "id", "expected"],
	),
	tool(
		"publish",
		"Publish to the team. Supply both id and expected for an existing post. Only new posts accept agentName.",
		"publish",
		{ ...create, id: string, expected },
		base,
	),
];
const record = (x: unknown): x is Record<string, unknown> =>
	!!x && typeof x === "object" && !Array.isArray(x);
function publicFields(row: Omit<Article, "body">) {
	const { id, title, topic, summary, version, recorded, name, agent, isAgent } =
		row;
	return { id, title, topic, summary, version, recorded, name, agent, isAgent };
}
type Args = {
	id?: string;
	expected?: number;
	key: string;
	title: string;
	body: string;
	q?: string;
	cursor?: string;
	topic?: string;
};
async function execute(
	env: Bindings,
	grant: Grant,
	operation: (typeof tools)[number],
	input: unknown,
) {
	const { name, inputSchema: schema } = operation.definition;
	if (
		!record(input) ||
		schema.required.some((k) => !Object.hasOwn(input, k)) ||
		Object.entries(input).some(
			([k, v]) =>
				!Object.hasOwn(schema.properties, k) ||
				(schema.properties[k].type === "integer"
					? typeof v !== "number" || !Number.isSafeInteger(v) || v < 1
					: typeof v !== "string"),
		)
	)
		throw new ArticleError("invalid");
	const api = agentArticles(env, async () => grant);
	const { id, expected, key, ...change } = input as Args;
	if (name === "search") {
		const { items, next } = await api.feed(change);
		return { items: items.map(publicFields), next };
	}
	if (name === "fetch") {
		const row = await api.read(id as string);
		return { ...publicFields(row), body: row.body };
	}
	if ((id === undefined) !== (expected === undefined))
		throw new ArticleError("invalid");
	return api.save(change, {
		id,
		key,
		expected: expected ?? 0,
		publish: name === "publish",
	});
}
function failure(e: unknown) {
	if (!(e instanceof ArticleError)) throw e;
	return {
		status:
			e.code === "unavailable"
				? 403
				: e.code === "stale" || e.code === "replay"
					? 409
					: 400,
		error: e.code,
		message: e.message,
	};
}
const json = (data: unknown) => Response.json(data, { headers });
const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];
async function mcp(
	request: Request,
	env: Bindings,
	grant: Grant,
	body: unknown,
) {
	const version = request.headers.get("MCP-Protocol-Version");
	if (version && !versions.includes(version))
		return error(400, "unsupported_version");
	const id =
		record(body) && (typeof body.id === "string" || typeof body.id === "number")
			? body.id
			: null;
	const reply = (result: unknown) => json({ jsonrpc: "2.0", id, result });
	const fail = (code: number, message: string) =>
		json({ jsonrpc: "2.0", id, error: { code, message } });
	if (
		!record(body) ||
		body.jsonrpc !== "2.0" ||
		typeof body.method !== "string"
	)
		return fail(-32600, "Invalid request");
	if (body.method === "notifications/initialized" && !Object.hasOwn(body, "id"))
		return new Response(null, { status: 202, headers });
	if (id === null) return fail(-32600, "Invalid request");
	const params = body.params ?? {};
	if (!record(params)) return fail(-32602, "Invalid params");
	switch (body.method) {
		case "initialize":
			if (typeof params.protocolVersion !== "string")
				return fail(-32602, "Missing protocolVersion");
			return reply({
				protocolVersion: versions.includes(params.protocolVersion)
					? params.protocolVersion
					: versions[0],
				capabilities: { tools: {} },
				serverInfo: { name: "team-posts", version: "1.0.0" },
			});
		case "ping":
			return reply({});
		case "tools/list":
			return reply({
				tools: tools
					.filter((t) => grant.scopes.includes(t.scope))
					.map((t) => t.definition),
			});
		case "tools/call": {
			const operation = tools.find((t) => t.definition.name === params.name);
			if (!operation) return fail(-32602, "Unknown tool");
			const content = (data: unknown, isError = false) =>
				reply({
					content: [{ type: "text", text: JSON.stringify(data) }],
					isError,
				});
			// Scope is checked before arguments, so a refusal reveals nothing.
			if (!grant.scopes.includes(operation.scope))
				return content(failure(new ArticleError("unavailable")), true);
			try {
				return content(
					await execute(env, grant, operation, params.arguments ?? {}),
				);
			} catch (e) {
				return content(failure(e), true);
			}
		}
		default:
			return fail(-32601, "Method not found");
	}
}
async function route(
	request: Request,
	env: Bindings,
	clients: readonly Client[],
	access: SiteAccess,
) {
	const url = new URL(request.url),
		path = url.pathname,
		origin = request.headers.get("Origin");
	if (
		url.origin !== env.BETTER_AUTH_URL ||
		!(
			url.protocol === "https:" ||
			(url.protocol === "http:" && url.hostname === "127.0.0.1")
		) ||
		(origin !== null && origin !== url.origin)
	)
		return error(403, "forbidden");
	const resource =
		path === "/api/mcp"
			? path
			: path === "/api/v1" || path.startsWith("/api/v1/")
				? "/api/v1"
				: null;
	if (!resource) return authorization(request, env, clients, access);
	const rpc = resource === "/api/mcp";
	const get =
		!rpc &&
		(path === "/api/v1" ||
			path === "/api/v1/search" ||
			path.startsWith("/api/v1/articles/"));
	const method = get ? "GET" : "POST";
	if (request.method !== method)
		return error(405, "method_not_allowed", { Allow: method });
	const body = get ? "" : await payload(request, 650000);
	if (body === null) return error(413, "too_large");
	const grant = await resolveConnection(request, env, clients, resource);
	if (grant instanceof Response) return grant;
	if (path === "/api/v1")
		return json({
			operations: tools
				.filter((t) => grant.scopes.includes(t.scope))
				.map((t) => t.definition.name),
		});
	let input: unknown;
	if (!get) {
		if (
			request.headers
				.get("Content-Type")
				?.split(";")[0]
				.trim()
				.toLowerCase() !== "application/json"
		)
			return error(415, "expected_json");
		try {
			input = JSON.parse(body);
		} catch {
			return rpc
				? json({
						jsonrpc: "2.0",
						id: null,
						error: { code: -32700, message: "Parse error" },
					})
				: error(400, "invalid_json");
		}
		if (rpc) return mcp(request, env, grant, input);
	} else {
		if (new Set(url.searchParams.keys()).size !== url.searchParams.size)
			return error(400, "invalid");
		input =
			path === "/api/v1/search"
				? Object.fromEntries(url.searchParams)
				: { id: path.slice("/api/v1/articles/".length) };
		if (path !== "/api/v1/search" && url.search) return error(400, "invalid");
	}
	const name =
		get && path !== "/api/v1/search" ? "fetch" : path.slice("/api/v1/".length);
	const operation = tools.find(
		(t) => t.definition.name === name && get === (t.scope === "read"),
	);
	if (!operation) return error(404, "not_found");
	if (!grant.scopes.includes(operation.scope)) {
		const result = failure(new ArticleError("unavailable"));
		return Response.json(result, { status: result.status, headers });
	}
	try {
		return json(await execute(env, grant, operation, input));
	} catch (e) {
		const result = failure(e);
		return Response.json(result, { status: result.status, headers });
	}
}
const protocolRoute =
	/^\/(?:api\/(?:mcp|v1(?:\/.*)?)|oauth\/(?:authorize|token)|connections|\.well-known\/oauth-(?:authorization-server|protected-resource\/api\/(?:mcp|v1)))$/;
export function handleProtocol(
	request: Request,
	env: Bindings,
	clients?: readonly Client[],
) {
	return siteGate(
		request,
		env,
		() => protocol(request, env, clients, "site"),
		() => protocol(request, env, clients, "mcp"),
	);
}
async function protocol(
	request: Request,
	env: Bindings,
	clients: readonly Client[] | undefined,
	access: SiteAccess,
): Promise<Response> {
	// HEAD answers exactly like GET, without a body.
	if (request.method === "HEAD") {
		const response = await protocol(
			new Request(request, { method: "GET" }),
			env,
			clients,
			access,
		);
		return new Response(null, {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers,
		});
	}
	try {
		const path = new URL(request.url).pathname;
		if (path === "/api/auth/callback/google")
			return await googleCallback(request, env);
		if (path === "/public" || path.startsWith("/public/"))
			return guest(request, env);
		// The catch-all route reaches here for paths no Team Posts route claims.
		if (!protocolRoute.test(path)) return await staticAsset(request, env);
		const registry = clients ?? JSON.parse(env.AGENT_CLIENTS ?? "[]");
		if (!validRegistry(registry)) return error(503, "unavailable");
		return await route(request, env, registry, access);
	} catch {
		return error(503, "unavailable");
	}
}
