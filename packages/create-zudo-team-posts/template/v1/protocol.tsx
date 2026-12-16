import { getCloudflareContext } from "@takazudo/zfb-adapter-cloudflare";
import type { PageContext } from "@takazudo/zfb/content";
import {
	handleProtocol,
	type Bindings,
} from "@takazudo/zudo-team-posts/server";

export const prerender = false;
export default function Protocol(_: unknown, { request }: PageContext) {
	return handleProtocol(request, getCloudflareContext<Bindings>().env);
}
