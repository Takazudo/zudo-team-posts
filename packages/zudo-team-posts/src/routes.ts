// `gitHistory` gives the home route documented in docs/setup.md#optional-git-history:
// it starts a delivery slice after each response. Hosts opt in by copying it.
export function routeSource(
	route: "home" | "ready" | "account",
	options: { gitHistory?: boolean } = {},
) {
	if (options.gitHistory) {
		if (route !== "home")
			throw Error("Only the home route delivers Git history");
		return `import {getCloudflareContext} from "@takazudo/zfb-adapter-cloudflare"
import type {PageContext} from "@takazudo/zfb/content"
import {handle} from "@takazudo/zudo-team-posts/server"
import {afterGitWrites,type GitHistoryBindings} from "@takazudo/zudo-team-posts/delivery"

export const prerender = false;
export default async function Page(_: unknown,{request}:PageContext){
 const {env,ctx}=getCloudflareContext<GitHistoryBindings>()
 return afterGitWrites(request,await handle(request,env,"home"),env,ctx)
}
`;
	}
	return `import {getCloudflareContext} from "@takazudo/zfb-adapter-cloudflare"
import type {PageContext} from "@takazudo/zfb/content"
import {handle,type Bindings} from "@takazudo/zudo-team-posts/server"

export const prerender = false;
export default function Page(_: unknown,{request}:PageContext){
 return handle(request,getCloudflareContext<Bindings>().env,"${route}")
}
`;
}

/** The optional `pages/git.tsx`: read tokens and per-version export. */
export const gitRouteSource = `import {getCloudflareContext} from "@takazudo/zfb-adapter-cloudflare"
import type {PageContext} from "@takazudo/zfb/content"
import {gitHistoryRoute,type GitHistoryBindings} from "@takazudo/zudo-team-posts/delivery"

export const prerender = false;
export default function Page(_: unknown,{request}:PageContext){
 return gitHistoryRoute(request,getCloudflareContext<GitHistoryBindings>().env)
}
`;

export const protocolPaths = [
	"/api/auth/callback/google",
	"/public",
	"/public/articles/[slug]",
	"/public/images/[slug]/[asset]",
	"/.well-known/oauth-authorization-server",
	"/.well-known/oauth-protected-resource/api/mcp",
	"/.well-known/oauth-protected-resource/api/v1",
	"/oauth/authorize",
	"/oauth/token",
	"/connections",
	"/api/mcp",
	"/api/v1",
	"/api/v1/authoring_guide",
	"/api/v1/search",
	"/api/v1/articles/[id]",
	"/api/v1/create_draft",
	"/api/v1/update",
	"/api/v1/publish",
] as const;

export const staticPath = "/[...path]";

export default {
	name: "team-posts-protocol",
	setup({ injectRoute }) {
		for (const path of protocolPaths)
			injectRoute(path, "./protocol.tsx", { prerender: false });
		// Unclaimed paths reach the protocol handler so the optional site gate
		// covers static files too. With the gate off it answers a bare 404.
		injectRoute(staticPath, "./protocol.tsx", { prerender: false });
	},
} satisfies import("@takazudo/zfb/plugins").ZfbPlugin;

export const protocolSource = `import { getCloudflareContext } from "@takazudo/zfb-adapter-cloudflare";
import type { PageContext } from "@takazudo/zfb/content";
import {
	handleProtocol,
	type Bindings,
} from "@takazudo/zudo-team-posts/server";

export const prerender = false;
export default function Protocol(_: unknown, { request }: PageContext) {
	return handleProtocol(request, getCloudflareContext<Bindings>().env);
}
`;
