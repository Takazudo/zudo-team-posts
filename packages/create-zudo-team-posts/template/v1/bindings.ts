import type { Bindings, TeamViews } from "@takazudo/zudo-team-posts/server";
export interface LocalEnv extends Bindings {
	DB: D1Database;
	MEDIA: R2Bucket;
	ASSETS: Fetcher;
}

// Optional fourth argument of handle(). Omit a renderer to use its runtime default.
export type HostViews = Partial<TeamViews>;
