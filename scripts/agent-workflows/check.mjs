import assert from "node:assert/strict";
import { readFileSync, writeFileSync, lstatSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";

export const names = [
	"l-release",
	"l-release-audit",
	"l-release-recover",
	"l-zudo-bump",
	"l-deps-bump",
];
export function check(root = ".", write = false) {
	function regular(file) {
		assert(lstatSync(file).isFile(), file);
		return readFileSync(file, "utf8");
	}
	for (const scope of ["", "tests/visual"]) {
		const common = regular(join(root, scope, "AGENTS.md"));
		assert(common.startsWith("# ") && !/CLAUDE\.md|^@/m.test(common));
		assert.equal(regular(join(root, scope, "CLAUDE.md")), "@AGENTS.md\n");
	}
	for (const name of [...names, "l-make-release"]) {
		const source = name === "l-make-release" ? "l-release" : name;
		const path = `.agents/skills/${source}/SKILL.md`;
		const body = regular(join(root, path));
		assert(
			body.startsWith(`---\nname: ${source}\ndescription: `) &&
				body.includes("\n---\n\n") &&
				!body.includes("../../../.agents/skills/") &&
				body.split("\n---\n\n")[1].length > 100 &&
				!/^@/m.test(body),
		);
		const description = body.split("\n")[2];
		for (const client of [".agents", ".claude", ".grok", ".codex"]) {
			const dir = join(root, client, "skills", name);
			for (const parent of [join(root, client), dirname(dir), dir]) {
				const stat = lstatSync(parent, { throwIfNoEntry: false });
				if (stat) assert(stat.isDirectory(), parent);
			}
			if (client === ".codex") {
				assert(!lstatSync(dir, { throwIfNoEntry: false }), dir);
				continue;
			}
			if (client === ".agents" && name === source) continue;
			const wrapper = `---\nname: ${name}\n${description}\ndisable-model-invocation: true\n---\n\nRead [the canonical skill](../../../${path}) (repository root: ${path}). Stop if missing. Forward all arguments unchanged, including $ARGUMENTS. Follow that file once.\n`;
			const file = join(dir, "SKILL.md");
			if (write) {
				mkdirSync(dir, { recursive: true });
				if (lstatSync(file, { throwIfNoEntry: false })) regular(file);
				writeFileSync(file, wrapper);
			}
			assert.equal(regular(file), wrapper, file);
		}
	}
}
if (import.meta.main) check(".", process.argv.includes("--write"));
