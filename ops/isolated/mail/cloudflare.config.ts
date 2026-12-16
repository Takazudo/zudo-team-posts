import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./worker.js" with { type: "cf-worker" };
import target from "./target.json" with { type: "json" };
export default defineConfig({
	worker: {
		name: target.mail,
		entrypoint,
		compatibilityDate: "2026-06-01",
		workersDev: false,
		previewUrls: false,
		env: target.disabled
			? { MAIL_MODE: bindings.text("disabled") }
			: {
					APP_ORIGIN: bindings.text(target.origin),
					FROM: bindings.text(target.sender),
					TO: bindings.text(target.recipient),
				},
	},
});
