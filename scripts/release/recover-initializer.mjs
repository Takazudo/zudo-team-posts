import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { api, evidence, owner, repo, repositoryId, source } from "./gate.mjs";
import {
	config,
	currentRun,
	dispatchEnv,
	previous,
	readback,
	releaseControls,
	requireMarker,
	version,
	workflow,
} from "./publish-pair.mjs";

// Initializer-only recovery (RELEASE.md "Initializer-only recovery"). It applies
// only when the original pair run verified the runtime, claimed the
// initializer marker and then stopped before submitting the initializer. It
// publishes the original rehearsed initializer bytes once, from a later
// protected main, and never touches the runtime, a tag or the original run.

const initializer = "create-zudo-team-posts";
const sha40 = /^[a-f0-9]{40}$/;
const finished = ["claim-runtime", "publish-runtime", "verify-runtime"];

const positive = (n, key) => {
	assert.ok(Number.isSafeInteger(n) && n > 0, key);
	return n;
};

export function recoveryConfig(input) {
	assert.equal(typeof input, "string");
	const r = JSON.parse(input);
	assert.deepEqual(Object.keys(r).sort(), [
		"approval",
		"release",
		"run",
		"sha",
	]);
	const release = config(JSON.stringify(r.release));
	positive(r.run, "run");
	positive(r.approval, "approval");
	assert.match(r.sha, sha40);
	assert.notEqual(r.sha, release.sha, "Recovery runs from a later main");
	return { ...r, release };
}

export const recoveryLine = (r) =>
	`authorize-initializer-recovery ${r.release.sha} ${r.release.rehearsal}.1 ${r.release.receipt} ${r.release.archive} ${r.run}.1 ${r.sha} ${initializer}@${r.release.version}`;

// The original run must have verified the runtime, claimed the initializer
// marker, and stopped before its initializer submission step ever ran.
export function interruptedRun(r, request = api) {
	const c = r.release;
	const run = request("actions/runs/" + r.run);
	assert.equal(run.id, r.run);
	assert.equal(run.repository.id, repositoryId);
	assert.equal(run.head_repository.id, repositoryId);
	assert.equal(run.path, workflow);
	assert.equal(run.event, "workflow_dispatch");
	assert.equal(run.head_branch, "main");
	assert.equal(run.head_sha, c.sha);
	assert.equal(run.run_attempt, 1, "The original run was re-run");
	assert.equal(run.status, "completed");
	assert.equal(run.conclusion, "failure");
	for (const actor of [run.actor, run.triggering_actor]) {
		assert.equal(actor.id, owner.id);
		assert.equal(actor.login, owner.login);
	}
	const jobs = request("actions/runs/" + r.run + "/attempts/1/jobs").jobs;
	const byName = new Map(jobs.map((j) => [j.name, j]));
	assert.equal(byName.size, jobs.length);
	assert.deepEqual(
		[...byName.keys()].sort(),
		[
			...finished,
			"claim-initializer",
			"publish-initializer",
			"verify-initializer",
		].sort(),
	);
	for (const name of [...finished, "claim-initializer"])
		assert.equal(byName.get(name).conclusion, "success", name);
	const stopped = byName.get("publish-initializer");
	assert.equal(stopped.conclusion, "failure");
	const step = (name) => stopped.steps.filter((s) => s.name === name);
	for (const name of [
		"Recheck the original marker and registry",
		"Submit once using npm OIDC",
	]) {
		const found = step(name);
		assert.equal(found.length, 1, name);
		assert.equal(found[0].conclusion, "skipped", name);
	}
	assert.equal(byName.get("verify-initializer").conclusion, "skipped");
	return run;
}

// Once only: no publish run may exist apart from the interrupted run and this
// recovery run.
export function onlyRecovery(r, runId, request = api) {
	const list = request(
		"actions/workflows/publish-team-posts.yml/runs?per_page=100",
	);
	assert.ok(list.total_count <= 100);
	const ids = list.workflow_runs.map((w) => w.id).sort((a, b) => a - b);
	assert.deepEqual(
		ids,
		[r.run, runId].sort((a, b) => a - b),
	);
}

export function recoveryApproval(r, after, request = api) {
	const comment = request("issues/comments/" + r.approval);
	assert.equal(comment.id, r.approval);
	assert.equal(
		comment.issue_url,
		"https://api.github.com/repos/" + repo + "/issues/14",
	);
	assert.equal(comment.user.type, "User");
	assert.equal(comment.user.id, owner.id);
	assert.equal(comment.user.login, owner.login);
	assert.equal(comment.author_association, "OWNER");
	assert.equal(comment.updated_at, comment.created_at);
	assert.ok(
		Date.parse(comment.created_at) > Date.parse(after),
		"Recovery approval must follow the interrupted run",
	);
	assert.equal(comment.body, recoveryLine(r));
}

// Everything except the in-progress dispatch. `preflight` runs exactly this
// read-only, from an operator checkout, before the owner posts the line.
export function recoveryState(r, request = api, { approval = true } = {}) {
	const c = r.release;
	const main = request("branches/main");
	assert.equal(main.commit.sha, r.sha);
	assert.equal(main.protected, true);
	const compare = request("compare/" + c.sha + "..." + r.sha);
	assert.equal(compare.status, "ahead");
	assert.equal(compare.merge_base_commit.sha, c.sha);
	releaseControls(c, request);
	const rehearsal = source(c.sha, c.rehearsal, request, true, r.sha);
	const run = interruptedRun(r, request);
	if (approval) recoveryApproval(r, run.updated_at, request);
	return { rehearsal, original: { c, runId: r.run } };
}

export function recoveryContext(env, request = api) {
	const r = recoveryConfig(env.TEAM_POSTS_RECOVERY);
	dispatchEnv(env, r.sha);
	const runId = currentRun(env, r.sha, request);
	onlyRecovery(r, runId, request);
	const state = recoveryState(r, request);
	return { r, c: r.release, runId, ...state };
}

function packs(context, artifactId, candidate, request) {
	evidence(
		context.rehearsal,
		artifactId,
		context.c.archive,
		context.c.manifest,
		candidate,
		request,
	);
	return JSON.parse(readFileSync(resolve(candidate, "manifest.json"))).packages;
}

// The runtime must already be public with the interrupted run's own signed
// provenance, and the initializer version must still be absent.
export async function registryReady(context, list, runtimeCopy, recheck) {
	const [runtime, cli] = list;
	assert.equal(cli.name, initializer);
	requireMarker("runtime", context.original);
	requireMarker("initializer", context.original);
	await readback(runtime, context.original, runtimeCopy, recheck);
	await previous(cli.name, context.c.previous[1]);
}

if (import.meta.main) {
	const [action, candidate, arg] = process.argv.slice(2);
	if (action === "preflight") {
		const r = recoveryConfig(process.env.TEAM_POSTS_RECOVERY);
		const state = recoveryState(r, api, { approval: false });
		const context = { r, c: r.release, ...state };
		const list = packs(context, positive(Number(arg), "artifact"), candidate);
		await registryReady(context, list, resolve(candidate, "runtime.tgz"), () =>
			recoveryState(r, api, { approval: false }),
		);
		console.log(
			"Preflight passed without writes. Owner line for #14:\n" +
				recoveryLine(r),
		);
	} else {
		const context = recoveryContext(process.env);
		const recheck = () => recoveryContext(process.env);
		if (action === "locate") {
			const run = context.rehearsal.run;
			const [artifact, ...rest] = api(
				`actions/runs/${run}/artifacts`,
			).artifacts.filter((a) => a.name === `pair-${run}-1`);
			assert.equal(rest.length, 0);
			assert.equal(artifact.expired, false);
			assert.equal(artifact.digest, "sha256:" + context.c.archive);
			assert.ok(Date.parse(artifact.expires_at) > Date.now());
			appendFileSync(
				process.env.GITHUB_OUTPUT,
				`artifact=${artifact.id}\narchive=${context.c.archive}\nversion=${version}\n`,
			);
		} else {
			const artifactId = positive(
				Number(process.env.CANDIDATE_ARTIFACT),
				"artifact",
			);
			const list = packs(context, artifactId, candidate, api);
			if (action === "submit") {
				await registryReady(
					context,
					list,
					resolve(process.env.RUNNER_TEMP, "runtime.tgz"),
					recheck,
				);
				assert.deepEqual(recheck(), context);
				appendFileSync(
					process.env.GITHUB_OUTPUT,
					"archive=" + list[1].filename + "\n",
				);
			} else {
				assert.equal(action, "verify");
				// The recovered initializer's provenance names this run and main.
				await readback(
					list[1],
					{ c: { ...context.c, sha: context.r.sha }, runId: context.runId },
					arg,
					recheck,
				);
			}
		}
	}
}
