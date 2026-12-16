import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./dist/_worker.js" with { type: "cf-worker" };
export default defineConfig({
	worker: {
		name: "team-posts-example",
		entrypoint,
		compatibilityDate: "2026-06-01",
		compatibilityFlags: ["nodejs_compat"],
		env: { ASSETS: bindings.assets(), DB: bindings.d1(), MEDIA: bindings.r2() },
		assets: { notFoundHandling: "404-page", runWorkerFirst: false },
	},
});
