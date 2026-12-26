#!/usr/bin/env node
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { once } from "node:events";
import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";
import { scaffold } from "../index.js";
import pkg from "../package.json" with { type: "json" };

const help = `Creates a private zudo-team-posts project in a new directory.

Usage: create-zudo-team-posts <directory> [options]

<directory> is a new path below the current directory. Its last part becomes
the package name. Without it, you are asked.

Options:
  -y, --yes                   Create without asking. Needs <directory>.
      --package-manager NAME  Use npm or pnpm. Without it, the one that runs this.
      --no-install            Don't install the dependencies.
      --no-git                Don't run "git init".
  -h, --help                  Show this help.
  -v, --version               Show the version.

Example:
  npm create zudo-team-posts@latest my-team
  npm create zudo-team-posts@latest my-team -- --yes --package-manager pnpm

The project needs Node ${pkg.engines.node.replace(">=", "")} or later, and pnpm for its build. On Windows, use WSL.`;
/** Fails where the generated project can't run: on Windows, and with an older Node. */
function checkSystem() {
	if (process.platform === "win32")
		throw Error(
			"The project doesn't run directly on Windows. Nothing was created. Set up WSL with a Node of its own, see https://learn.microsoft.com/windows/dev-environment/javascript/nodejs-on-wsl, then run this again in its terminal.",
		);
	const needed = pkg.engines.node.replace(">=", "");
	const [have, want] = [process.versions.node, needed].map((version) =>
		version.split(".").map(Number),
	);
	const at = want.findIndex((part, i) => part !== have[i]);
	if (at >= 0 && have[at] < want[at])
		throw Error(
			`Node ${process.versions.node} is too old: the project needs ${needed} or later. Nothing was created. Install it from https://nodejs.org, then run this again.`,
		);
}
function onPath(command) {
	return (process.env.PATH ?? "").split(delimiter).some((dir) =>
		["", ".cmd", ".exe"].some((end) => {
			try {
				accessSync(join(dir, command + end), constants.X_OK);
				return true;
			} catch {
				return false;
			}
		}),
	);
}
// Keep the CLI event loop responsive while the package manager owns the terminal.
async function install(target, dest, manager) {
	const child = spawn(manager, ["install"], { cwd: target, stdio: "inherit" });
	let interrupted = false;
	let timer;
	function interrupt() {
		if (interrupted) return;
		interrupted = true;
		child.kill("SIGINT");
		timer = setTimeout(() => child.kill("SIGKILL"), 3000);
	}
	process.on("SIGINT", interrupt);
	try {
		const [status, signal] = await once(child, "close");
		if (signal === "SIGINT") interrupted = true;
		if (status !== 0 || interrupted) throw Error("Install failed");
	} catch (cause) {
		if (interrupted) process.exitCode = 130;
		throw Error(
			"Project retained. Retry inside " +
				dest +
				" with " +
				manager +
				" install",
			{ cause },
		);
	} finally {
		clearTimeout(timer);
		process.off("SIGINT", interrupt);
	}
}

function readArguments(config) {
	try {
		return parseArgs(config);
	} catch (cause) {
		throw Error(
			`${cause.message.split(". ")[0].replace(/\.$/, "")}. Run with --help to see the options.`,
			{ cause },
		);
	}
}

async function main() {
	const { values, positionals } = readArguments({
		allowPositionals: true,
		options: {
			help: { type: "boolean", short: "h" },
			version: { type: "boolean", short: "v" },
			yes: { type: "boolean", short: "y" },
			"no-git": { type: "boolean" },
			"no-install": { type: "boolean" },
			"package-manager": { type: "string" },
		},
	});
	if (values.help) return console.log(help);
	if (values.version) return console.log(pkg.version);
	checkSystem();
	if (positionals.length > 1)
		throw Error(
			`Expected one directory but got ${positionals.length}: ${positionals.map((name) => JSON.stringify(name)).join(", ")}. If the name has spaces, use hyphens instead.`,
		);
	let [dest] = positionals;
	const manager =
		values["package-manager"] ??
		(process.env.npm_config_user_agent?.startsWith("pnpm/") ? "pnpm" : "npm");
	if (!values.yes && process.stdin.isTTY) {
		const rl = createInterface({
			input: process.stdin,
			output: process.stdout,
		});
		const cancel = new AbortController();
		rl.on("SIGINT", () => cancel.abort());
		rl.on("close", () => cancel.abort());
		const ask = (q) => rl.question(q, { signal: cancel.signal });
		try {
			dest ||= await ask("Project directory? ");
			const answer = await ask(
				"Create " +
					JSON.stringify(dest) +
					(values["no-install"] ? "" : " and install with " + manager) +
					(values["no-git"] ? "" : " and initialize Git") +
					"? [y/N] ",
			);
			if (!/^y(es)?$/i.test(answer))
				throw Error("Cancelled. Nothing was created.");
		} finally {
			rl.close();
		}
	}
	if (!dest)
		throw Error(
			"Name the project directory, for example: npm create zudo-team-posts@latest my-team",
		);
	const git = !values["no-git"];
	const found = onPath("git");
	const { target, runtime } = scaffold(dest, {
		manager,
		git: git && found,
		install: false,
	});
	if (git && !found)
		console.error(
			"Git is not installed. The project needs Git 2.32 or newer, which keeps the versions of your posts. Install it, then run git init in the new directory.",
		);
	if (!onPath("pnpm"))
		console.error(
			"pnpm is not installed. The project needs it for its build, also with npm. Install it with: npm install -g pnpm",
		);
	if (!values["no-install"]) await install(target, dest, manager);
	console.log(
		"Initializer",
		pkg.version,
		"· Runtime",
		runtime,
		"\ncd './" +
			dest +
			"'\n" +
			(values["no-install"] ? manager + " install\n" : "") +
			["setup:local", "db:migrate:local", "dev"]
				.map((x) => manager + " run " + x)
				.join("\n"),
	);
}
main().catch((e) => {
	console.error(e.message);
	process.exitCode ??= 1;
});
