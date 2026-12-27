import test from "node:test";
import assert from "node:assert/strict";
import {
	mkdtempSync,
	readFileSync,
	writeFileSync,
	rmSync,
	cpSync,
	mkdirSync,
	symlinkSync,
	readdirSync,
	lstatSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { check, names } from "./check.mjs";
import { plan, resolve, audit } from "./resolve-bumps.mjs";
import { required, nextAction } from "./release-plan.mjs";

const read = (file) => readFileSync(file, "utf8");
function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "workflow-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	return root;
}
function snapshot(root) {
	return readdirSync(root, { recursive: true })
		.sort()
		.filter((f) => lstatSync(join(root, f)).isFile())
		.map((f) => [f, read(join(root, f))]);
}
test("clean ordinary files, nested and root imports, aliases and idempotent generation", (t) => {
	check();
	const root = fixture(t);
	for (const path of [
		".agents",
		".claude",
		".grok",
		"AGENTS.md",
		"CLAUDE.md",
		"tests/visual/AGENTS.md",
		"tests/visual/CLAUDE.md",
	])
		cpSync(path, join(root, path), { recursive: true });
	const original = snapshot(root);
	for (let i = 0; i < 2; i++) {
		check(root, true);
		assert.deepEqual(snapshot(root), original);
	}
	for (const name of [...names, "l-make-release"]) {
		for (const client of [".claude", ".grok"]) {
			const path = join(root, client, "skills", name, "SKILL.md");
			const body = read(path);
			assert.equal(
				read(join(dirname(path), body.match(/\]\((.*?)\)/)[1])),
				read(
					join(
						root,
						".agents/skills",
						name === "l-make-release" ? "l-release" : name,
						"SKILL.md",
					),
				),
			);
			assert.match(
				body,
				/Stop if missing.*all arguments unchanged.*\$ARGUMENTS/,
			);
			writeFileSync(path, `${body}stale`);
			assert.throws(() => check(root));
			writeFileSync(path, body);
		}
	}
	for (const path of [
		"CLAUDE.md",
		"tests/visual/CLAUDE.md",
		".agents/skills/l-release/SKILL.md",
	]) {
		const file = join(root, path),
			before = read(file);
		rmSync(file);
		assert.throws(() => check(root));
		writeFileSync(file, "@CLAUDE.md");
		assert.throws(() => check(root));
		writeFileSync(file, read("AGENTS.md"));
		assert.throws(() => check(root));
		writeFileSync(file, before);
	}
	mkdirSync(join(root, ".codex/skills/l-release"), { recursive: true });
	assert.throws(() => check(root));
});
const metadata = {
	"dist-tags": { latest: "1.2.0", next: "2.0.0-next.9" },
	versions: { "1.2.0": {}, "2.0.0-next.9": {}, "2.0.0-next.10": {} },
};
test("stable, stale channel, graduation, downgrade and protected specs", () => {
	for (const p of ["", "^", "~"])
		assert.equal(resolve(`${p}1.0.0`, metadata).next, `${p}1.2.0`);
	assert.deepEqual(resolve("2.0.0-next.9", metadata), {
		next: "2.0.0-next.10",
		notes: ["stale prerelease tag"],
	});
	assert.equal(resolve("1.2.0-next.1", metadata).reason, "confirm graduation");
	assert.equal(resolve("1.5.0", metadata).reason, "refuse downgrade");
	for (const spec of [
		"latest",
		"workspace:*",
		"catalog:",
		"npm:x@1",
		"file:../foo",
		"link:x",
		"git+https://example.test",
		"https://example.test",
		"1.x",
	])
		assert.equal(resolve(spec, metadata).next, undefined);
});
test("nested locks, peer and catalog reports, one composite lookup and no dry-run writes", async (t) => {
	const root = fixture(t);
	const put = (path, text) => {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
	};
	put("pnpm-lock.yaml", "");
	put("pnpm-workspace.yaml", "catalog:\n  foo: 1");
	put("docs/package-lock.json", "{}");
	put("nested/.git", "ref");
	for (const dir of ["nested", "dist", "fixtures", "template", "node_modules"])
		put(`${dir}/package.json`, "invalid");
	symlinkSync("fixtures", join(root, "linked"));
	put("ZUDO_DEPS_PINS.md", "fixed");
	for (const file of ["package.json", "docs/package.json"])
		put(
			file,
			JSON.stringify({
				dependencies: { "@takazudo/a": "^1.0.0", "@takazudo/b": "workspace:*" },
				peerDependencies: { "@takazudo/a": "^1" },
			}),
		);
	const before = snapshot(root),
		calls = [];
	let count = 0;
	const get = () => {
		count++;
		return metadata;
	};
	const run = (manager, args) => {
		calls.push([manager, ...args]);
		return { status: 1, stdout: '{"advisories":{"42":{}}}' };
	};
	const result = await plan(root, {
		get,
		run,
		apply: true,
		dryRun: true,
		composite: true,
	});
	assert.deepEqual(calls, [
		["pnpm", "audit", "--json"],
		["npm", "audit", "--json"],
	]);
	assert.equal(count, 1);
	assert.equal(result.changes.length, 2);
	for (const kind of [
		"non-version",
		"peerDependencies",
		"template",
		"catalog",
		"pins",
	])
		assert(result.manual.some((m) => m.kind === kind));
	assert.equal(result.reports[0].status, "advisories");
	assert.equal(
		audit(result.roots[0], root, () => ({
			status: 0,
			stdout: '{"advisories":{}}',
		})).status,
		"clean",
	);
	assert(
		(
			await plan(root, {
				composite: true,
				run: () => ({ status: 1, stdout: '{"error":"registry"}' }),
			})
		).blocked,
	);
	assert.equal(
		(await plan(root, { filters: ["@takazudo/ab"], get })).changes.length,
		0,
	);
	assert.deepEqual(snapshot(root), before);
	put("docs/package.json", '{"dependencies":{"@takazudo/c":"1.0.0"}}');
	const original = snapshot(root);
	await assert.rejects(
		plan(root, {
			apply: true,
			get: (name) => {
				if (name.endsWith("/c")) throw Error("offline");
				return metadata;
			},
		}),
	);
	assert.deepEqual(snapshot(root), original);
	const intact = read(join(root, "package.json"));
	put("docs/package.json", "{");
	await assert.rejects(plan(root, { apply: true, get }));
	assert.equal(read(join(root, "package.json")), intact);
	put("docs/package.json", "{}");
	const { review } = await plan(root, { get });
	await assert.rejects(
		plan(root, { apply: true, get, reviewed: "old" }),
		/current plan digest/,
	);
	await plan(root, { apply: true, get, reviewed: review });
	assert.match(read(join(root, "package.json")), /\^1\.2\.0/);
});
test("actual workspace policy and retained exceptions", () => {
	const yaml = read("pnpm-workspace.yaml");
	const age = Number(yaml.match(/^minimumReleaseAge: (\d+)$/m)[1]);
	const rules = yaml
		.split("minimumReleaseAgeExclude:\n")[1]
		.split("allowBuilds:")[0]
		.split("\n")
		.filter((s) => s.startsWith("  - "))
		.map((s) => s.slice(4).replaceAll("'", ""));
	assert.equal(age, 1440);
	assert.deepEqual(rules, [
		"@takazudo/*",
		"@isaacs/nonrecursive-glob-match@1.1.13",
		"glob@15.0.15",
		"minimatch@11.0.27",
		"path-scurry@4.1.6",
	]);
	const allowed = (name, hours) =>
		hours * 60 >= age ||
		rules.some(
			(rule) => rule.endsWith("*") && name.startsWith(rule.slice(0, -1)),
		);
	assert(allowed("@takazudo/new", 1));
	assert(!allowed("@other/new", 1));
	assert(!allowed("create-new", 1));
	assert(allowed("normal", 25));
});
test("actual PR gates, dispatch and deploy separation", () => {
	const workflow = (name) => read(`.github/workflows/${name}.yml`);
	for (const [i, file] of ["verify", "initializer", "rehearse"].entries()) {
		const yaml = workflow(file);
		assert.match(
			yaml,
			/^on:\n {2}pull_request:\n {4}branches: \[main, develop\]\n {2}(push|workflow_dispatch):/m,
		);
		assert(yaml.includes(`\n  ${required[i]}:\n`));
		assert.doesNotMatch(yaml, /labels|skip ci|id-token: write/);
	}
	assert.match(
		workflow("rehearse"),
		/always\(\).*github.event_name == 'pull_request'/,
	);
	assert.match(
		workflow("deploy-sites"),
		/on:\n {2}push:\n {4}branches: \[main\]\npermissions:/,
	);
	const publish = workflow("publish-team-posts");
	assert.match(publish, /on:\n {2}workflow_dispatch:/);
	assert.doesNotMatch(publish, /pull_request:|push:/);
	assert.equal(
		publish.match(/github.ref == 'refs\/heads\/main' && github.ref_protected/g)
			.length,
		6,
	);
});
test("frozen candidate, fresh evidence and single writer across recovery", () => {
	const claims = new Map(),
		writes = [];
	function claim(develop) {
		if (!claims.has("pair"))
			claims.set("pair", {
				frozen: develop,
				target: "main",
				base: "m",
				head: "h",
				ship: true,
				authorized: true,
				evidence: {
					base: "m",
					head: "h",
					checks: {
						foundation: "success",
						initializer: "success",
						pair: "success",
					},
				},
			});
		return claims.get("pair");
	}
	const round = claim("d");
	assert.equal(claim("later").frozen, "d");
	const step = (r) => {
		const action = nextAction(r);
		if (action === "dispatch pair") {
			writes.push("pair");
			r.run = "active";
		}
		return action;
	};
	for (const head of ["feature", "sync"])
		assert.equal(step({ ...round, head, target: "develop" }), "skip");
	assert.equal(step(round), "merge");
	for (const patch of [
		{ head: "bot" },
		{ base: "new" },
		{
			evidence: {
				...round.evidence,
				checks: { ...round.evidence.checks, pair: "skipped" },
			},
		},
	])
		assert.equal(step({ ...round, ...patch }), "review");
	round.head = round.evidence.head = "bot";
	assert.equal(step(round), "merge");
	Object.assign(round, {
		merged: true,
		main: "sha",
		accepted: "sha",
		pushPassed: true,
		packages: ["absent", "absent"],
		confirmed: true,
	});
	assert.equal(step(round), "rehearse");
	round.rehearsed = "sha";
	assert.equal(step({ ...round, packages: ["unknown", "absent"] }), "hold");
	assert.equal(step(round), "dispatch pair");
	assert.equal(step(claim("later")), "observe runtime");
	round.packages[0] = "verified";
	assert.equal(step(round), "observe initializer");
	round.run = "failed";
	assert.equal(step(round), "hold");
	round.packages[1] = "verified";
	assert.equal(step(round), "sync");
	assert.deepEqual(writes, ["pair"]);
});
test("public docs and package allowlists exclude operator files", () => {
	assert.match(read("scripts/docs.mjs"), /readFileSync\("docs\/" \+ item.slug/);
	for (const name of ["zudo-team-posts", "create-zudo-team-posts"]) {
		const { files } = JSON.parse(read(`packages/${name}/package.json`));
		assert(files.length);
		assert(
			!files.some((f) =>
				/AGENTS|CLAUDE|skills|agent-workflows|\.\.|\*/.test(f),
			),
		);
	}
});
