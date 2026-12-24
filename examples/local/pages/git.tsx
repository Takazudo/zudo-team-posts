import {getCloudflareContext} from "@takazudo/zfb-adapter-cloudflare"
import type {PageContext} from "@takazudo/zfb/content"
import {gitHistoryRoute,type GitHistoryBindings} from "@takazudo/zudo-team-posts/delivery"

export const prerender = false;
export default function Page(_: unknown,{request}:PageContext){
 return gitHistoryRoute(request,getCloudflareContext<GitHistoryBindings>().env)
}
