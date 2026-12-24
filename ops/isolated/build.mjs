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
import {
	gitRouteSource,
	protocolSource,
	routeSource,
} from "../../packages/zudo-team-posts/dist/routes.js";
import { validate, fixture, firstInstall } from "./target.mjs";

const input = process.argv[2];
const qa = input === "--fixture-qa";
const google = input === "--fixture-google";
const gate = input === "--fixture-gate";
const synthetic = qa || google || gate || input === "--fixture";
function privateInventory() {
	try {
		return JSON.parse(readFileSync(input, "utf8"));
	} catch {
		throw Error("Cannot read private inventory JSON");
	}
}
const target = validate(
	synthetic
		? qa
			? firstInstall
			: {
					...fixture,
					...(google ? { googleSignIn: true } : {}),
					...(gate
						? { siteGate: "password", siteGateLimitNamespace: "1001" }
						: {}),
				}
		: privateInventory(),
	synthetic,
);
const disabled = target.mailMode === "disabled";
mkdirSync(".local", { recursive: true, mode: 0o700 });
const root = mkdtempSync(".local/isolated-");
const {
	app,
	mail,
	origin,
	database,
	bucket,
	artifacts,
	bootstrap,
	sender,
	recipient,
} = target;
for (const [kind, values] of Object.entries({
	mail: disabled
		? { mail, disabled }
		: { mail, origin, sender, recipient, disabled },
	app: {
		app,
		mail,
		origin,
		database,
		bucket,
		artifacts,
		bootstrap,
		disabled,
		googleSignIn: target.googleSignIn,
		siteGate: target.siteGate,
		siteGateLimitNamespace: target.siteGateLimitNamespace,
	},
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
		stdio: synthetic ? "inherit" : "ignore",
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
		writeFileSync(`${cwd}/protocol.tsx`, protocolSource);
		mkdirSync(`${cwd}/pages`);
		mkdirSync(`${cwd}/public/img`, { recursive: true });
		copyFileSync(
			resolve("examples/local/public/favicon.svg"),
			`${cwd}/public/favicon.svg`,
		);
		copyFileSync(
			resolve("examples/local/public/img/social-card.png"),
			`${cwd}/public/img/social-card.png`,
		);
		for (const route of ["home", "account", "ready"])
			writeFileSync(
				`${cwd}/pages/${route === "home" ? "index" : route}.tsx`,
				routeSource(route),
			);
		writeFileSync(`${cwd}/pages/git.tsx`, gitRouteSource);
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
	execFileSync(process.execPath, ["ops/isolated/check.mjs", root, input], {
		stdio: "inherit",
	});
console.log(root);
