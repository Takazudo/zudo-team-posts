import { typographyLink } from "./assets.js";
import { page } from "./account.js";
import { references, report } from "./report.js";
import { pagePolicy } from "./shell.js";
import { memberPage } from "./signinview.js";

const reasons: Record<number, [title: string, message: string]> = {
	400: [
		"This request can’t be used",
		"Something in the address or form is missing or wrong.",
	],
	401: ["Sign in first", "You need to sign in to see this page."],
	403: [
		"Not allowed",
		"You don’t have permission for this, or the request came from another site.",
	],
	// Private teams, private posts and wrong addresses must look the same here.
	404: [
		"Not found",
		"This page doesn’t exist, or you need to sign in to see it.",
	],
	405: [
		"This address can’t be used that way",
		"Open it from a link in the app instead.",
	],
	413: [
		"Too large",
		"What you sent is over the limit. Shorten it or choose a smaller file.",
	],
	415: ["This format can’t be used", "Send the form from the app."],
};
const machine = /^\/(?:api\/(?!auth\/)|oauth\/token|\.well-known\/|ready$)/;
/**
 * Gives a browser a page where the answer would be empty or JSON. It needs no
 * database and says nothing about the team. Everyone else gets the answer as is.
 */
export function readable(request: Request, response: Response) {
	const url = new URL(request.url);
	if (
		response.status < 400 ||
		!request.headers.get("Accept")?.includes("text/html") ||
		response.headers.get("Content-Type")?.startsWith("text/html") ||
		machine.test(url.pathname)
	)
		return response;
	const { status } = response;
	const [title, message] =
		status >= 500
			? [
					"Something went wrong",
					"This isn’t your fault. Try again in a moment.",
				]
			: (reasons[status] ?? reasons[400]);
	const reference =
		status >= 500
			? (references.get(response) ??
				report(request, Error("Answered " + status)))
			: undefined;
	// A sign-in callback works only once, so it has nothing to try again.
	const again =
		status >= 500 &&
		request.method === "GET" &&
		!url.pathname.startsWith("/api/");
	const result = new Response(
		page(
			<div class="tp account">
				<main>
					<h1>{title}</h1>
					<p>{message}</p>
					{reference && (
						<p>
							Reference: <code>{reference}</code>
						</p>
					)}
					{(status === 401 || status === 404) && (
						<form class="fields" action="/account">
							<input
								type="hidden"
								name="back"
								value={
									status === 401 ? url.pathname + url.search : memberPage(url)
								}
							/>
							<button type="submit" class="primary">
								Sign in
							</button>
						</form>
					)}
					<p class="line">
						{again && <a href={url.pathname.replace(/^\/+/, "/") + url.search}>Try again</a>}
						<a href="/">Go to the top page</a>
					</p>
				</main>
			</div>,
			{ title },
		).replace(
			"</head>",
			() => typographyLink + "</head>",
		),
		{ status, headers: response.headers },
	);
	for (const [name, value] of Object.entries({
		"Cache-Control": "private, no-store",
		"Content-Security-Policy": pagePolicy(),
		"Content-Type": "text/html; charset=utf-8",
		"Referrer-Policy": "same-origin",
		"X-Content-Type-Options": "nosniff",
	}))
		result.headers.set(name, value);
	result.headers.delete("Content-Length");
	return result;
}
