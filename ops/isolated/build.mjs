import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { routeSource } from "../../packages/zudo-team-posts/dist/routes.js";
import { validate, fixture } from "./target.mjs";

const synthetic = process.argv[2] === "--fixture";
const target = validate(
	synthetic ? fixture : JSON.parse(readFileSync(process.argv[2], "utf8")),
	synthetic,
);
mkdirSync(".local", { recursive: true, mode: 0o700 });
const root = mkdtempSync(".local/isolated-");
const { app, mail, origin, database, bucket, bootstrap, sender, recipient } =
	target;
for (const [kind, values] of Object.entries({
	mail: { mail, origin, sender, recipient },
	app: { app, mail, origin, database, bucket, bootstrap },
})) {
	const cwd = resolve(root, kind);
	mkdirSync(cwd);
	for (const file of [
		"cloudflare.config.ts",
		kind === "app" ? "zfb.config.ts" : "worker.js",
	])
		copyFileSync(`ops/isolated/${kind}/${file}`, `${cwd}/${file}`);
	writeFileSync(`${cwd}/target.json`, JSON.stringify(values), { mode: 0o600 });
	const options = {
		cwd,
		stdio: "inherit",
		env: {
			PATH: `${resolve("node_modules/.bin")}:${process.env.PATH}`,
			CI: "true",
			CLOUDFLARE_SEND_METRICS: "false",
		},
	};
	const run = (tool, ...args) =>
		execFileSync(resolve("node_modules/.bin", tool), args, options);
	if (kind === "app") {
		writeFileSync(
			`${cwd}/package.json`,
			JSON.stringify({ private: true, type: "module" }),
		);
		mkdirSync(`${cwd}/node_modules/@takazudo`, { recursive: true });
		symlinkSync(
			resolve("node_modules/.bin"),
			`${cwd}/node_modules/.bin`,
			"dir",
		);
		for (const name of ["zfb-runtime", "zfb", "zfb-adapter-cloudflare"])
			symlinkSync(
				resolve("node_modules/@takazudo", name),
				`${cwd}/node_modules/@takazudo/${name}`,
				"dir",
			);
		symlinkSync(
			resolve("packages/zudo-team-posts"),
			`${cwd}/node_modules/@takazudo/zudo-team-posts`,
			"dir",
		);
		mkdirSync(`${cwd}/pages`);
		mkdirSync(`${cwd}/public`);
		for (const route of ["home", "account", "ready"])
			writeFileSync(
				`${cwd}/pages/${route === "home" ? "index" : route}.tsx`,
				routeSource(route),
			);
		run(
			"zfb",
			"css",
			"--input",
			"node_modules/@takazudo/zudo-team-posts/panel.css",
			"--output",
			"public/team.css",
			"--source",
			"node_modules/@takazudo/zudo-team-posts/dist/index.js",
			"--no-default-highlight-styles",
		);
		run("zfb", "build");
		run("zfb-adapter-cloudflare", "package", "--mode", "isolated");
	} else
		execFileSync(
			process.execPath,
			[
				"--experimental-import-meta-resolve",
				resolve("ops/isolated/pack-mail.mjs"),
			],
			options,
		);
	if (synthetic)
		run("cf", "deploy", "--prebuilt", "--mode", "isolated", "--dry-run");
}
if (synthetic)
	execFileSync(process.execPath, ["ops/isolated/check.mjs", root], {
		stdio: "inherit",
	});
console.log(root);
