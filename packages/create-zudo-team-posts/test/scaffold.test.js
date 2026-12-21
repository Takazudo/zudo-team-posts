import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { scaffold } from "../index.js";
const cli = fileURLToPath(
	new URL("../bin/create-zudo-team-posts.js", import.meta.url),
);
function sandbox(t) {
	const cwd = mkdtempSync(join(tmpdir(), "team posts "));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	return cwd;
}
function run(cwd, ...args) {
	return spawnSync(process.execPath, [cli, ...args], {
		cwd,
		encoding: "utf8",
		env: { PATH: cwd },
		timeout: 5000,
	});
}
test("no writes on help, version or invalid input", (t) => {
	const dir = sandbox(t);
	for (const option of ["--help", "--version"])
		assert.equal(run(dir, option).status, 0);
	for (const args of [
		[],
		["a", "b"],
		["--bad"],
		["app", "--package-manager", "yarn"],
		["app", "--package-manager"],
		...[
			"/tmp/app",
			"../app",
			"nested/../app",
			"./app",
			"a//b",
			"a/",
			"a\\b",
			"CON.txt",
			"node_modules",
			"bad name",
			"x;echo",
			"a".repeat(215),
		].map((x) => [x]),
	]) {
		assert.equal(run(dir, ...args).status, 1);
		assert.deepEqual(readdirSync(dir), []);
	}
});
test("offline creation, safe repeat and symlink ancestry", (t) => {
	const dir = sandbox(t);
	const flags = ["--yes", "--no-install", "--no-git"];
	const dest = "space here/My-Team";
	const result = run(dir, dest, ...flags);
	assert.equal(result.status, 0, result.stderr);
	const app = join(dir, dest);
	const manifest = JSON.parse(readFileSync(join(app, "package.json")));
	assert.equal(manifest.name, "my-team");
	assert.equal(manifest.private, true);
	assert.ok(!Object.hasOwn(manifest, "license"));
	assert.ok(!existsSync(join(app, "LICENSE")));
	assert.ok(
		readFileSync(join(app, "TEMPLATE-LICENSE.txt"), "utf8").endsWith(
			readFileSync(new URL("../LICENSE", import.meta.url), "utf8"),
		),
	);
	assert.ok(existsSync(join(app, ".gitignore")));
	assert.deepEqual(
		readFileSync(join(app, "public/img/social-card.png")),
		readFileSync(new URL("../template/v1/public/img/social-card.png", import.meta.url)),
	);
	assert.equal(
		readFileSync(join(app, "public/favicon.svg"), "utf8"),
		readFileSync(new URL("../template/v1/public/favicon.svg", import.meta.url), "utf8"),
	);
	assert.ok(!existsSync(join(app, ".git")));
	assert.ok(!existsSync(join(app, "node_modules")));
	writeFileSync(join(app, "mine"), "unchanged");
	symlinkSync(app, join(dir, "alias"));
	for (const path of [
		dest,
		"alias",
		"alias/app",
		"space here/My-Team/mine/app",
	])
		assert.equal(run(dir, path, ...flags).status, 1);
	assert.ok(!existsSync(join(app, "app")));
	assert.equal(readFileSync(join(app, "mine"), "utf8"), "unchanged");
});
test("abort before committing and failed install recovery", (t) => {
	const dir = sandbox(t);
	const original = process.cwd();
	try {
		process.chdir(dir);
		assert.throws(
			() => scaffold("cancel", { signal: AbortSignal.abort() }),
			/abort/i,
		);
		assert.deepEqual(readdirSync(dir), []);
	} finally {
		process.chdir(original);
	}
	const result = run(dir, "retry", "--no-git", "--package-manager", "pnpm");
	assert.equal(result.status, 1);
	assert.match(result.stderr, /pnpm install/);
	assert.ok(existsSync(join(dir, "retry", "package.json")));
});

test("a late path failure leaves no new parent or staging residue", (t) => {
	const dir = sandbox(t);
	writeFileSync(join(dir, "mine"), "keep");
	const result = run(
		dir,
		"new/inner/" + "x".repeat(256) + "/app",
		"--no-install",
		"--no-git",
	);
	assert.equal(result.status, 1);
	assert.deepEqual(readdirSync(dir), ["mine"]);
	assert.equal(readFileSync(join(dir, "mine"), "utf8"), "keep");
});

test("SIGINT during installation gives a retry command and retains a complete host", (t) => {
	const dir = sandbox(t);
	writeFileSync(
		join(dir, "pnpm"),
		`#!${process.execPath}
process.on('SIGINT',()=>process.exit(130));
process.kill(process.ppid,'SIGINT');
setTimeout(()=>process.exit(0),1500);
`,
		{ mode: 0o755 },
	);
	const result = run(
		dir,
		"nested/app",
		"--no-git",
		"--package-manager",
		"pnpm",
	);
	assert.match(result.stderr, /nested\/app.*pnpm install/);
	assert.equal(result.status, 130);
	assert.ok(existsSync(join(dir, "nested/app/package.json")));
	assert.ok(existsSync(join(dir, "nested/app/pages/ready.tsx")));
	assert.equal(run(dir, "nested/app", "--no-git", "--no-install").status, 1);
});

test("a concurrent destination wins while a partial scaffold stays private", (t) => {
	const dir = sandbox(t);
	const original = process.cwd();
	const signal = {
		throwIfAborted() {
			const stage = readdirSync(dir).find((name) =>
				name.startsWith(".team-posts-"),
			);
			if (stage && readdirSync(join(dir, stage)).length && !existsSync("app")) {
				writeFileSync("app", "concurrent data", { flag: "wx" });
			}
		},
	};
	try {
		process.chdir(dir);
		assert.throws(
			() => scaffold("app", { install: false, git: false, signal }),
			/Refusing existing path/,
		);
		assert.deepEqual(readdirSync(dir), ["app"]);
		assert.equal(readFileSync("app", "utf8"), "concurrent data");
	} finally {
		process.chdir(original);
	}
});
