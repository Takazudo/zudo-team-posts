import test from "node:test";
import assert from "node:assert/strict";
import {
	mkdtempSync,
	writeFileSync,
	readFileSync,
	readdirSync,
	rmSync,
} from "node:fs";
import { generateKeyPairSync, sign } from "node:crypto";
import { tmpdir } from "node:os";
import { gate, repo, source, evidence } from "../scripts/release/gate.mjs";
import {
	verifyReview,
	checkReviewer,
	checkProtection,
} from "../scripts/release/review.mjs";
import { registryState, nextPhase } from "../scripts/release/recovery.mjs";
import { digest, inspect, names } from "../scripts/release/pack.mjs";

const sha = "a".repeat(40);
const path = ".github/workflows/rehearse.yml";
const workflow = repo + "/" + path + "@refs/heads/main";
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
	digest: "sha256:" + archiveHash,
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
	filename: name.replace("@", "").replace("/", "-") + "-0.1.0.tgz",
	version: "0.1.0",
	size: bytes.length,
	sha256: digest(bytes),
	integrity: "sha512-" + digest(bytes, "sha512", "base64"),
}));
test("reject missing, stale or edited candidate evidence", (t) => {
	const dir = mkdtempSync(tmpdir() + "/release-");
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	for (const p of packages) writeFileSync(dir + "/" + p.filename, bytes);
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
	writeFileSync(dir + "/manifest.json", data);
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
	writeFileSync(dir + "/" + packages[0].filename, "Candidate");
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
		url: url + "/required_pull_request_reviews",
		required_approving_review_count: 1,
		dismiss_stale_reviews: true,
	};
	const policy = {
		url,
		enforce_admins: { url: url + "/enforce_admins", enabled: true },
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
		...[0, -1, 1.5, "1", undefined].map((required_approving_review_count) => ({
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
test("unverified reviewer identity and admin privileges fail closed", () => {
	const reviewer = { login: "Independent", id: 999 };
	const user = { ...reviewer, type: "User", permissions: { admin: false } };
	const result = { user, role_name: "read", permission: "read" };
	checkReviewer(reviewer, () => result);
	for (const changes of [
		{ role_name: "admin" },
		{ permission: "admin" },
		{ user: { ...user, id: 1 } },
		{ user: { ...user, type: "Bot" } },
		{ user: { ...user, permissions: { admin: true } } },
		{ user: { ...user, permissions: {} } },
	])
		assert.throws(() =>
			checkReviewer(reviewer, () => ({ ...result, ...changes })),
		);
	assert.throws(() =>
		checkReviewer(reviewer, () => {
			throw Error("403");
		}),
	);
});
test("an admin, a different signer or an approval for another run cannot authorize review", () => {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519");
	const reviewer = {
		id: 999,
		login: "Independent",
		publicKey: publicKey.export({ type: "spki", format: "pem" }),
	};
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
	const message = JSON.stringify({
		decision: "accept-rehearsal",
		reviewer: { id: 999, login: "Independent" },
		record,
	});
	const signature = sign(null, Buffer.from(message), privateKey);
	verifyReview(record, reviewer, signature);
	for (const changed of [
		null,
		{},
		{ ...reviewer, id: 128233 },
		{ ...reviewer, login: "takazudo" },
		{ ...reviewer, id: 998 },
		{
			...reviewer,
			publicKey: generateKeyPairSync("ed25519").publicKey.export({
				type: "spki",
				format: "pem",
			}),
		},
	])
		assert.throws(() => verifyReview(record, changed, signature));
	for (const field of Object.keys(record))
		assert.throws(
			() =>
				verifyReview({ ...record, [field]: "changed" }, reviewer, signature),
			field,
		);
	assert.throws(() =>
		verifyReview(record, reviewer, Buffer.from("approved by admin")),
	);
});
test("manual workflows cannot mint tokens or invoke promotion", () => {
	const manual = readdirSync(".github/workflows").filter((f) =>
		/workflow_dispatch/.test(readFileSync(".github/workflows/" + f, "utf8")),
	);
	assert.deepEqual(manual, ["rehearse.yml"]);
	const yaml = readFileSync(path, "utf8");
	assert.doesNotMatch(
		yaml,
		/id-token|:\s*write\b|secrets\.|\benvironment:|\bpublish\b|promote/,
	);
	assert.match(yaml, /permissions:\n {2}contents: read\n {2}actions: read/);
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
	assert.equal(await registryState(p, request), "matching-bytes");
	await assert.rejects(
		registryState(p, async () => new Response(null, { status: 503 })),
	);
	dist.integrity = "wrong";
	await assert.rejects(registryState(p, request));
});
