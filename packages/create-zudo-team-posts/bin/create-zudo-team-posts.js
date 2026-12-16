#!/usr/bin/env node
import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";
import { scaffold } from "../index.js";
import pkg from "../package.json" with { type: "json" };

async function main() {
	const { values, positionals } = parseArgs({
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
	if (values.help)
		return console.log(
			"create-zudo-team-posts <directory> [--yes] [--no-install] [--no-git] [--package-manager npm|pnpm] [--version]",
		);
	if (values.version) return console.log(pkg.version);
	if (positionals.length > 1) throw Error("Expected one destination");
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
			if (!/^y(es)?$/i.test(answer)) throw Error("Cancelled");
		} finally {
			rl.close();
		}
	}
	if (!dest) throw Error("Expected a project directory");
	const { runtime } = scaffold(dest, {
		manager,
		git: !values["no-git"],
		install: !values["no-install"],
	});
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
	process.exitCode = 1;
});
