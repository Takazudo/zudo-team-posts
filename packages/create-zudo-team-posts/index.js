import { execFileSync } from "node:child_process";
import {
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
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
				readFileSync(source, "utf8").replaceAll("__team_name__", name),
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
	const dirs = new Map();
	function check() {
		signal?.throwIfAborted();
		for (const [path, ino] of dirs) {
			const info = lstatSync(path);
			if (!info.isDirectory() || info.ino !== ino)
				throw Error("Directory changed: " + path);
		}
	}
	function directory(path, exclusive) {
		check();
		const old = lstatSync(path, { throwIfNoEntry: false });
		if (old && (exclusive || !old.isDirectory()))
			throw Error("Refusing existing path: " + path);
		if (!old) mkdirSync(path, { mode: 0o700 });
		const info = lstatSync(path);
		if (!info.isDirectory()) throw Error("Invalid directory");
		dirs.set(path, info.ino);
	}
	let parent = process.cwd();
	for (const part of parts) {
		parent = join(parent, part);
		directory(parent, parent === target);
	}
	for (const [path, text] of files) {
		const file = join(target, path);
		const folder = file.slice(0, file.lastIndexOf("/"));
		if (!dirs.has(folder)) directory(folder, true);
		check();
		writeFileSync(file, text, { flag: "wx" });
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
