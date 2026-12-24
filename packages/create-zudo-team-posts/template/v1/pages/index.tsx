import {getCloudflareContext} from "@takazudo/zfb-adapter-cloudflare"
import type {PageContext} from "@takazudo/zfb/content"
import {handle} from "@takazudo/zudo-team-posts/server"
import {afterGitWrites,type GitHistoryBindings} from "@takazudo/zudo-team-posts/delivery"

export const prerender = false;
export default async function Page(_: unknown,{request}:PageContext){
 const {env,ctx}=getCloudflareContext<GitHistoryBindings>()
 return afterGitWrites(request,await handle(request,env,"home"),env,ctx)
}
