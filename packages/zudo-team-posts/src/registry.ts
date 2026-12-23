import type { Grant } from "./domain.js";
export type Client = { id: string; redirect: string; scopes: Grant["scopes"] };
export const permissions = ["read", "draft", "publish"] as const;
export const descriptions = {
	read: "Read published team articles",
	draft: "Create and edit drafts for this app",
	publish:
		"Publish articles to the team, including first-publication notifications",
};
export function validRegistry(input: unknown): input is readonly Client[] {
	if (!Array.isArray(input)) return false;
	const ids = new Set<string>();
	for (const client of input) {
		if (
			!client ||
			typeof client.id !== "string" ||
			typeof client.redirect !== "string" ||
			!Array.isArray(client.scopes) ||
			!client.scopes.length ||
			!client.scopes.every((s: unknown) => permissions.some((p) => s === p)) ||
			ids.has(client.id) ||
			!URL.canParse(client.redirect) ||
			!clientFor([client], client.id, client.redirect)
		)
			return false;
		ids.add(client.id);
	}
	return true;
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
		!/^[\w.-]{1,100}$/.test(id) ||
		!redirect ||
		redirect !== matches[0].redirect
	)
		return;
	const url = new URL(redirect);
	if (
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.hash ||
		url.search ||
		url.href !== redirect
	)
		return;
	return matches[0];
}
