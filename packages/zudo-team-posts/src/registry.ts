import type { Grant } from "./domain.js";
export type Client = { id: string; redirect: string; scopes: Grant["scopes"] };
export const permissions = ["read", "draft", "publish"] as const;
export const descriptions = {
	read: "Read published team articles",
	draft: "Create drafts, and read and edit the ones it created",
	publish:
		"Publish articles to the team, and to visitors if the team is public, including first-publication notifications",
};
/** `list` is the text of AGENT_CLIENTS, or the list that a host passes itself. */
type Registered = readonly Client[] | string | undefined;
function parsed(list: Registered): unknown {
	if (typeof list !== "string") return list ?? [];
	try {
		return JSON.parse(list);
	} catch {
		return undefined;
	}
}
const clientId = /^[\w.-]{1,100}$/;
function callback(address: unknown) {
	if (typeof address !== "string" || !URL.canParse(address)) return false;
	const url = new URL(address);
	return (
		url.protocol === "https:" &&
		!url.username &&
		!url.password &&
		!url.hash &&
		!url.search &&
		url.href === address
	);
}
/** What is wrong with the list, for the log. It quotes nothing from it. */
export function registryProblem(list: Registered): string | null {
	const clients = parsed(list);
	if (!Array.isArray(clients)) return "AGENT_CLIENTS must be a JSON array";
	const ids = new Set<string>();
	for (const [index, client] of clients.entries()) {
		const entry = `AGENT_CLIENTS, entry ${index + 1}: `;
		if (typeof client?.id !== "string" || !clientId.test(client.id))
			return entry + "id must be 1 to 100 letters, digits, dots, underscores or hyphens";
		if (ids.has(client.id)) return entry + "an earlier entry has the same id";
		if (!callback(client.redirect))
			return (
				entry +
				"redirect must be a full https address with a path, without query or fragment"
			);
		if (
			!Array.isArray(client.scopes) ||
			!client.scopes.length ||
			!client.scopes.every((s: unknown) => permissions.some((p) => s === p))
		)
			return entry + "scopes must list read, draft or publish";
		ids.add(client.id);
	}
	return null;
}
/** The apps that may connect. A list with a mistake admits none of them. */
export function registeredClients(list: Registered) {
	const problem = registryProblem(list);
	if (problem) throw Error(problem);
	return parsed(list) as readonly Client[];
}
export function clientFor(
	clients: readonly Client[],
	id: string | null,
	redirect: string | null,
) {
	const matches = clients.filter((c) => c.id === id);
	if (
		matches.length !== 1 ||
		!id ||
		!clientId.test(id) ||
		redirect !== matches[0].redirect ||
		!callback(redirect)
	)
		return;
	return matches[0];
}
