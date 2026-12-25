import { protocolPaths } from "./routes.js";

/** Every value that `view` can have on the home route. */
export const views: ReadonlySet<string> = new Set(
	"feed starred drafts write history settings post profile collection assets media notifications search public team slack sign-in typography font stylesheet navigation".split(
		" ",
	),
);
const paths: string[] = ["/", "/ready", "/account", ...protocolPaths];
/** The route without its ids or query, so the log holds no address. */
function routeOf(request: Request) {
	const { pathname, searchParams } = new URL(request.url);
	const view = searchParams.get("view");
	const path =
		paths.find((known) =>
			new RegExp("^" + known.replace(/\[\w+\]/g, "[^/]+") + "$").test(pathname),
		) ?? "other";
	return (
		request.method +
		" " +
		path +
		(path === "/" && view && views.has(view) ? " " + view : "")
	);
}
/** Error messages can quote input, so quoted text, addresses and keys go. */
function describe(error: unknown) {
	if (!(error instanceof Error)) {
		// Better Auth throws the answer of a provider as a plain object. Its
		// description can hold anything, its code is one of a fixed list.
		const { status, error: code } = Object(error);
		const answer = [
			Number.isInteger(status) ? status : "",
			/^[a-z_]{1,40}$/.test(code) ? code : "",
		].filter(Boolean);
		return answer.length ? "Answered " + answer.join(" ") : typeof error;
	}
	if (error instanceof SyntaxError) return error.name;
	const message = error.message
		.split("\n")[0]
		.replace(/(["'`]).*\1/g, "…")
		.replace(/\bhttps?:\/\/\S+/g, "[address]")
		.replace(/\S+@\S+/g, "[email]")
		.replace(/(?=[\w+/=.-]*\d)[\w+/=.-]{16,}/g, "[key]")
		.slice(0, 200);
	return error.name + ": " + message;
}
const logged = new WeakMap<object, string>();
/** Logs an unexpected error once and returns the reference its visitor sees. */
export function report(source: Request | string, error: unknown) {
	const known =
		typeof error === "object" && error ? logged.get(error) : undefined;
	if (known) return known;
	const reference = crypto.randomUUID().slice(0, 8);
	if (typeof error === "object" && error) logged.set(error, reference);
	console.error(
		`Unexpected error ${reference} in ${typeof source === "string" ? source : routeOf(source)}: ${describe(error)}`,
	);
	return reference;
}
/** The reference behind an answer made by failed(). */
export const references = new WeakMap<Response, string>();
/** Logs the error behind `response` and remembers the reference for its page. */
export function failed(request: Request, error: unknown, response: Response) {
	references.set(response, report(request, error));
	return response;
}
