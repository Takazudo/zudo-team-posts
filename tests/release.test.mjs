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
import { nextPhase, registryState } from "../scripts/release/recovery.mjs";
import { checkProtection, reviewBody } from "../scripts/release/review.mjs";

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
					steps: [{ name: "Run pnpm verify", conclusion: "success" }],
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
					steps: [{ name: "Run pnpm verify", conclusion: "success" }],
				},
				...extra,
			],
		},
	});
	assert.equal(
		gate(env, query(verifyJobs({ name: "visual", conclusion: "success" })))
			.foundation,
		"11.1",
	);
	for (const extra of [
		{ name: "visual", conclusion: "failure" },
		{ name: "visual", conclusion: "skipped" },
		{
			name: "foundation",
			conclusion: "success",
			steps: [{ name: "Run pnpm verify", conclusion: "success" }],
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
test("only the authenticated personal repository may omit the bypass object", () => {
	const personal = {
		id: 1498986557,
		full_name: "Takazudo/zudo-team-posts",
		owner: { login: "Takazudo", id: 128233, type: "User" },
		permissions: { admin: true, push: true, pull: true },
	};
	const url =
		"https://api.github.com/repos/Takazudo/zudo-team-posts/branches/main/protection";
	const reviews = {
		url: `${url}/required_pull_request_reviews`,
		required_approving_review_count: 0,
		dismiss_stale_reviews: true,
	};
	const contexts = ["foundation", "initializer", "pair"];
	const status = {
		strict: true,
		contexts,
		checks: contexts.map((context) => ({ context, app_id: 15368 })),
	};
	const policy = {
		allow_force_pushes: { enabled: false },
		allow_deletions: { enabled: false },
		required_status_checks: status,
		url,
		enforce_admins: { url: `${url}/enforce_admins`, enabled: true },
		required_pull_request_reviews: reviews,
	};
	const empty = { users: [], teams: [], apps: [] };
	function check(metadata = {}, changes = {}, rules = {}) {
		const requests = [];
		checkProtection((path) => {
			requests.push(path);
			if (path === "") return { ...personal, ...metadata };
			assert.equal(path, "branches/main/protection");
			return {
				...policy,
				required_pull_request_reviews: { ...reviews, ...rules },
				...changes,
			};
		});
		assert.deepEqual(requests, ["", "branches/main/protection"]);
	}
	check();
	check({}, {}, { required_approving_review_count: 1 });
	for (const field of ["allow_force_pushes", "allow_deletions"])
		for (const value of [undefined, { enabled: true }, {}])
			assert.throws(() => check({}, { [field]: value }));
	for (const invalid of [
		null,
		{},
		{ ...status, strict: false },
		{ ...status, checks: [] },
		...contexts.flatMap((context) => [
			{ ...status, contexts: contexts.filter((name) => name !== context) },
			{
				...status,
				checks: status.checks.map((item) =>
					item.context === context ? { context, app_id: -1 } : item,
				),
			},
			{
				...status,
				checks: status.checks.filter((item) => item.context !== context),
			},
		]),
	])
		assert.throws(() => check({}, { required_status_checks: invalid }));
	check({}, {}, { bypass_pull_request_allowances: empty });
	for (const bad of [
		{ permissions: undefined },
		{ permissions: { pull: false } },
		{ id: 12 },
		{ full_name: "Takazudo/other" },
		{ owner: null },
		...[
			{ id: 42 },
			{ login: "other" },
			{ type: "Organization" },
			{ type: undefined },
			{ type: "Bot" },
		].map((change) => ({ owner: { ...personal.owner, ...change } })),
	]) {
		assert.throws(() => check(bad));
		assert.throws(() =>
			check(bad, {}, { bypass_pull_request_allowances: empty }),
		);
	}
	for (const denied of ["", "branches/main/protection"])
		assert.throws(
			() =>
				checkProtection((path) => {
					if (path === denied) throw Error("403");
					return personal;
				}),
			/403/,
		);
	for (const change of [
		{ url: url.replace("main", "dev") },
		{ enforce_admins: { enabled: false } },
		{ enforce_admins: undefined },
		{ required_pull_request_reviews: null },
	])
		assert.throws(() => check({}, change));
	for (const change of [
		{ dismiss_stale_reviews: false },
		{ dismiss_stale_reviews: undefined },
		...[-1, 1.5, "1", undefined].map((required_approving_review_count) => ({
			required_approving_review_count,
		})),
	])
		assert.throws(() => check({}, {}, change));
	for (const invalid of [
		undefined,
		null,
		[],
		{},
		false,
		{ ...empty, unknown: [] },
		...Object.keys(empty).flatMap((group) =>
			[[{ id: 7 }], null, {}, undefined].map((value) => ({
				...empty,
				[group]: value,
			})),
		),
	])
		assert.throws(() =>
			check({}, {}, { bypass_pull_request_allowances: invalid }),
		);
});
test("initializer runs on every PR to main under the stable check name", () => {
	const yaml = readFileSync(".github/workflows/initializer.yml", "utf8");
	assert.match(yaml, /pull_request:\s+branches: \[main\]\s+push:/);
	assert.match(yaml, /jobs:\s+initializer:\s+runs-on:/);
	assert.match(
		readFileSync(".github/workflows/verify.yml", "utf8"),
		/- run: pnpm verify\n/,
	);
});
test("separate reports and ledger receipt bind every rehearsal field", () => {
	const record = {
		...source(
			sha,
			22,
			query({
				"actions/runs/22": {
					...run,
					status: "completed",
					conclusion: "success",
				},
			}),
			true,
		),
		artifactId: 33,
		archiveHash,
		manifestHash: "d".repeat(64),
		expires: artifact.expires_at,
	};
	const cloud = Buffer.from("synthetic clean consumer report");
	const moya = Buffer.from("synthetic independent comparison");
	const receipt = {
		decision: "accept-rehearsal",
		reviewer: "Moya",
		record,
		cloudReportSha256: digest(cloud),
		moyaReportSha256: digest(moya),
	};
	const bytes = Buffer.from(JSON.stringify(receipt));
	const ledger = digest(bytes);
	assert.equal(
		reviewBody(record, bytes, cloud, moya, ledger),
		["accept-rehearsal", sha, "22.1", ledger].join(" "),
	);
	for (const field of Object.keys(record))
		assert.throws(
			() =>
				reviewBody(
					{ ...record, [field]: "changed" },
					bytes,
					cloud,
					moya,
					ledger,
				),
			field,
		);
	for (const changes of [
		{ reviewer: "Takazudo" },
		{ decision: "publish" },
		{ record: { ...record, phase: "publish" } },
		{ record: { ...record, expires: "2000-01-01" } },
		{ cloudReportSha256: digest(moya) },
		{ moyaReportSha256: undefined },
	]) {
		const edited = Buffer.from(JSON.stringify({ ...receipt, ...changes }));
		assert.throws(() =>
			reviewBody(changes.record ?? record, edited, cloud, moya, digest(edited)),
		);
	}
	for (const args of [
		[bytes, cloud, moya, "wrong"],
		[bytes, moya, cloud, ledger],
		[bytes, cloud, cloud, ledger],
		[bytes, cloud, Buffer.alloc(0), ledger],
		[Buffer.from("invalid"), cloud, moya, ledger],
	])
		assert.throws(() => reviewBody(record, ...args));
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
	])
		assert.throws(() => inspect("entry", Buffer.from(text)));
});
test("interruption permits only the missing phase after exact runtime readback", async () => {
	assert.equal(nextPhase("runtime", "absent", "absent"), 0);
	assert.equal(nextPhase("initializer", "matching-bytes", "absent"), 1);
	for (const args of [
		["runtime", "matching-bytes", "absent"],
		["initializer", "absent", "absent"],
		["initializer", "matching-bytes", "matching-bytes"],
		["runtime", "unknown", "absent"],
	])
		assert.throws(() => nextPhase(...args));
	const p = packages[0];
	const dist = {
		tarball:
			`https://registry.npmjs.org/@takazudo/zudo-team-posts/-/zudo-team-posts-${version}.tgz`,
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
	assert.equal(await registryState(p, request), "matching-bytes");
	await assert.rejects(
		registryState(p, async () => new Response(null, { status: 503 })),
	);
	dist.integrity = "wrong";
	await assert.rejects(registryState(p, request));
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
