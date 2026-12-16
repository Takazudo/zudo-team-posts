import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { digest, names, verifyBytes } from "./pack.mjs";

export const repo = "Takazudo/zudo-team-posts";
export function api(path) {
	return JSON.parse(
		execFileSync("gh", ["api", "repos/" + repo + "/" + path], {
			encoding: "utf8",
		}),
	);
}
export function gate(env, request = api) {
	const sha = env.EXPECTED_SHA;
	assert.match(sha, /^[0-9a-f]{40}$/);
	assert.equal(env.GITHUB_REPOSITORY, repo);
	assert.equal(env.GITHUB_REF, "refs/heads/main");
	assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
	assert.equal(env.GITHUB_SHA, sha);
	const main = request("branches/main");
	assert.equal(main.commit.sha, sha);
	assert.equal(main.protected, true, "Owner must protect main before dispatch");
	const environment = request("environments/" + env.TARGET_ENVIRONMENT);
	assert.ok(
		environment.protection_rules.some(
			(r) =>
				r.type === "required_reviewers" &&
				r.reviewers.length &&
				r.prevent_self_review,
		),
	);
	assert.equal(environment.deployment_branch_policy?.protected_branches, true);
	const [run] = request(
		"actions/workflows/verify.yml/runs?branch=main&event=push&head_sha=" +
			sha +
			"&per_page=1",
	).workflow_runs;
	assert.equal(run.head_sha, sha);
	assert.equal(run.head_branch, "main");
	assert.equal(run.event, "push");
	assert.equal(run.conclusion, "success");
	assert.equal(run.status, "completed");
	const [job] = request(
		"actions/runs/" + run.id + "/attempts/" + run.run_attempt + "/jobs",
	).jobs.filter((j) => j.name === "foundation");
	assert.equal(job.conclusion, "success");
	assert.ok(
		job.steps.some(
			(s) => s.name === "Run pnpm verify" && s.conclusion === "success",
		),
	);
	return run.id + "." + run.run_attempt;
}
export function checkManifest(dir, env, foundation) {
	const content = readFileSync(dir + "/manifest.json");
	assert.equal(digest(content), env.MANIFEST_SHA256);
	const m = JSON.parse(content);
	assert.equal(m.repository, repo);
	assert.equal(m.sha, env.EXPECTED_SHA);
	assert.equal(
		m.workflow,
		repo + "/.github/workflows/rehearse.yml@refs/heads/main",
	);
	assert.equal(m.foundation, foundation);
	assert.equal(m.run, env.CANDIDATE_RUN);
	assert.equal(m.attempt, env.CANDIDATE_ATTEMPT);
	assert.equal(m.tag, "latest");
	assert.equal(m.registry, "https://registry.npmjs.org/");
	assert.deepEqual(
		m.packages.map((p) => p.name),
		names,
	);
	for (const p of m.packages) {
		assert.match(p.version, /^\d+\.\d+\.\d+$/);
		assert.equal(
			p.filename,
			p.name.replace("@", "").replace("/", "-") + "-" + p.version + ".tgz",
		);
		verifyBytes(readFileSync(dir + "/" + p.filename), p);
	}
	return m;
}
if (import.meta.main) {
	const env = process.env;
	const id = gate(env);
	if (env.FOUNDATION_RUN) assert.equal(id, env.FOUNDATION_RUN);
	appendFileSync(env.GITHUB_OUTPUT, "foundation=" + id + "\n");
	if (process.argv[2] === "receipt") {
		assert.match(env.FOUNDATION_RUN, /^[1-9]\d*\.[1-9]\d*$/);
		assert.match(env.CANDIDATE_RUN, /^[1-9]\d*$/);
		assert.match(env.CANDIDATE_ATTEMPT, /^[1-9]\d*$/);
		assert.match(env.ARTIFACT_ID, /^[1-9]\d*$/);
		const artifact = api("actions/artifacts/" + env.ARTIFACT_ID);
		assert.equal(artifact.workflow_run.head_sha, env.EXPECTED_SHA);
		assert.equal(artifact.workflow_run.id, Number(env.CANDIDATE_RUN));
		assert.equal(
			artifact.name,
			"pair-" + env.CANDIDATE_RUN + "-" + env.CANDIDATE_ATTEMPT,
		);
		assert.equal(artifact.expired, false);
		assert.ok(Date.parse(artifact.expires_at) > Date.now());
		assert.match(artifact.digest, /^sha256:[a-f0-9]{64}$/);
		const hash = digest(readFileSync("dist/candidate/manifest.json"));
		checkManifest("dist/candidate", env, id);
		appendFileSync(
			env.GITHUB_STEP_SUMMARY,
			[
				"Candidate " + env.EXPECTED_SHA,
				"Foundation " + id,
				"Artifact " + artifact.id,
				artifact.digest,
				"Expires " + artifact.expires_at,
				"Manifest SHA-256 " + hash,
			].join("\n\n") + "\n",
		);
	}
}
