import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./dist/_worker.js" with { type: "cf-worker" };
// siteGate.type is "off" or "password". Password mode needs the SITE_PASSWORD
// Worker secret and an account-unique rate-limit namespace id. See README.md.
const siteGate: { type: "off" | "password"; limitNamespace: string } = {
	type: "off",
	limitNamespace: "1001",
};
// The Cloudflare Artifacts namespace that keeps the Git repository of every post.
const artifacts = "team-posts";
const gated = siteGate.type === "password";
export default defineConfig({
	worker: {
		name: "team-posts-local",
		entrypoint,
		compatibilityDate: "2026-06-01",
		compatibilityFlags: ["nodejs_compat"],
		env: {
			DB: bindings.d1(),
			MEDIA: bindings.r2(),
			ARTIFACTS: bindings.artifacts({ namespace: artifacts }),
			ARTIFACTS_NAMESPACE: bindings.text(artifacts),
			// The gate must run before static files, so they move off ASSETS.
			...(gated
				? {
						SITE_ASSETS: bindings.assets(),
						SITE_GATE: bindings.text("password"),
						SITE_PASSWORD: bindings.secret(),
						SITE_GATE_LIMIT: bindings.rateLimit({
							namespace: siteGate.limitNamespace,
							simple: { limit: 10, period: 60 },
						}),
					}
				: { ASSETS: bindings.assets() }),
		},
		assets: { notFoundHandling: "404-page", runWorkerFirst: gated },
	},
});
