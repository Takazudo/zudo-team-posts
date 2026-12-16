export function routeSource(route: "home" | "ready" | "account") {
	return `import {getCloudflareContext} from "@takazudo/zfb-adapter-cloudflare"
import type {PageContext} from "@takazudo/zfb/content"
import {handle,type Bindings} from "@takazudo/zudo-team-posts/server"

export const prerender = false;
export default function Page(_: unknown,{request}:PageContext){
 return handle(request,getCloudflareContext<Bindings>().env,"${route}")
}
`;
}
