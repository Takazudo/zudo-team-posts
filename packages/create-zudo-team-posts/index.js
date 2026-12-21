import { execFileSync } from "node:child_process";
import {
	lstatSync,
	mkdirSync,
	mkdtempSync,
	renameSync,
	rmSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const template = fileURLToPath(new URL("./template/v1/", import.meta.url));
const reserved =
	/^(con|prn|aux|nul|com[0-9]|lpt[0-9]|node_modules|favicon\.ico)(\.|$)/i;
function plan(dir, name, files = new Map()) {
	for (const item of readdirSync(dir, { withFileTypes: true })) {
		const source = join(dir, item.name);
		if (item.isDirectory()) plan(source, name, files);
		else {
			const path = source
				.slice(template.length)
				.replace(/\.in$/, "")
				.replace(/^gitignore$/, ".gitignore");
			if (
				!item.isFile() ||
				files.has(path) ||
				path
					.split("/")
					.some((x) => !/^\.?[a-zA-Z0-9_-][\w.-]*$/.test(x) || x === ".git")
			)
				throw Error("Invalid template: " + path);
			files.set(
				path,
				/\.(png|ico)$/i.test(path)
					? readFileSync(source)
					: readFileSync(source, "utf8").replaceAll("__team_name__", name),
			);
		}
	}
	const manifest = files.get("package.json");
	if (dir === template && (!manifest || JSON.parse(manifest).private !== true))
		throw Error("Invalid project manifest");
	return files;
}

export function scaffold(
	destination,
	{ manager = "npm", install = true, git = true, signal } = {},
) {
	if (!["npm", "pnpm"].includes(manager)) throw Error("Choose npm or pnpm");
	if (typeof destination !== "string")
		throw Error("Expected a relative destination");
	const parts = destination.split("/");
	const name = parts.at(-1).toLowerCase();
	if (
		!/^[a-z0-9][a-z0-9._-]{0,213}$/.test(name) ||
		parts.some(
			(part) =>
				!/^[-a-zA-Z0-9_][a-zA-Z0-9_. -]*$/.test(part) ||
				/[. ]$/.test(part) ||
				reserved.test(part),
		)
	)
		throw Error("Unsafe destination");
	const files = plan(template, name);
	const target = resolve(destination);
	const existing = new Map();
	let parent = process.cwd();
	let missing = 0;
	for (; missing < parts.length; missing++) {
		const path = join(parent, parts[missing]);
		const info = lstatSync(path, { throwIfNoEntry: false });
		if (!info) break;
		if (path === target || !info.isDirectory())
			throw Error("Refusing existing path: " + path);
		existing.set(path, info);
		parent = path;
	}
	const first = join(parent, parts[missing]);
	function check() {
		signal?.throwIfAborted();
		for (const [path, expected] of existing) {
			const info = lstatSync(path);
			if (
				!info.isDirectory() ||
				info.ino !== expected.ino ||
				info.dev !== expected.dev
			)
				throw Error("Directory changed: " + path);
		}
	}
	function vacant() {
		check();
		if (lstatSync(first, { throwIfNoEntry: false }))
			throw Error("Refusing existing path: " + first);
	}
	// Stage the entire missing suffix on the destination filesystem. No new
	// ancestor becomes visible under its requested name until the final rename.
	vacant();
	const stage = mkdtempSync(join(parent, ".team-posts-"));
	const owned = lstatSync(stage);
	function sameStage() {
		const info = lstatSync(stage, { throwIfNoEntry: false });
		return (
			info?.isDirectory() && info.ino === owned.ino && info.dev === owned.dev
		);
	}
	let committed = false;
	try {
		const root = join(stage, ...parts.slice(missing + 1));
		for (const [path, text] of files) {
			signal?.throwIfAborted();
			const file = join(root, path);
			mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
			writeFileSync(file, text, { flag: "wx" });
		}
		const project = lstatSync(root);
		vacant();
		if (!sameStage()) throw Error("Staging directory changed");
		renameSync(stage, first);
		committed = true;
		existing.set(first, owned);
		existing.set(target, project);
	} finally {
		if (!committed && sameStage()) rmSync(stage, { recursive: true });
	}
	check();
	function run(command, args) {
		check();
		try {
			execFileSync(command, args, { cwd: target, stdio: "inherit", signal });
		} catch (cause) {
			throw Error(
				"Project retained. Retry inside " +
					destination +
					" with " +
					command +
					" " +
					args.join(" "),
				{ cause },
			);
		}
	}
	if (git) run("git", ["init", "--quiet"]);
	if (install) run(manager, ["install"]);
	return {
		target,
		manager,
		runtime: JSON.parse(files.get("package.json")).dependencies[
			"@takazudo/zudo-team-posts"
		],
	};
}
