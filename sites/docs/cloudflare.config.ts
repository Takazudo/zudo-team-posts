// Static assets only. An operator attaches the custom domain; deploys never do.
export default {
	worker: {
		name: "zudo-team-posts-docs",
		compatibilityDate: "2026-06-01",
		workersDev: false,
		previewUrls: false,
		assets: {
			htmlHandling: "auto-trailing-slash",
			notFoundHandling: "404-page",
		},
	},
};
