import assert from "node:assert/strict";
import {
	readdirSync,
	readFileSync,
	writeFileSync,
	lstatSync,
	mkdirSync,
} from "node:fs";
import { join, dirname } from "node:path";

export const names = [
	"l-release",
	"l-release-audit",
	"l-release-recover",
	"l-zudo-bump",
	"l-deps-bump",
];
const clients = [".agents", ".claude", ".grok", ".codex"];
const managed = [...names, "l-make-release"];

// Accept a narrow frontmatter subset instead of guessing how a YAML client
// will decode a folded, escaped or aliased name. Other fields can span lines.
function declaredName(file) {
	const error = `Invalid skill name or frontmatter in ${file}`;
	const lines = readFileSync(file, "utf8")
		.replace(/^\uFEFF/, "")
		.split(/\r?\n/);
	assert.equal(lines.shift()?.trimEnd(), "---", error);
	const end = lines.findIndex((line) => line.trimEnd() === "---");
	assert(end >= 0, error);
	let name, field;
	for (const line of lines.slice(0, end)) {
		if (/^\s*(?:#.*)?$/.test(line)) continue;
		if (/^\s/.test(line)) {
			assert(field && field !== "name", error);
			continue;
		}
		const key = /^(["']?)([\w-]+)\1[ \t]*:/.exec(line);
		assert(key, error);
		field = key[2];
		if (field !== "name") continue;
		const scalar = /^[ \t]+(["']?)([\w-]+)\1(?:[ \t]+#.*)?[ \t]*$/.exec(
			line.slice(key[0].length),
		);
		assert(scalar && !name, error);
		name = scalar[2];
	}
	assert(name, error);
	return name;
}

// Discovery uses the declared name, even in a differently named directory.
function registrations(root, client) {
	const tree = join(root, client, "skills");
	if (!lstatSync(tree, { throwIfNoEntry: false })) return;
	assert(lstatSync(tree).isDirectory(), tree);
	for (const path of readdirSync(tree, { recursive: true })) {
		const file = join(tree, path);
		assert(!lstatSync(file).isSymbolicLink(), file);
		if (!/(^|[/\\])SKILL\.md$/i.test(path)) continue;
		const name = declaredName(file);
		if (managed.includes(name))
			assert(
				client !== ".codex" && path === join(name, "SKILL.md"),
				`Unexpected registration of ${name} in ${file}`,
			);
	}
}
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
	for (const client of clients) registrations(root, client);
	for (const name of managed) {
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
		for (const client of clients) {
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
