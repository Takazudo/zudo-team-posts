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
const example = "Use a new path below the current directory, such as my-team.";
/** Why a destination can't be used, or null. */
function problem(destination, parts) {
	if (destination.startsWith("/") || /^[a-z]:/i.test(destination))
		return "it is an absolute path";
	if (destination.includes("\\")) return "it contains a backslash";
	if (parts.includes("..") || parts.includes("."))
		return 'it contains "." or ".."';
	if (parts.includes("")) return "it has an empty part";
	const name = parts.at(-1);
	if (name.length > 214) return "its last part is longer than 214 characters";
	for (const part of parts) {
		if (reserved.test(part))
			return JSON.stringify(part) + " is a reserved name";
		if (!/^[-a-zA-Z0-9_][a-zA-Z0-9_. -]*$/.test(part) || /[. ]$/.test(part))
			return JSON.stringify(part) + " has characters that are not safe here";
	}
	if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name))
		return "its last part becomes the package name, so it must start with a letter or digit and have only letters, digits, dots, underscores and hyphens";
	return null;
}
const exists = (path) =>
	Error(
		`Refusing existing path: ${path}. Nothing was changed. Choose another directory name.`,
	);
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
	if (!["npm", "pnpm"].includes(manager))
		throw Error(
			`Can’t use ${JSON.stringify(manager)} as the package manager. Choose npm or pnpm.`,
		);
	if (typeof destination !== "string")
		throw Error("Name the project directory. " + example);
	const parts = destination.split("/");
	const name = parts.at(-1).toLowerCase();
	const reason = problem(destination, parts);
	if (reason)
		throw Error(
			`Can’t create the project in ${JSON.stringify(destination)}: ${reason}. ${example}`,
		);
	const files = plan(template, name);
	const target = resolve(destination);
	const existing = new Map();
	let parent = process.cwd();
	let missing = 0;
	for (; missing < parts.length; missing++) {
		const path = join(parent, parts[missing]);
		const info = lstatSync(path, { throwIfNoEntry: false });
		if (!info) break;
		if (path === target || !info.isDirectory()) throw exists(path);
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
		if (lstatSync(first, { throwIfNoEntry: false })) throw exists(first);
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
