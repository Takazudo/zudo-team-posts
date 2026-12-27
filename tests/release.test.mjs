import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import test from "node:test";
import { evidence, gate, repo, source } from "../scripts/release/gate.mjs";
import {
	bumpText,
	changelogs,
	changelogText,
	nextVersion,
	versioned,
} from "../scripts/release/bump.mjs";
import {
	digest,
	inspect,
	inventory,
	names,
	version,
} from "../scripts/release/pack.mjs";

const sha = "a".repeat(40);
const path = ".github/workflows/rehearse.yml";
const workflow = `${repo}/${path}@refs/heads/main`;
const env = {
	EXPECTED_SHA: sha,
	GITHUB_SHA: sha,
	GITHUB_REPOSITORY: repo,
	GITHUB_REPOSITORY_ID: "1498986557",
	GITHUB_REF: "refs/heads/main",
	GITHUB_REF_PROTECTED: "true",
	GITHUB_EVENT_NAME: "workflow_dispatch",
	GITHUB_WORKFLOW_REF: workflow,
	GITHUB_WORKFLOW_SHA: sha,
	GITHUB_RUN_ID: "22",
	GITHUB_RUN_ATTEMPT: "1",
	GITHUB_ACTOR: "Takazudo",
	GITHUB_ACTOR_ID: "128233",
	GITHUB_TRIGGERING_ACTOR: "Takazudo",
};
const actor = { type: "User", login: "Takazudo", id: 128233 };
const repository = { id: 1498986557, full_name: repo };
const run = {
	id: 22,
	repository,
	head_repository: repository,
	path,
	workflow_id: 88,
	event: "workflow_dispatch",
	head_branch: "main",
	head_sha: sha,
	run_attempt: 1,
	status: "in_progress",
	conclusion: null,
	actor,
	triggering_actor: actor,
};
const foundation = {
	...run,
	id: 11,
	path: ".github/workflows/verify.yml",
	event: "push",
	status: "completed",
	conclusion: "success",
};
const archiveHash = "b".repeat(64);
const artifact = {
	id: 33,
	workflow_run: { head_sha: sha, id: 22, repository_id: repository.id },
	name: "pair-22-1",
	expired: false,
	expires_at: new Date(Date.now() + 3600000).toISOString(),
	digest: `sha256:${archiveHash}`,
};
function query(overrides = {}) {
	const routes = {
		"branches/main": { commit: { sha }, protected: true },
		"actions/runs/22": run,
		"actions/workflows/rehearse.yml": { path, id: 88, state: "active" },
		["actions/workflows/verify.yml/runs?branch=main&event=push&head_sha=" +
			sha +
			"&per_page=1"]: { workflow_runs: [foundation] },
		"actions/runs/11/attempts/1/jobs": {
			jobs: [
				{
					name: "foundation",
					conclusion: "success",
					steps: [{ name: "Require every job", conclusion: "success" }],
				},
			],
		},
		"actions/artifacts/33": artifact,
		...overrides,
	};
	return (name) => {
		assert.ok(Object.hasOwn(routes, name), name);
		return routes[name];
	};
}
test("manual rehearsal requires exact workflow, owner, attempt and protected main", () => {
	assert.equal(gate(env, query()).foundation, "11.1");
	const verifyJobs = (...extra) => ({
		"actions/runs/11/attempts/1/jobs": {
			jobs: [
				{
					name: "foundation",
					conclusion: "success",
					steps: [{ name: "Require every job", conclusion: "success" }],
				},
				...extra,
			],
		},
	});
	assert.equal(
		gate(env, query(verifyJobs({ name: "visual (1)", conclusion: "success" })))
			.foundation,
		"11.1",
	);
	for (const extra of [
		{ name: "visual (1)", conclusion: "failure" },
		{ name: "visual (1)", conclusion: "skipped" },
		{
			name: "foundation",
			conclusion: "success",
			steps: [{ name: "Require every job", conclusion: "success" }],
		},
	])
		assert.throws(() => gate(env, query(verifyJobs(extra))));
	for (const field of Object.keys(env))
		assert.throws(() => gate({ ...env, [field]: undefined }, query()), field);
	for (const changes of [
		{ GITHUB_REF: "refs/heads/dev" },
		{ GITHUB_REF_PROTECTED: "false" },
		{ GITHUB_EVENT_NAME: "push" },
		{ GITHUB_WORKFLOW_SHA: "moved" },
		{ GITHUB_WORKFLOW_REF: "other" },
		{ GITHUB_TRIGGERING_ACTOR: "admin" },
		{ GITHUB_RUN_ATTEMPT: "2" },
	])
		assert.throws(() => gate({ ...env, ...changes }, query()));
	for (const changes of [
		{ event: "pull_request" },
		{ status: "completed" },
		{ run_attempt: 2 },
		{ head_sha: "moved" },
		{ head_branch: "dev" },
		{ id: 0 },
		{ workflow_id: 12 },
		{ path: "other" },
		{ actor: { ...actor, id: 45 } },
		{ triggering_actor: { ...actor, type: "Bot" } },
		{ triggering_actor: undefined },
		{ head_repository: { id: 55 } },
	])
		assert.throws(() =>
			gate(env, query({ "actions/runs/22": { ...run, ...changes } })),
		);
	for (const invalid of [
		{ "branches/main": { protected: false, commit: { sha } } },
		{ "branches/main": { protected: true, commit: { sha: "moved" } } },
		{ "actions/runs/11/attempts/1/jobs": { jobs: [] } },
		{
			"actions/runs/11/attempts/1/jobs": {
				jobs: [{ name: "foundation", conclusion: "success", steps: [] }],
			},
		},
	])
		assert.throws(() => gate(env, query(invalid)));
	assert.throws(() => source(sha, 22, query(), true));
	assert.throws(() =>
		gate(env, () => {
			throw Error("403");
		}),
	);
});
const bytes = Buffer.from("candidate");
const packages = names.map((name) => ({
	name,
	filename: `${name.replace("@", "").replace("/", "-")}-${version}.tgz`,
	version,
	size: bytes.length,
	sha256: digest(bytes),
	integrity: `sha512-${digest(bytes, "sha512", "base64")}`,
}));
test("reject missing, stale or edited candidate evidence", (t) => {
	const dir = mkdtempSync(`${tmpdir()}/release-`);
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	for (const p of packages) writeFileSync(`${dir}/${p.filename}`, bytes);
	const data = JSON.stringify({
		packages,
		repository: repo,
		workflow,
		sha,
		foundation: "11.1",
		run: "22",
		attempt: "1",
		tag: "latest",
		registry: "https://registry.npmjs.org/",
	});
	writeFileSync(`${dir}/manifest.json`, data);
	const context = gate(env, query());
	const check = (item, ctx = context, hash = digest(data)) =>
		evidence(
			ctx,
			33,
			archiveHash,
			hash,
			dir,
			query({ "actions/artifacts/33": item }),
		);
	assert.equal(check(artifact).artifactId, 33);
	for (const changes of [
		{ expired: true },
		{ expired: undefined },
		{ expires_at: "2001-01-01" },
		{ digest: "changed" },
		{ name: "pair-22-2" },
		{ id: 44 },
		{ workflow_run: { ...artifact.workflow_run, id: 23 } },
	])
		assert.throws(() => check({ ...artifact, ...changes }));
	assert.throws(() => check(artifact, { ...context, foundation: "11.2" }));
	assert.throws(() => check(artifact, context, archiveHash));
	writeFileSync(`${dir}/${packages[0].filename}`, "Candidate");
	assert.throws(() => check(artifact));
});
test("initializer runs on every PR to main under the stable check name", () => {
	const yaml = readFileSync(".github/workflows/initializer.yml", "utf8");
	assert.match(yaml, /pull_request:\s+branches: \[main, develop\]\s+push:/);
	assert.match(yaml, /jobs:\s+initializer:\s+runs-on:/);
});
test("foundation needs every other job of its workflow and runs after a failure", () => {
	const yaml = readFileSync(".github/workflows/verify.yml", "utf8");
	const jobs = [...yaml.split("\njobs:\n")[1].matchAll(/^ {2}([\w-]+):$/gm)].map(
		([, name]) => name,
	);
	const foundation = yaml.slice(yaml.indexOf("\n  foundation:\n"));
	assert.deepEqual(
		foundation.match(/needs: \[([^\]]+)\]/)[1].split(", "),
		jobs.filter((name) => name !== "foundation"),
	);
	assert.match(foundation, /\n {4}if: always\(\)\n/);
	assert.match(foundation, /name: Require every job\n/);
});
test("rehearsal remains the only unprivileged manual workflow", () => {
	const manual = readdirSync(".github/workflows").filter((f) =>
		/workflow_dispatch/.test(readFileSync(`.github/workflows/${f}`, "utf8")),
	);
	assert.deepEqual(manual.sort(), ["publish-team-posts.yml", "rehearse.yml"]);
	const yaml = readFileSync(path, "utf8");
	assert.doesNotMatch(
		yaml,
		/id-token|:\s*write\b|secrets\.|\benvironment:|\bpublish\b|promote/,
	);
	assert.match(yaml, /permissions:\n {2}contents: read\n {2}actions: read/);
});
test("a bump moves every reviewed version forward and never back", () => {
	assert.equal(nextVersion("0.4.1"), "0.4.2");
	assert.equal(nextVersion("0.4.1", "minor"), "0.5.0");
	assert.equal(nextVersion("0.4.1", "major"), "1.0.0");
	assert.equal(nextVersion("0.4.9", "0.4.10"), "0.4.10");
	for (const bad of ["0.4.1", "0.4.0", "0.3.9", "0.5.0-rc.1", "next", "v0.5.0"])
		assert.throws(() => nextVersion("0.4.1", bad), undefined, bad);
	const next = nextVersion(version);
	for (const file of versioned) {
		const text = bumpText(readFileSync(file, "utf8"), version, next);
		assert.ok(text.includes(next) && !text.includes(version), file);
	}
	assert.throws(() => bumpText("no version", version, next));
	assert.equal(
		changelogText("# Unreleased\n\nA fix.\n", next),
		"# " + next + "\n\nA fix.\n",
	);
	assert.match(changelogText("# 0.4.1\n", next), /TODO: release notes/);
});
test("the reviewed changelogs have notes for this version", () => {
	for (const file of changelogs) {
		const text = readFileSync(file, "utf8");
		assert.ok(text.startsWith("# " + version + "\n") || text.startsWith("# Unreleased\n"), file);
		assert.doesNotMatch(text, /TODO: release notes/, file);
	}
});
test("credential and local reference scan", () => {
	for (const text of [
		"workspace:*",
		"file:../app",
		"_authToken=example",
		"-----BEGIN PRIVATE KEY-----",
		"-----BEGIN ENCRYPTED PRIVATE KEY-----",
		"npm_" + "a1".repeat(18),
		"ghp_" + "a1".repeat(18),
		"ghs_123456_eyJ." + "a1".repeat(20) + "." + "a1".repeat(20),
		"github_pat_" + "a1".repeat(11) + "_" + "a1".repeat(29),
	])
		assert.throws(() => inspect("entry", Buffer.from(text)));
});

test("the package packs every module", () => {
	assert.deepEqual(
		inventory[0].filter((path) => /^dist\/.*\.js$/.test(path)).sort(),
		readdirSync("packages/zudo-team-posts/src")
			.map((name) => "dist/" + name.replace(/\.tsx?$/, ".js"))
			.sort(),
	);
});
test("the initializer packs every tracked template file", () => {
	const dir = "packages/create-zudo-team-posts/";
	const tracked = execFileSync("git", ["ls-files", dir + "template"], {
		encoding: "utf8",
	})
		.trim()
		.split("\n")
		.map((path) => path.slice(dir.length));
	assert.deepEqual(
		inventory[1].filter((path) => path.startsWith("template/")).sort(),
		tracked.sort(),
	);
});
