import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { marker, version } from "../scripts/release/publish-pair.mjs";
import {
	recoveryConfig,
	recoveryContext,
	recoveryLine,
	recoveryState,
} from "../scripts/release/recover-initializer.mjs";

const sha = "a".repeat(40);
const later = "b".repeat(40);
const hex = "0".repeat(64);
const integrity = "sha512-" + "A".repeat(86) + "==";
const reserved = { version: "0.0.0-reserved", integrity };
const release = {
	sha,
	rehearsal: 1,
	manifest: hex,
	archive: hex,
	acceptance: 2,
	receipt: hex,
	environment: 3,
	tagRule: 4,
	approval: 5,
	ruleUpdated: "2026-12-17T00:00:00Z",
	version,
	previous: [reserved, reserved],
};
const recovery = { release, run: 6, sha: later, approval: 8 };
const repo = "Takazudo/zudo-team-posts";
const pid = 1498986557;
const who = { type: "User", id: 128233, login: "Takazudo" };
const publisher = ".github/workflows/publish-team-posts.yml";
const rehearse = ".github/workflows/rehearse.yml";
const stamp = "2026-12-17T00:00:00Z";
const comment = (id, issue, body, at = stamp) => ({
	id,
	issue_url: "https://api.github.com/repos/" + repo + "/issues/" + issue,
	user: who,
	author_association: "OWNER",
	created_at: at,
	updated_at: at,
	body,
});
const run = (id, path, head, status, conclusion) => ({
	id,
	repository: { id: pid, full_name: repo },
	head_repository: { id: pid },
	path,
	workflow_id: 567,
	run_attempt: 1,
	event: "workflow_dispatch",
	head_branch: "main",
	head_sha: head,
	status,
	conclusion,
	updated_at: "2026-12-18T00:00:00Z",
	actor: who,
	triggering_actor: who,
});
const job = (name, conclusion, steps = []) => ({ name, conclusion, steps });
const snapshots = () => ({
	"branches/main": { commit: { sha: later }, protected: true },
	[`compare/${sha}...${later}`]: {
		status: "ahead",
		merge_base_commit: { sha },
	},
	"actions/runs/9": run(9, publisher, later, "in_progress", null),
	"actions/runs/6": run(6, publisher, sha, "completed", "failure"),
	"actions/runs/6/attempts/1/jobs": {
		jobs: [
			job("claim-runtime", "success"),
			job("publish-runtime", "success"),
			job("verify-runtime", "success"),
			job("claim-initializer", "success"),
			job("publish-initializer", "failure", [
				{
					name: "Verify admission and locate exact rehearsed bytes",
					conclusion: "failure",
				},
				{
					name: "Recheck the original marker and registry",
					conclusion: "skipped",
				},
				{ name: "Submit once using npm OIDC", conclusion: "skipped" },
			]),
			job("verify-initializer", "skipped"),
		],
	},
	"actions/workflows/publish-team-posts.yml/runs?per_page=100": {
		total_count: 2,
		workflow_runs: [{ id: 9 }, { id: 6 }],
	},
	"actions/runs/1": run(1, rehearse, sha, "completed", "success"),
	"actions/workflows/rehearse.yml": {
		id: 567,
		path: rehearse,
		state: "active",
	},
	[`actions/workflows/verify.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=1`]:
		{
			workflow_runs: [
				{
					...run(
						7,
						".github/workflows/verify.yml",
						sha,
						"completed",
						"success",
					),
					event: "push",
				},
			],
		},
	"actions/runs/7/attempts/1/jobs": {
		jobs: [
			job("foundation", "success", [
				{ name: "Run pnpm verify", conclusion: "success" },
			]),
		],
	},
	"rulesets/4": {
		id: 4,
		target: "tag",
		enforcement: "active",
		updated_at: stamp,
		bypass_actors: [],
		conditions: {
			ref_name: {
				include: [
					"refs/tags/" + marker("runtime"),
					"refs/tags/" + marker("initializer"),
				],
				exclude: [],
			},
		},
		rules: [{ type: "update" }, { type: "deletion" }],
	},
	"environments/npm-release": {
		id: 3,
		name: "npm-release",
		can_admins_bypass: false,
		deployment_branch_policy: {
			protected_branches: false,
			custom_branch_policies: true,
		},
		protection_rules: [
			{ type: "branch_policy" },
			{
				type: "required_reviewers",
				prevent_self_review: false,
				reviewers: [{ type: "User", reviewer: who }],
			},
		],
	},
	"environments/npm-release/deployment-branch-policies": {
		total_count: 1,
		branch_policies: [{ type: "branch", name: "main" }],
	},
	"issues/comments/2": comment(2, 12, `accept-rehearsal ${sha} 1.1 ${hex}`),
	"issues/comments/5": comment(
		5,
		14,
		`authorize-release ${sha} 1.1 ${hex} ${hex} latest @takazudo/zudo-team-posts@${version} create-zudo-team-posts@${version}`,
	),
	"issues/comments/8": comment(
		8,
		14,
		`authorize-initializer-recovery ${sha} 1.1 ${hex} ${hex} 6.1 ${later} create-zudo-team-posts@${version}`,
		"2026-12-19T00:00:00Z",
	),
});
const env = {
	TEAM_POSTS_RECOVERY: JSON.stringify(recovery),
	GITHUB_REPOSITORY: repo,
	GITHUB_REPOSITORY_ID: String(pid),
	GITHUB_REF: "refs/heads/main",
	GITHUB_REF_PROTECTED: "true",
	GITHUB_WORKFLOW_REF: repo + "/" + publisher + "@refs/heads/main",
	GITHUB_EVENT_NAME: "workflow_dispatch",
	GITHUB_WORKFLOW_SHA: later,
	GITHUB_SHA: later,
	GITHUB_RUN_ATTEMPT: "1",
	GITHUB_ACTOR_ID: "128233",
	GITHUB_ACTOR: "Takazudo",
	GITHUB_TRIGGERING_ACTOR: "Takazudo",
	GITHUB_RUN_ID: "9",
};

test("recovery setup wraps the exact original release setup", () => {
	assert.deepEqual(recoveryConfig(JSON.stringify(recovery)), recovery);
	for (const change of [
		{ sha },
		{ sha: "main" },
		{ run: "6" },
		{ approval: 0 },
		{ extra: 1 },
		{ release: { ...release, previous: [reserved] } },
	])
		assert.throws(() =>
			recoveryConfig(JSON.stringify({ ...recovery, ...change })),
		);
	assert.equal(
		recoveryLine(recoveryConfig(JSON.stringify(recovery))),
		`authorize-initializer-recovery ${sha} 1.1 ${hex} ${hex} 6.1 ${later} create-zudo-team-posts@${version}`,
	);
});

test("recovery admits only the interrupted original pair from a later protected main", () => {
	const ok = recoveryContext(env, (path) => snapshots()[path]);
	assert.equal(ok.runId, 9);
	assert.deepEqual(ok.original, { c: release, runId: 6 });
	assert.equal(ok.rehearsal.sha, sha);
	const r = recoveryConfig(JSON.stringify(recovery));
	assert.ok(recoveryState(r, (path) => snapshots()[path], { approval: false }));
	const step = (name) => (f) => {
		const j = f["actions/runs/6/attempts/1/jobs"].jobs.find(
			(x) => x.name === "publish-initializer",
		);
		j.steps.find((s) => s.name === name).conclusion = "success";
	};
	for (const [label, mutate] of [
		[
			"main moved again",
			(f) => {
				f["branches/main"].commit.sha = "c".repeat(40);
			},
		],
		[
			"main not protected",
			(f) => {
				f["branches/main"].protected = false;
			},
		],
		[
			"not a descendant",
			(f) => {
				f[`compare/${sha}...${later}`].status = "diverged";
			},
		],
		[
			"original re-run",
			(f) => {
				f["actions/runs/6"].run_attempt = 2;
			},
		],
		[
			"original succeeded",
			(f) => {
				f["actions/runs/6"].conclusion = "success";
			},
		],
		[
			"original from another sha",
			(f) => {
				f["actions/runs/6"].head_sha = later;
			},
		],
		["initializer submission ran", step("Submit once using npm OIDC")],
		[
			"initializer recheck ran",
			step("Recheck the original marker and registry"),
		],
		[
			"runtime not verified",
			(f) => {
				const j = f["actions/runs/6/attempts/1/jobs"].jobs.find(
					(x) => x.name === "verify-runtime",
				);
				j.conclusion = "failure";
			},
		],
		[
			"another publish run",
			(f) =>
				f[
					"actions/workflows/publish-team-posts.yml/runs?per_page=100"
				].workflow_runs.push({ id: 10 }),
		],
		[
			"recovery re-run",
			(f) => {
				f["actions/runs/9"].run_attempt = 2;
			},
		],
		[
			"recovery from another sha",
			(f) => {
				f["actions/runs/9"].head_sha = sha;
			},
		],
		[
			"edited approval",
			(f) => {
				f["issues/comments/8"].updated_at = "2026-12-20T00:00:00Z";
			},
		],
		[
			"approval before the failure",
			(f) => {
				f["issues/comments/8"].created_at = stamp;
				f["issues/comments/8"].updated_at = stamp;
			},
		],
		[
			"approval names another run",
			(f) => {
				f["issues/comments/8"].body = f["issues/comments/8"].body.replace(
					" 6.1 ",
					" 7.1 ",
				);
			},
		],
		[
			"approval on #12",
			(f) => {
				f["issues/comments/8"].issue_url = f["issues/comments/2"].issue_url;
			},
		],
		[
			"original approval edited",
			(f) => {
				f["issues/comments/5"].updated_at = "2026-12-20T00:00:00Z";
			},
		],
		[
			"rule drifted",
			(f) => {
				f["rulesets/4"].updated_at = "2026-12-20T00:00:00Z";
			},
		],
		[
			"admin bypass",
			(f) => {
				f["environments/npm-release"].can_admins_bypass = true;
			},
		],
	]) {
		const fixture = snapshots();
		mutate(fixture);
		assert.throws(
			() => recoveryContext(env, (key) => fixture[key]),
			undefined,
			label,
		);
	}
	for (const [key, value] of [
		["GITHUB_SHA", sha],
		["GITHUB_RUN_ATTEMPT", "2"],
		["GITHUB_ACTOR", "someone"],
		["GITHUB_EVENT_NAME", "push"],
	])
		assert.throws(() =>
			recoveryContext({ ...env, [key]: value }, (path) => snapshots()[path]),
		);
});

test("recovery jobs are separate, owner-only, and publish only the initializer", () => {
	const flow = readFileSync(".github/workflows/publish-team-posts.yml", "utf8");
	const blocks = Object.fromEntries(
		flow
			.split(/^ {2}(?=[a-z-]+:$)/m)
			.slice(1)
			.map((b) => [b.slice(0, b.indexOf(":")), b]),
	);
	for (const [name, block] of Object.entries(blocks)) {
		const recovery = name.includes("recover");
		assert.match(
			block,
			recovery
				? /github\.actor_id == '128233' && github\.run_attempt == '1' && inputs\.mode == 'initializer-recovery'/
				: /github\.actor_id == '128233' && github\.run_attempt == '1' && inputs\.mode == 'pair'/,
			name,
		);
	}
	const publish = blocks["recover-initializer"];
	assert.match(publish, /environment: npm-release/);
	assert.match(publish, /recover-initializer\.mjs submit/);
	assert.match(
		publish,
		/test "\$ARCHIVE" = "create-zudo-team-posts-\$\{\{ steps\.locate\.outputs\.version \}\}\.tgz"/,
	);
	assert.equal(publish.match(/PINNED_NPM" publish/g).length, 1);
	assert.doesNotMatch(publish, /git\/(tags|refs)|contents: write/);
	assert.match(
		blocks["verify-recovered-initializer"],
		/needs: recover-initializer/,
	);
	assert.doesNotMatch(
		blocks["verify-recovered-initializer"],
		/id-token|PINNED_NPM" publish/,
	);
	assert.match(flow, /default: pair/);
});
