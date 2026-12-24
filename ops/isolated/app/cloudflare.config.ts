import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./dist/_worker.js" with { type: "cf-worker" };
import target from "./target.json" with { type: "json" };

const gated = target.siteGate === "password";

export default defineConfig({
	worker: {
		name: target.app,
		entrypoint,
		compatibilityDate: "2026-06-01",
		compatibilityFlags: ["nodejs_compat"],
		workersDev: false,
		previewUrls: false,
		domains: [new URL(target.origin).hostname],
		env: {
			// A gated site serves static files only through the gate.
			...(gated
				? {
						SITE_ASSETS: bindings.assets(),
						SITE_GATE: bindings.text("password"),
						SITE_PASSWORD: bindings.secret(),
						SITE_GATE_LIMIT: bindings.rateLimit({
							namespace: target.siteGateLimitNamespace as string,
							simple: { limit: 10, period: 60 },
						}),
					}
				: { ASSETS: bindings.assets() }),
			DB: bindings.d1({ id: target.database }),
			MEDIA: bindings.r2({ name: target.bucket }),
			ARTIFACTS: bindings.artifacts({ namespace: target.artifacts }),
			ARTIFACTS_NAMESPACE: bindings.text(target.artifacts),
			...(target.disabled
				? {}
				: { MAIL: bindings.worker({ worker: target.mail }) }),
			BETTER_AUTH_URL: bindings.text(target.origin),
			BETTER_AUTH_SECRET: bindings.secret(),
			...(target.googleSignIn === true
				? {
						GOOGLE_CLIENT_ID: bindings.secret(),
						GOOGLE_CLIENT_SECRET: bindings.secret(),
					}
				: {}),
			...(target.bootstrap ? { BOOTSTRAP_EMAIL: bindings.secret() } : {}),
		},
		assets: { notFoundHandling: "404-page", runWorkerFirst: gated },
	},
});
