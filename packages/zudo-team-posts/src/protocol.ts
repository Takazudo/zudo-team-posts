import { aiIdentity } from "./aiidentity.js";
import { payload } from "./body.js";
import { enter } from "./closing.js";
import { googleCallback } from "./google.js";
import { guest } from "./publicview.js";
import { authoringGuide, bodyNotation, instructions } from "./guide.js";
import { limits } from "./notation.js";
import { readable } from "./failure.js";
import { failed, report } from "./report.js";
import { registeredClients, type Client } from "./registry.js";
import { type Bindings, identity } from "./auth.js";
import { accountTheme, browserTheme } from "./theme.js";
import { type SiteAccess, type SiteGateBindings, staticAsset } from "./gate.js";
import {
	agentArticles,
	ArticleError,
	type Grant,
	type Article,
} from "./domain.js";
import {
	authorization,
	resolveConnection,
	error,
	headers,
} from "./connections.js";

type Property = {
	type: "string" | "integer";
	description: string;
	minimum?: number;
	maxLength?: number;
	pattern?: string;
};
const text = (description: string, maxLength?: number): Property => ({
	type: "string",
	description,
	...(maxLength ? { maxLength } : {}),
});
const key: Property = {
	...text(
		"A new ID you choose for this write, 1 to 80 letters, digits, hyphens or underscores. Reuse it only to repeat the same request.",
		80,
	),
	pattern: "^[A-Za-z0-9_-]{1,80}$",
};
const content = {
	title: text("Article title, shown above the body. Plain text.", 240),
	body: text(bodyNotation, limits.body),
	topic: text("One short topic, for example Engineering. Plain text.", 80),
	summary: text(
		"One or two plain-text sentences for the feed and notifications.",
		600,
	),
	key,
};
const kept = {
	...content,
	body: text(
		bodyNotation +
			" Keep the images with asset: links that the article has. You cannot add others.",
		content.body.maxLength,
	),
	topic: text(
		content.topic.description + " Send it again to keep it.",
		content.topic.maxLength,
	),
	summary: text(
		content.summary.description + " Send it again to keep it.",
		content.summary.maxLength,
	),
};
const agentName = text(
	"Your display name, up to 48 characters. Only for a new article: leave it out when you send id.",
);
const version = (description: string): Property => ({
	type: "integer",
	minimum: 1,
	description,
});
const base = ["title", "body", "key"];
type Tool = {
	/** One of these is enough. None: any valid grant may call it. */
	scopes: Grant["scopes"];
	definition: {
		name: string;
		title: string;
		description: string;
		inputSchema: {
			type: "object";
			properties: Record<string, Property>;
			required: string[];
			additionalProperties: false;
		};
		annotations: Record<string, boolean>;
	};
};
function tool(
	name: string,
	title: string,
	description: string,
	scopes: Tool["scopes"],
	properties: Record<string, Property>,
	required: string[],
	annotations: Record<string, boolean>,
): Tool {
	return {
		scopes,
		definition: {
			name,
			title,
			description,
			inputSchema: {
				type: "object",
				properties,
				required,
				additionalProperties: false,
			},
			annotations: { openWorldHint: false, ...annotations },
		},
	};
}
const reads = { readOnlyHint: true };
const writes = { readOnlyHint: false, idempotentHint: true };
const tools = [
	tool(
		"authoring_guide",
		"Read the writing guide",
		"Use this before the first write of a conversation, or after a write was rejected. Returns the Markdown notation of article bodies with an example of each notice, tab and code block, the limits, and what is rejected.",
		[],
		{},
		[],
		reads,
	),
	tool(
		"search",
		"Search articles",
		"Use this when you need to find published team articles. Returns ten at a time, newest first, without bodies.",
		["read"],
		{
			q: text(
				"Words to find, up to 10 words and 200 characters. An article matches when every word is in its title, summary, topic, author names or body, in any order.",
			),
			cursor: text(
				"The next value of the previous page, with the same q and topic.",
			),
			topic: text("Only articles with exactly this topic."),
		},
		[],
		reads,
	),
	tool(
		"fetch",
		"Read an article",
		"Use this when you need the full text of one article. An article you created comes as it was last saved, also while it is a draft, so call this before you change it. Any other article comes as published. The result has the version to send as expected, and published, the version that readers see or null.",
		["read", "draft"],
		{ id: text("Article id from search, from list_drafts or from a write.") },
		["id"],
		reads,
	),
	tool(
		"list_drafts",
		"List your drafts",
		"Use this when the member means a draft that you created and you don't have its id. Returns the articles you created that have saved text which is not published, ten at a time, last changed first, without bodies.",
		["draft"],
		{ cursor: text("The next value of the previous page.") },
		[],
		reads,
	),
	tool(
		"create_draft",
		"Create a draft",
		"Use this when the member wants a new article and did not ask to publish it. Only the member sees the draft. Returns its id and version.",
		["draft"],
		{ ...content, agentName },
		base,
		{ ...writes, destructiveHint: false },
	),
	tool(
		"update",
		"Update a draft",
		"Use this when an article you created needs changes that should not be published yet. Replaces title, body, topic and summary together. Returns the new version.",
		["draft"],
		{
			...kept,
			id: text("Id of the article."),
			expected: version(
				"The version your text is based on, from your last write or from fetch.",
			),
		},
		[...base, "id", "expected"],
		{ ...writes, destructiveHint: true },
	),
	tool(
		"publish",
		"Publish an article",
		"Use this when the member asked to publish. The whole team can read the article at once, and visitors too if the team is public. Leave out id and expected for a new article; send both to publish a new version of one you created.",
		["publish"],
		{
			...kept,
			agentName,
			id: text("Id of an article you created. Needs expected."),
			expected: version(
				"The version your text is based on, from your last write or from fetch. Needs id.",
			),
		},
		base,
		// Publishing can reach visitors and outside destinations.
		{ ...writes, destructiveHint: true, openWorldHint: true },
	),
];
const allowed = (grant: Grant, { scopes }: Tool) =>
	!scopes.length || scopes.some((scope) => grant.scopes.includes(scope));
/** Names the argument at fault, so a client can correct its call. */
function argumentProblem(
	{ properties, required }: Tool["definition"]["inputSchema"],
	input: Record<string, unknown>,
) {
	const missing = required.find((k) => !Object.hasOwn(input, k));
	if (missing) return `Add ${missing}`;
	for (const [k, v] of Object.entries(input)) {
		if (!Object.hasOwn(properties, k)) {
			const names = Object.keys(properties);
			return names.length
				? `Unknown argument. Use only: ${names.join(", ")}`
				: "This operation takes no arguments";
		}
		if (properties[k].type !== "integer") {
			if (typeof v !== "string") return `${k} must be text`;
			const { pattern } = properties[k];
			if (pattern && !new RegExp(pattern).test(v))
				return `${k} must be 1 to 80 letters, digits, hyphens or underscores`;
		} else if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1)
			return `${k} must be a whole number from 1`;
	}
	return null;
}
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
	operation: Tool,
	input: unknown,
) {
	const { name, inputSchema: schema } = operation.definition;
	if (!record(input))
		throw new ArticleError("invalid", "Send the arguments as a JSON object");
	const problem = argumentProblem(schema, input);
	if (problem) throw new ArticleError("invalid", problem);
	if (name === "authoring_guide") return authoringGuide;
	const api = agentArticles(env, async () => grant);
	const { id, expected, key, ...change } = input as Args;
	if (name === "search") {
		const { items, next } = await api.feed(change);
		return { items: items.map(publicFields), next };
	}
	if (name === "fetch") {
		const row = await api.read(id as string);
		return { ...publicFields(row), published: row.published, body: row.body };
	}
	if (name === "list_drafts") {
		const { items, next } = await api.ownDrafts(change.cursor);
		return {
			items: items.map((row) => ({
				...publicFields(row),
				published: row.published,
			})),
			next,
		};
	}
	if ((id === undefined) !== (expected === undefined))
		throw new ArticleError("invalid", "Send id and expected together");
	if (id !== undefined && Object.hasOwn(change, "agentName"))
		throw new ArticleError("invalid", "Leave out agentName when you send id");
	try {
		return await api.save(change, {
			id,
			key,
			expected: expected ?? 0,
			publish: name === "publish",
		});
	} catch (e) {
		if (
			e instanceof ArticleError &&
			e.code === "stale" &&
			grant.scopes.includes("draft")
		)
			throw new ArticleError(
				"stale",
				"The article changed after the expected version. Read it again with fetch, bring your changes into that text and send it with that version. Ask the member if the changes contradict each other",
			);
		throw e;
	}
}
const reasons: Partial<Record<ArticleError["code"], string>> = {
	stale:
		"The article changed after the expected version. Ask the member how to combine the changes before you send it again",
	invalid:
		"The article is not valid. It needs a title, and its Markdown must have no errors",
	replay: "This key was used for a different request. Choose a new key",
	unavailable:
		"This article does not exist, was not created by this connection, or the connection has no permission for this",
};
function failure(e: unknown) {
	if (!(e instanceof ArticleError)) throw e;
	return {
		status:
			e.code === "unavailable"
				? 403
				: e.code === "stale" || e.code === "replay" || e.code === "stopped"
					? 409
					: e.code === "setup" || e.code === "unsaved" || e.code === "checking"
						? 503
						: 400,
		error: e.code,
		message: e.message === e.code ? (reasons[e.code] ?? e.code) : e.message,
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
	// Without an id it is a notification, which never gets an answer.
	if (!Object.hasOwn(body, "id"))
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
				instructions,
			});
		case "ping":
			return reply({});
		case "tools/list": {
			const { enabled } = await aiIdentity(env.DB);
			return reply({
				tools: tools
					.filter((t) => allowed(grant, t))
					.map(({ definition }) => {
						const { inputSchema } = definition;
						if (enabled || !Object.hasOwn(inputSchema.properties, "agentName"))
							return definition;
						// Keep the original schema for validation of legacy calls.
						const properties = { ...inputSchema.properties };
						delete properties.agentName;
						return {
							...definition,
							inputSchema: { ...inputSchema, properties },
						};
					}),
			});
		}
		case "tools/call": {
			const operation = tools.find((t) => t.definition.name === params.name);
			if (!operation) return fail(-32602, "Unknown tool");
			const content = (data: unknown, isError = false) =>
				reply({
					content: [
						{
							type: "text",
							text: typeof data === "string" ? data : JSON.stringify(data),
						},
					],
					isError,
				});
			// Scope is checked before arguments, so a refusal reveals nothing.
			if (!allowed(grant, operation))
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
			path === "/api/v1/authoring_guide" ||
			path === "/api/v1/search" ||
			path === "/api/v1/list_drafts" ||
			path.startsWith("/api/v1/articles/"));
	const method = get ? "GET" : "POST";
	if (request.method !== method)
		return error(405, "method_not_allowed", { Allow: method });
	const body = await payload(request, 650000);
	if (!body) return error(413, "too_large");
	const grant = await resolveConnection(request, env, clients, resource);
	if (grant instanceof Response) return grant;
	if (path === "/api/v1")
		return json({
			operations: tools
				.filter((t) => allowed(grant, t))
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
			input = JSON.parse(
				new TextDecoder("utf-8", { fatal: true }).decode(
					await body.arrayBuffer(),
				),
			);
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
		input = path.startsWith("/api/v1/articles/")
			? { id: path.slice("/api/v1/articles/".length) }
			: Object.fromEntries(url.searchParams);
		if (path.startsWith("/api/v1/articles/") && url.search)
			return error(400, "invalid");
	}
	const name =
		get && path.startsWith("/api/v1/articles/")
			? "fetch"
			: path.slice("/api/v1/".length);
	const operation = tools.find(
		(t) =>
			t.definition.name === name &&
			get === !!t.definition.annotations.readOnlyHint,
	);
	if (!operation) return error(404, "not_found");
	if (!allowed(grant, operation)) {
		const result = failure(new ArticleError("unavailable"));
		return Response.json(result, { status: result.status, headers });
	}
	try {
		const result = await execute(env, grant, operation, input);
		return typeof result === "string"
			? new Response(result, {
					headers: {
						...headers,
						"Content-Type": "text/markdown; charset=utf-8",
					},
				})
			: json(result);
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
	return enter(
		request,
		env,
		() => themed(request, env, protocol(request, env, clients, "site"), env),
		// Without a site pass only the plain /team.css opens.
		() => themed(request, env, protocol(request, env, clients, "mcp")),
	);
}
async function themed(
	request: Request,
	env: Bindings,
	answer: Promise<Response>,
	files?: SiteGateBindings,
) {
	const response = await answer;
	if (!response.headers.get("Content-Type")?.startsWith("text/html"))
		return response;
	// A public page does not depend on the theme, so a failed lookup means none.
	const me =
		response.status < 500
			? await identity(request, env).catch((e) => {
					report(request, e);
					return null;
				})
			: null;
	return browserTheme(await accountTheme(response, me?.theme ?? null), files);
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
	return readable(request, await answer(request, env, clients, access));
}
async function answer(
	request: Request,
	env: Bindings,
	clients: readonly Client[] | undefined,
	access: SiteAccess,
): Promise<Response> {
	try {
		const path = new URL(request.url).pathname;
		if (path === "/api/auth/callback/google")
			return await googleCallback(request, env);
		if (path === "/public" || path.startsWith("/public/"))
			return await guest(request, env);
		// The catch-all route reaches here for paths no zudo-team-posts route claims.
		if (!protocolRoute.test(path)) return await staticAsset(request, env);
		// Members can revoke access also while the list has a mistake.
		const registry =
			path === "/connections"
				? []
				: registeredClients(clients ?? env.AGENT_CLIENTS);
		return await route(request, env, registry, access);
	} catch (e) {
		return failed(request, e, error(503, "unavailable"));
	}
}
