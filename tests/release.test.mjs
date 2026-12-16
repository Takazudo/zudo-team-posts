import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { gate, repo, checkManifest } from "../scripts/release/gate.mjs";
import {
	checkSource,
	registryState,
	nextPhase,
} from "../scripts/release/promote.mjs";
import { digest, inspect, names } from "../scripts/release/pack.mjs";

const sha = "a".repeat(40);
const env = {
	EXPECTED_SHA: sha,
	GITHUB_SHA: sha,
	GITHUB_REPOSITORY: repo,
	GITHUB_REF: "refs/heads/main",
	GITHUB_EVENT_NAME: "workflow_dispatch",
	CANDIDATE_RUN: "22",
	CANDIDATE_ATTEMPT: "1",
	ARTIFACT_ID: "33",
	ARCHIVE_SHA256: "b".repeat(64),
	MANIFEST_SHA256: "c".repeat(64),
};
const foundation = {
	head_sha: sha,
	head_branch: "main",
	event: "push",
	status: "completed",
	conclusion: "success",
	id: 11,
	run_attempt: 1,
};
test("exact main and Foundation attempt require protected approvals and docs", () => {
	const main = { commit: { sha }, protected: true };
	const reviewer = {
		type: "required_reviewers",
		reviewers: [{}],
		prevent_self_review: true,
	};
	const job = {
		name: "foundation",
		conclusion: "success",
		steps: [{ name: "Run pnpm verify", conclusion: "success" }],
	};
	const request = (path) =>
		path.startsWith("branches/")
			? main
			: path.startsWith("environments/")
				? {
						protection_rules: [reviewer],
						deployment_branch_policy: { protected_branches: true },
					}
				: path.endsWith("jobs")
					? { jobs: [job] }
					: { workflow_runs: [foundation] };
	assert.equal(gate(env, request), "11.1");
	for (const [object, key, value] of [
		[main, "protected", false],
		[main.commit, "sha", "other"],
		[reviewer, "prevent_self_review", false],
		[job, "steps", []],
		[job, "conclusion", "skipped"],
	]) {
		const initial = object[key];
		object[key] = value;
		assert.throws(() => gate(env, request));
		object[key] = initial;
	}
	assert.throws(() =>
		gate({ ...env, GITHUB_REF: "refs/heads/feature" }, request),
	);
});
test("require the original manual run, attempt, artifact and unexpired digest", () => {
	const run = {
		...foundation,
		id: 22,
		event: "workflow_dispatch",
		path: ".github/workflows/rehearse.yml",
		repository: { full_name: repo },
	};
	const artifact = {
		workflow_run: run,
		name: "pair-22-1",
		digest: "sha256:" + env.ARCHIVE_SHA256,
		expired: false,
		expires_at: new Date(Date.now() + 60000).toISOString(),
	};
	const query = (path) => (path.includes("artifacts") ? artifact : run);
	checkSource(env, query);
	for (const changes of [
		{ expired: true },
		{ expires_at: "2001-01-01" },
		{ digest: "changed" },
		{ name: "pair-22-2" },
	])
		assert.throws(() =>
			checkSource(env, (path) =>
				path.includes("artifacts") ? { ...artifact, ...changes } : run,
			),
		);
	for (const changes of [
		{ event: "pull_request" },
		{ run_attempt: 2 },
		{ head_sha: "moved" },
		{ conclusion: "failure" },
	])
		assert.throws(() =>
			checkSource(env, (path) =>
				path.includes("artifacts") ? artifact : { ...run, ...changes },
			),
		);
});
const bytes = Buffer.from("candidate");
const packages = names.map((name) => ({
	name,
	filename: name.replace("@", "").replace("/", "-") + "-0.1.0.tgz",
	version: "0.1.0",
	size: bytes.length,
	sha256: digest(bytes),
	integrity: "sha512-" + digest(bytes, "sha512", "base64"),
}));
test("a byte change, manifest edit or rerun invalidates both packages", (t) => {
	const dir = mkdtempSync(tmpdir() + "/release-");
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	for (const p of packages) writeFileSync(dir + "/" + p.filename, bytes);
	const data = JSON.stringify({
		packages,
		repository: repo,
		workflow: repo + "/.github/workflows/rehearse.yml@refs/heads/main",
		sha,
		foundation: "11.1",
		run: "22",
		attempt: "1",
		tag: "latest",
		registry: "https://registry.npmjs.org/",
	});
	writeFileSync(dir + "/manifest.json", data);
	const params = { ...env, MANIFEST_SHA256: digest(data) };
	checkManifest(dir, params, "11.1");
	assert.throws(() => checkManifest(dir, params, "11.2"));
	assert.throws(() => checkManifest(dir, env, "11.1"));
	writeFileSync(dir + "/" + packages[0].filename, "Candidate");
	assert.throws(() => checkManifest(dir, params, "11.1"));
});
test("credential and local reference scan", () => {
	for (const text of [
		"workspace:*",
		"file:../app",
		"_authToken=example",
		"-----BEGIN PRIVATE KEY-----",
	])
		assert.throws(() => inspect("entry", Buffer.from(text)));
});
test("interruption permits only the missing phase after exact runtime readback", async () => {
	assert.equal(nextPhase("runtime", "absent", "absent"), 0);
	assert.equal(nextPhase("initializer", "verified", "absent"), 1);
	for (const args of [
		["runtime", "verified", "absent"],
		["initializer", "absent", "absent"],
		["initializer", "verified", "verified"],
		["runtime", "unknown", "absent"],
	])
		assert.throws(() => nextPhase(...args));
	const p = packages[0];
	const dist = {
		tarball:
			"https://registry.npmjs.org/@takazudo/zudo-team-posts/-/zudo-team-posts-0.1.0.tgz",
		integrity: p.integrity,
		attestations: { provenance: {} },
	};
	const request = async (url) =>
		url === dist.tarball
			? new Response(bytes)
			: Response.json({
					name: p.name,
					"dist-tags": { latest: p.version },
					versions: { [p.version]: { ...p, dist } },
				});
	assert.equal(await registryState(p, request), "verified");
	await assert.rejects(
		registryState(p, async () => new Response(null, { status: 503 })),
	);
	dist.integrity = "wrong";
	await assert.rejects(registryState(p, request));
});
