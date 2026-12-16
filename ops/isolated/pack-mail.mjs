// Use the same pinned Build Output implementation as the ZFB adapter.
// The mail module is self-contained, with no frontend, Vite or assets.
import { copyFileSync, mkdirSync } from "node:fs";
const resolve = (name) =>
	import.meta.resolve(
		name,
		import.meta.resolve("@takazudo/zfb-adapter-cloudflare"),
	);
const { loadAndParseConfig } = await import(resolve("@cloudflare/config"));
const {
	getWorkerBundleDir,
	readBuildOutput,
	writeWorkerConfig,
	writeRootConfig,
} = await import(resolve("@cloudflare/build-output-utils"));
const root = process.cwd();
const buildContext = { mode: "isolated", isPreview: false };
const { config } = await loadAndParseConfig(
	`${process.cwd()}/cloudflare.config.ts`,
	buildContext,
);
const bundle = getWorkerBundleDir(root);
mkdirSync(bundle, { recursive: true });
copyFileSync("worker.js", `${bundle}/worker.js`);
await writeWorkerConfig({
	root,
	config: config.worker,
	manifest: {
		type: "complete",
		mainModule: "worker.js",
		modules: { "worker.js": { type: "esm" } },
	},
});
await writeRootConfig({ root, settings: config.settings, buildContext });
await readBuildOutput(root);
