import { defineConfig } from "@takazudo/zfb/config";
export default defineConfig({
	adapter: "@takazudo/zfb-adapter-cloudflare",
	plugins: [{ name: "@takazudo/zudo-team-posts/routes" }],
	wind: { spec: 1 },
});
