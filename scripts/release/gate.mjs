import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { digest, names, verifyBytes, version } from "./pack.mjs";

export const repo = "Takazudo/zudo-team-posts";
export const repositoryId = 1498986557;
const workflow = ".github/workflows/rehearse.yml";
const workflowRef = repo + "/" + workflow + "@refs/heads/main";
export const owner = Object.freeze({ id: 128233, login: "Takazudo" });
// Reads only. GitHub's own trouble passes, so it gets five tries: a release that
// stops halfway costs a version. A refusal or something missing is an answer.
export function api(path, pause = 5000) {
	for (let left = 4; ; left--) {
		try {
			return JSON.parse(
				execFileSync(
					"gh",
					[
						"api",
						"--hostname",
						"github.com",
						"repos/" + repo + (path === "" ? "" : "/" + path),
					],
					{ encoding: "utf8" },
				),
			);
		} catch (error) {
			if (left === 0 || /HTTP 4(?!08|29)\d\d/.test(error.stderr)) throw error;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
		}
	}
}
function positive(id) {
	assert.ok(Number.isSafeInteger(id) && id > 0);
	return id;
}
function actor(user) {
	assert.equal(user.type, "User");
	assert.equal(user.id, owner.id);
	assert.equal(user.login, owner.login);
	return { id: user.id, login: user.login };
}
// `head` differs from `sha` only for an initializer-only recovery, whose
// protected main has moved past the rehearsed commit.
export function source(sha, runId, request, completed, head = sha) {
	assert.match(sha, /^[0-9a-f]{40}$/);
	assert.match(head, /^[0-9a-f]{40}$/);
	positive(runId);
	const main = request("branches/main");
	assert.equal(main.commit.sha, head);
	assert.equal(main.protected, true);
	const run = request("actions/runs/" + runId);
	assert.equal(run.id, runId);
	assert.equal(run.repository.full_name, repo);
	assert.equal(run.repository.id, repositoryId);
	assert.equal(run.head_repository.id, repositoryId);
	assert.equal(run.path, workflow);
	const active = request("actions/workflows/rehearse.yml");
	assert.equal(active.path, workflow);
	assert.equal(active.state, "active");
	assert.equal(run.workflow_id, positive(active.id));
	assert.equal(run.event, "workflow_dispatch");
	assert.equal(run.head_branch, "main");
	assert.equal(run.head_sha, sha);
	assert.equal(run.run_attempt, 1, "Reruns require a fresh dispatch");
	assert.equal(run.status, completed ? "completed" : "in_progress");
	assert.equal(run.conclusion, completed ? "success" : null);
	const [ci] = request(
		"actions/workflows/verify.yml/runs?branch=main&event=push&head_sha=" +
			sha +
			"&per_page=1",
	).workflow_runs;
	assert.equal(ci.repository.id, repositoryId);
	assert.equal(ci.path, ".github/workflows/verify.yml");
	assert.equal(ci.head_sha, sha);
	assert.equal(ci.head_branch, "main");
	assert.equal(ci.event, "push");
	assert.equal(ci.conclusion, "success");
	assert.equal(ci.status, "completed");
	const jobs = request(
		"actions/runs/" +
			positive(ci.id) +
			"/attempts/" +
			positive(ci.run_attempt) +
			"/jobs",
	).jobs;
	// Every job of verify.yml must pass, and exactly one must be foundation,
	// the job that needs all the others.
	assert.ok(jobs.length > 0);
	for (const j of jobs) assert.equal(j.conclusion, "success");
	const found = jobs.filter((j) => j.name === "foundation");
	assert.equal(found.length, 1);
	const [job] = found;
	assert.ok(
		job.steps.some(
			(s) => s.name === "Require every job" && s.conclusion === "success",
		),
	);
	return {
		phase: "rehearsal-only",
		repository: repo,
		repositoryId,
		workflow: workflowRef,
		workflowId: run.workflow_id,
		event: run.event,
		actor: actor(run.actor),
		triggeringActor: actor(run.triggering_actor),
		sha,
		run: run.id,
		attempt: run.run_attempt,
		foundation: ci.id + "." + ci.run_attempt,
	};
}
export function gate(env, request = api) {
	assert.equal(env.GITHUB_REPOSITORY, repo);
	assert.equal(env.GITHUB_REPOSITORY_ID, String(repositoryId));
	assert.equal(env.GITHUB_REF, "refs/heads/main");
	assert.equal(env.GITHUB_REF_PROTECTED, "true");
	assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
	assert.equal(env.GITHUB_WORKFLOW_REF, workflowRef);
	assert.equal(env.GITHUB_WORKFLOW_SHA, env.EXPECTED_SHA);
	assert.equal(env.GITHUB_SHA, env.EXPECTED_SHA);
	assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
	assert.match(env.GITHUB_RUN_ID, /^[1-9]\d*$/);
	const context = source(
		env.EXPECTED_SHA,
		Number(env.GITHUB_RUN_ID),
		request,
		false,
	);
	assert.equal(env.GITHUB_ACTOR, context.actor.login);
	assert.equal(env.GITHUB_ACTOR_ID, String(context.actor.id));
	assert.equal(env.GITHUB_TRIGGERING_ACTOR, context.triggeringActor.login);
	return context;
}
export function evidence(
	context,
	artifactId,
	archiveHash,
	manifestHash,
	dir,
	request = api,
) {
	assert.match(archiveHash, /^[0-9a-f]{64}$/);
	assert.match(manifestHash, /^[0-9a-f]{64}$/);
	const artifact = request("actions/artifacts/" + positive(artifactId));
	assert.equal(artifact.id, artifactId);
	assert.equal(artifact.workflow_run.head_sha, context.sha);
	assert.equal(artifact.workflow_run.id, context.run);
	assert.equal(artifact.workflow_run.repository_id, repositoryId);
	assert.equal(artifact.name, "pair-" + context.run + "-" + context.attempt);
	assert.equal(artifact.expired, false);
	assert.ok(Date.parse(artifact.expires_at) > Date.now());
	assert.equal(artifact.digest, "sha256:" + archiveHash);
	const content = readFileSync(dir + "/manifest.json");
	assert.equal(digest(content), manifestHash);
	const m = JSON.parse(content);
	assert.equal(m.repository, repo);
	assert.equal(m.sha, context.sha);
	assert.equal(m.workflow, workflowRef);
	assert.equal(m.foundation, context.foundation);
	assert.equal(m.run, String(context.run));
	assert.equal(m.attempt, String(context.attempt));
	assert.equal(m.tag, "latest");
	assert.equal(m.registry, "https://registry.npmjs.org/");
	assert.deepEqual(
		m.packages.map((p) => p.name),
		names,
	);
	for (const p of m.packages) {
		assert.equal(p.version, version);
		assert.equal(
			p.filename,
			p.name.replace("@", "").replace("/", "-") + "-" + p.version + ".tgz",
		);
		verifyBytes(readFileSync(dir + "/" + p.filename), p);
	}
	return {
		...context,
		artifactId,
		archiveHash,
		manifestHash,
		expires: artifact.expires_at,
	};
}
if (import.meta.main) {
	const env = process.env;
	const context = gate(env);
	if (process.argv[2] === "start") {
		appendFileSync(
			env.GITHUB_OUTPUT,
			"foundation=" + context.foundation + "\n",
		);
	} else {
		assert.equal(process.argv[2], "receipt");
		assert.equal(env.FOUNDATION_RUN, context.foundation);
		assert.match(env.ARTIFACT_ID, /^[1-9]\d*$/);
		const record = evidence(
			context,
			Number(env.ARTIFACT_ID),
			env.ARCHIVE_SHA256,
			env.MANIFEST_SHA256,
			"dist/candidate",
		);
		appendFileSync(
			env.GITHUB_STEP_SUMMARY,
			"Unapproved rehearsal evidence only\n\n    " +
				JSON.stringify(record) +
				"\n",
		);
	}
}
