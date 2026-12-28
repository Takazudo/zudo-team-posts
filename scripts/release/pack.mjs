import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	chmodSync,
	copyFileSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { migrations } from "../../packages/zudo-team-posts/src/migrations.ts";

export const runtime = "@takazudo/zudo-team-posts";
export const initializer = "create-zudo-team-posts";
export const names = [runtime, initializer];
const manifestVersion = (dir) =>
	JSON.parse(
		readFileSync(
			new URL("../../packages/" + dir + "/package.json", import.meta.url),
		),
	).version;
// The release version is whatever the reviewed package manifests at this
// commit say; both packages always ship as one pair with the same version.
export function releaseVersion(read = manifestVersion) {
	const pair = [read("zudo-team-posts"), read("create-zudo-team-posts")];
	assert.equal(pair[0], pair[1], "Both packages must share one version");
	assert.match(
		pair[0],
		/^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/,
	);
	return pair[0];
}
export const version = releaseVersion();
export const digest = (data, algorithm = "sha256", format = "hex") =>
	createHash(algorithm).update(data).digest(format);
export function verifyBytes(bytes, pack) {
	assert.equal(bytes.length, pack.size);
	assert.equal(digest(bytes), pack.sha256);
	assert.equal("sha512-" + digest(bytes, "sha512", "base64"), pack.integrity);
}
const shared = ["package.json", "README.md", "LICENSE", "CHANGELOG.md"];
export const inventory = [
	[
		...shared,
		"panel.css",
		"themes.css",
		"NOTICE.txt",
		"team-fonts/OFL.txt",
		..."ArchivoBlack-latin AtkinsonHyperlegible-400-latin AtkinsonHyperlegible-700-latin AtkinsonHyperlegible-italic-400-latin AtkinsonHyperlegible-italic-700-latin CormorantGaramond-latin CrimsonPro-latin-italic CrimsonPro-latin EBGaramond-latin-italic EBGaramond-latin Fraunces-latin IBMPlexSans-italic-latin IBMPlexSans-latin InterTight-latin JetBrainsMono-latin JosefinSans-latin Jost-italic-latin Jost-latin Manrope-latin NotoSans-italic-latin NotoSans-latin Nunito-latin PlayfairDisplay-latin ShipporiMincho-500-latin ShipporiMincho-600-latin ShipporiMincho-700-latin ShipporiMinchoB1-600-latin ShipporiMinchoB1-700-latin ShipporiMinchoB1-800-latin SourceSans3-italic-latin SourceSans3-latin SourceSerif4-italic-latin SourceSerif4-latin SpaceGrotesk-latin VT323-latin ZenKakuGothicNew-400-latin ZenKakuGothicNew-500-latin ZenKakuGothicNew-700-latin"
			.split(" ")
			.map((name) => "team-fonts/" + name + ".woff2"),
		..."account administration aiidentity appearance assets auth blocks body clicks closing collections commentmarkup comments commits connections connectionview content copies delivery domain edits excerpt failure feedview fields footer gate githistory google guide highlight history icons images inbox index inter invitations jpeg leaving lifecycle mail mailview media members migrations notation notifications notificationview protocol publication publicview query reader registry report resources routes saving search server shell signin signinsettings signinview studio texts theme themelist time view writer writerbundle"
			.split(" ")
			.flatMap((name) => ["dist/" + name + ".js", "dist/" + name + ".d.ts"]),
		...migrations.flatMap(({ up, down }) => [
			"migrations/" + up,
			"migrations/" + down,
		]),
	],
	[
		...shared,
		"bin/create-zudo-team-posts.js",
		"index.js",
		..."TEMPLATE-LICENSE.txt app.css env.example.in gitignore.in package.json.in pnpm-workspace.yaml tsconfig.json README.md local.mjs bindings.ts cloudflare.config.ts zfb.config.ts pages/account.tsx pages/git.tsx pages/index.tsx protocol.tsx pages/ready.tsx public/favicon.svg public/img/social-card.png"
			.split(" ")
			.map((p) => "template/v1/" + p),
	],
];
export function inspect(path, bytes) {
	const content = bytes.toString();
	if (
		/workspace:|(?:file|link):\.\.?\/|\/home\/runner\/work\/|\/workspace\/|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|npm_[a-zA-Z0-9]{30,}|(?:gh[opsur]|github_pat)_[\w.-]{30,}|_authToken\s*=|BETTER_AUTH_SECRET=[a-zA-Z0-9]{16,}/.test(
			content,
		)
	)
		throw Error("Review sensitive or local content in " + path);
}
export function packPair(out) {
	const stage = mkdtempSync(join(tmpdir(), "pair-"));
	try {
		const pair = [];
		for (const [index, name] of names.entries()) {
			const folder = name.split("/").at(-1);
			const cwd = join(stage, folder);
			const files = inventory[index].sort();
			for (const path of files) {
				const source = join(
					import.meta.dirname,
					"../../packages",
					folder,
					path,
				);
				assert.ok(lstatSync(source).isFile(), path);
				const target = join(cwd, path);
				mkdirSync(dirname(target), { recursive: true });
				inspect(path, readFileSync(source));
				copyFileSync(source, target);
				chmodSync(target, path.startsWith("bin/") ? 0o755 : 0o644);
			}
			const [pack] = JSON.parse(
				execFileSync(
					"npm",
					[
						"pack",
						"--json",
						"--ignore-scripts",
						"--offline",
						"--pack-destination",
						resolve(out),
					],
					{ cwd },
				),
			);
			assert.equal(pack.name, name);
			assert.equal(pack.version, version);
			assert.deepEqual(pack.files.map((f) => f.path).sort(), files);
			const archive = join(out, pack.filename);
			const bytes = readFileSync(archive);
			pack.sha256 = digest(bytes);
			verifyBytes(bytes, pack);
			const extract = (path) =>
				execFileSync("tar", ["-xOf", archive, "package/" + path], {
					maxBuffer: 4000000,
				});
			for (const file of pack.files) {
				const body = extract(file.path);
				assert.ok(body.equals(readFileSync(join(cwd, file.path))), file.path);
				file.sha256 = digest(body);
			}
			pack.manifest = JSON.parse(extract("package.json"));

			assert.deepEqual(pack.manifest.publishConfig, { access: "public" });
			assert.deepEqual(pack.manifest.repository, {
				type: "git",
				url: "git+https://github.com/Takazudo/zudo-team-posts.git",
				directory: "packages/" + folder,
			});
			assert.ok(!pack.manifest.private);
			assert.equal(pack.manifest.license, "MIT");
			const license = extract("LICENSE");
			assert.equal(
				digest(license),
				"eafd48167bb9c706c9206200e08e03d5987e54c59547b6173332dbf686515dea",
				"Expected the reviewed complete MIT notice",
			);
			if (index === 0) {
				assert.deepEqual(
					extract("NOTICE.txt"),
					readFileSync(
						join(import.meta.dirname, "../../scripts/studio/NOTICE.txt"),
					),
				);
				assert.match(
					extract("dist/writerbundle.js").toString(),
					/BSD 3-Clause License/,
				);
			} else {
				assert.ok(
					extract("template/v1/TEMPLATE-LICENSE.txt")
						.toString()
						.endsWith(license.toString()),
				);
			}
			if (index) {
				const template = JSON.parse(extract("template/v1/package.json.in"));
				assert.equal(template.private, true);
				assert.ok(!Object.hasOwn(template, "license"));
				assert.equal(template.dependencies[runtime], pair[0].version);
				assert.match(
					extract(pack.manifest.bin[name]).toString(),
					/^#!\/usr\/bin\/env node\n/,
				);
			} else {
				assert.match(
					extract("dist/inter.js").toString(),
					/SIL Open Font License/,
				);
				assert.match(
					extract("dist/writerbundle.js").toString(),
					/Permission is hereby granted/,
				);
			}
			pair.push(pack);
			console.log(pack.id, pack.size, pack.sha256, pack.integrity);
		}
		return pair;
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}
if (import.meta.main) {
	const out = resolve("dist/candidate");
	mkdirSync(dirname(out), { recursive: true });
	mkdirSync(out);
	const run = (...args) =>
		execFileSync(args[0], args.slice(1), { encoding: "utf8" }).trim();
	const toolchain = {
		node: process.version,
		npm: run("npm", "-v"),
		pnpm: run("pnpm", "-v"),
	};
	assert.deepEqual(toolchain, {
		node: "v26.15.0",
		npm: "11.9.0",
		pnpm: "12.29.0",
	});
	const manifest = {
		repository: "Takazudo/zudo-team-posts",
		sha: run("git", "rev-parse", "HEAD"),
		workflow: process.env.GITHUB_WORKFLOW_REF,
		run: process.env.GITHUB_RUN_ID,
		attempt: process.env.GITHUB_RUN_ATTEMPT,
		foundation: process.env.FOUNDATION_RUN,
		registry: "https://registry.npmjs.org/",
		tag: "latest",
		toolchain,
		packages: packPair(out),
	};
	writeFileSync(
		join(out, "manifest.json"),
		JSON.stringify(manifest, null, 2) + "\n",
	);
}
