import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { api } from "../scripts/release/gate.mjs";
import { releaseVersion } from "../scripts/release/pack.mjs";
import {
	assertPrevious,
	body,
	coversMarkers,
	latestEntry,
	marker,
	proofClaims,
	readback,
	requireMarker,
	runtimeContext,
	version,
} from "../scripts/release/publish-pair.mjs";

const sha = "a".repeat(40);
const hex = "0".repeat(64);
const name = "@takazudo/zudo-team-posts";
const integrity = "sha512-" + "A".repeat(86) + "==";
const bootstrap = { version: "0.0.0-stage", integrity };
const meta = () => ({
	name,
	versions: {
		[bootstrap.version]: {
			name,
			version: bootstrap.version,
			dist: { integrity },
		},
	},
	"dist-tags": { latest: bootstrap.version },
	maintainers: [{ name: "takazudo" }],
});

test("the predecessor is npm latest, older than this version", () => {
	assert.deepEqual(latestEntry(meta(), name), bootstrap);
	const prior = { version: "0.0.1", integrity };
	const released = meta();
	released.versions[prior.version] = {
		name,
		version: prior.version,
		dist: { integrity },
	};
	released["dist-tags"].latest = prior.version;
	assert.deepEqual(latestEntry(released, name), prior);
	for (const change of [
		(r) => {
			r["dist-tags"].latest = "99.0.0";
			r.versions["99.0.0"] = { name, version: "99.0.0", dist: { integrity } };
		},
		(r) => {
			r.versions[bootstrap.version].dist.integrity = "sha512-short";
		},
		(r) => {
			r.versions[version] = {};
		},
	]) {
		const r = meta();
		change(r);
		assert.throws(() => latestEntry(r, name));
	}
});

test("attempt markers bind run, commit, rehearsal bytes and the predecessor", () => {
	const context = {
		runId: 6,
		c: { sha, version, rehearsal: 1, archive: hex },
	};
	const message = body("runtime", context, bootstrap);
	const tags =
		(msg, target = sha) =>
		(path) =>
			path.startsWith("git/matching-refs/")
				? [
						{
							ref: "refs/tags/" + marker("runtime"),
							object: { type: "tag", sha: "t" },
						},
					]
				: {
						tag: marker("runtime"),
						object: { type: "commit", sha: target },
						message: msg,
					};
	assert.deepEqual(requireMarker("runtime", context, tags(message)), bootstrap);
	for (const other of [
		{ ...context, runId: 7 },
		{ ...context, c: { ...context.c, rehearsal: 2 } },
		{ ...context, c: { ...context.c, archive: "1".repeat(64) } },
	])
		assert.throws(() => requireMarker("runtime", other, tags(message)));
	assert.throws(() =>
		requireMarker("runtime", context, tags(message, "b".repeat(40))),
	);
	assert.throws(() => requireMarker("runtime", context, () => []));
});

test("release version comes from both reviewed package manifests", () => {
	const manifest = (dir) =>
		JSON.parse(readFileSync("packages/" + dir + "/package.json", "utf8"))
			.version;
	assert.equal(version, manifest("zudo-team-posts"));
	assert.equal(version, manifest("create-zudo-team-posts"));
	assert.equal(
		releaseVersion(() => "1.2.3"),
		"1.2.3",
	);
	for (const read of [
		(dir) => (dir === "zudo-team-posts" ? "1.2.3" : "1.2.4"),
		() => "1.2",
		() => "1.2.3-rc.1",
		() => "01.2.3",
		() => undefined,
	])
		assert.throws(() => releaseVersion(read));
	assert.equal(marker("runtime"), "team-posts-attempt/" + version + "/runtime");
});

test("refuse occupied targets, drifted reservation, or unknown owner", () => {
	assert.doesNotThrow(() => assertPrevious(meta(), name, bootstrap));
	for (const change of [
		(r) => {
			r.versions[version] = {};
		},
		(r) => {
			r["dist-tags"].latest = version;
		},
		(r) => {
			r.versions["0.0.1"] = {};
		},
		(r) => {
			r.versions[bootstrap.version].dist.integrity = "sha512-unexpected";
		},
		(r) => {
			r.maintainers = [{ name: "unknown" }];
		},
	]) {
		const r = meta();
		change(r);
		assert.throws(() => assertPrevious(r, name, bootstrap));
	}
});

test("first-use reserved predecessor can coexist only with npm's untagged staging marker", () => {
	const stage = "0.0.0-stage";
	const reserved = { version: "0.0.0-reserved", integrity };
	for (const packageName of [name, "create-zudo-team-posts"]) {
		const record = () => ({
			name: packageName,
			versions: {
				[stage]: {
					name: packageName,
					version: stage,
					description: "Temporary package placeholder for staged publishing",
					dist: {
						tarball:
							"https://registry.npmjs.org/" +
							packageName +
							"/-/" +
							packageName.split("/").at(-1) +
							"-" +
							stage +
							".tgz",
						fileCount: 2,
						integrity,
					},
				},
				[reserved.version]: {
					name: packageName,
					...reserved,
					dist: { integrity },
				},
			},
			time: {
				[stage]: "2026-12-20T18:48:10.410Z",
				[reserved.version]: "2026-12-20T18:49:26.630Z",
			},
			"dist-tags": { latest: reserved.version },
			maintainers: [{ name: "takazudo" }],
		});
		assert.doesNotThrow(() => assertPrevious(record(), packageName, reserved));
		const noMarker = record();
		delete noMarker.versions[stage];
		assert.doesNotThrow(() => assertPrevious(noMarker, packageName, reserved));
		for (const change of [
			(r) => {
				r.versions["0.0.0-other"] = {};
			},
			(r) => {
				r.versions[version] = {};
			},
			(r) => {
				delete r.versions[reserved.version];
			},
			(r) => {
				r.versions[reserved.version].dist.integrity = "sha512-unexpected";
			},
			(r) => {
				r.maintainers = [{ name: "unknown" }];
			},
			(r) => {
				r["dist-tags"].latest = stage;
			},
			(r) => {
				r["dist-tags"].other = stage;
			},
			(r) => {
				r.versions[stage].name = "wrong-package";
			},
			(r) => {
				r.versions[stage].version = "0.0.0-other";
			},
			(r) => {
				r.versions[stage].description = "";
			},
			(r) => {
				r.versions[stage].dist.tarball = "https://example.invalid/marker";
			},
			(r) => {
				r.versions[stage].dist.fileCount = 3;
			},
			(r) => {
				r.versions[stage].dist.integrity = "sha512-invalid";
			},
			(r) => {
				r.time[stage] = r.time[reserved.version];
			},
			(r) => {
				delete r.time;
			},
		]) {
			const r = record();
			change(r);
			assert.throws(() => assertPrevious(r, packageName, reserved));
		}
	}
});

test("a later release requires the reviewed previous release as latest", () => {
	const prior = { version: "1.1.0", integrity };
	const later = (extra = {}) => ({
		name,
		versions: {
			[bootstrap.version]: { version: bootstrap.version },
			"1.0.0": { version: "1.0.0" },
			[prior.version]: { name, version: prior.version, dist: { integrity } },
			...extra,
		},
		"dist-tags": { latest: prior.version },
		maintainers: [{ name: "takazudo" }],
	});
	assert.doesNotThrow(() => assertPrevious(later(), name, prior, "1.2.0"));
	for (const record of [
		later({ "1.2.0": {} }),
		later({ "1.3.0": {} }),
		later({ "1.2.0-rc.1": {} }),
		{ ...later(), "dist-tags": { latest: "1.0.0" } },
	])
		assert.throws(() => assertPrevious(record, name, prior, "1.2.0"));
});

test("two marker namespaces and provenance bind exact per-package published bytes", () => {
	assert.notEqual(marker("runtime"), marker("initializer"));
	const a = proofClaims(name, sha, 12, "11".repeat(64));
	const b = proofClaims("create-zudo-team-posts", sha, 12, "22".repeat(64));
	assert.equal(
		a.statement.subject[0].name,
		"pkg:npm/%40takazudo/zudo-team-posts@" + version,
	);
	assert.equal(
		b.statement.subject[0].name,
		"pkg:npm/create-zudo-team-posts@" + version,
	);
	assert.notEqual(
		a.statement.subject[0].digest.sha512,
		b.statement.subject[0].digest.sha512,
	);
	assert.equal(
		a.statement.predicate.runDetails.metadata.invocationId,
		a.extensions[21],
	);
	assert.match(a.extensions[21], /\/12\/attempts\/1$/);
	assert.equal(
		a.statement.predicate.buildDefinition.resolvedDependencies[0].digest
			.gitCommit,
		sha,
	);
});

test("a passing fault of npm leads to another look, wrong bytes end the read-back", async (t) => {
	t.mock.method(console, "log", () => {});
	const repository = { type: "git" };
	const pack = { name, size: 5, integrity, manifest: { repository } };
	const url =
		"https://registry.npmjs.org/-/npm/v1/attestations/" +
		name.replace("/", "%2f") +
		"@" +
		version;
	const tarball =
		"https://registry.npmjs.org/" +
		name +
		"/-/zudo-team-posts-" +
		version +
		".tgz";
	const provenance = { predicateType: "https://slsa.dev/provenance/v1" };
	const record = {
		name,
		versions: {
			[version]: {
				name,
				version,
				repository,
				dist: { tarball, integrity, attestations: { url, provenance } },
			},
		},
		"dist-tags": { latest: version },
	};
	const lost = () => {
		throw new TypeError("fetch failed");
	};
	const answers = [
		lost,
		() => new Response("", { status: 503 }),
		() => new Response("", { status: 429 }),
		() => new Response("", { status: 404 }),
		() => Response.json(record),
		() => new Response("", { status: 502 }),
		() => Response.json({ attestations: [] }),
		() => Response.json(record),
		() => new Response("wrong bytes"),
		() => Response.json({ attestations: [] }),
	];
	t.mock.method(globalThis, "fetch", async () => answers.shift()());
	let rounds = 0;
	const look = () =>
		readback(pack, {}, bootstrap, "unused", () => rounds++, 0);
	await assert.rejects(look, assert.AssertionError);
	assert.equal(rounds, 6);
	assert.equal(answers.length, 0);
	answers.push(() => new Response("", { status: 403 }));
	await assert.rejects(look, assert.AssertionError);
	assert.equal(rounds, 7);
	globalThis.fetch.mock.mockImplementation(async () => lost());
	await assert.rejects(look, /do not republish/);
	assert.equal(rounds, 39);
});

test("a read of GitHub survives passing trouble, not a refusal", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "gh-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const path = process.env.PATH;
	t.after(() => {
		process.env.PATH = path;
	});
	process.env.PATH = dir + delimiter + path;
	const answers = (...lines) => {
		writeFileSync(join(dir, "calls"), "");
		writeFileSync(
			join(dir, "gh"),
			`#!/bin/sh\necho x >> "${dir}/calls"\ncase $(wc -l < "${dir}/calls" | tr -d " ") in\n${lines.map((line, i) => `${i + 1}) ${line};;\n`).join("")}*) echo '{"ok":true}';;\nesac\n`,
			{ mode: 0o755 },
		);
	};
	const calls = () => readFileSync(join(dir, "calls"), "utf8").length / 2;
	const fails = (text) => `echo "${text}" >/dev/null; echo "gh: ${text}" >&2; exit 1`;
	answers(fails("Bad Gateway (HTTP 502)"), fails("error connecting to api.github.com"), "echo '<html>'");
	assert.deepEqual(api("branches/main", 1), { ok: true });
	assert.equal(calls(), 4);
	answers(fails("Not Found (HTTP 404)"));
	assert.throws(() => api("branches/main", 1));
	assert.equal(calls(), 1);
	answers(...Array(9).fill(fails("Service Unavailable (HTTP 503)")));
	assert.throws(() => api("branches/main", 1));
	assert.equal(calls(), 5);
});

test("publish ingress is dispatch-only, and initializer depends on verified runtime", () => {
	const flow = readFileSync(".github/workflows/publish-team-posts.yml", "utf8");
	assert.match(flow, /^on:\n {2}workflow_dispatch:\n/m);
	assert.doesNotMatch(flow, /^ {2}(push|pull_request|schedule|workflow_run):/m);
	assert.match(flow, /claim-initializer:\n {4}needs: verify-runtime/);
	for (const block of flow.split(/^ {2}(?=[a-z-]+:$)/m)) {
		if (!block.includes("id-token: write")) continue;
		assert.match(block, /^publish-(runtime|initializer):/);
		assert.match(block, /environment: npm-release/);
		assert.doesNotMatch(block, /contents: write/);
	}
	assert.equal(flow.match(/\bid-token: write\b/g).length, 2);
	assert.doesNotMatch(flow, /\bvars\./);
	assert.doesNotMatch(flow, /npm stage publish/);
});

test("OIDC admission derives the rehearsal and rejects altered controls", () => {
	const repo = "Takazudo/zudo-team-posts";
	const pid = 1498986557;
	const who = { type: "User", id: 128233, login: "Takazudo" };
	const ref = "refs/heads/main";
	const publisher = ".github/workflows/publish-team-posts.yml";
	const rehearse = ".github/workflows/rehearse.yml";
	const run = (id, path, status, conclusion) => ({
		id,
		repository: { id: pid, full_name: repo },
		head_repository: { id: pid },
		path,
		workflow_id: 567,
		run_attempt: 1,
		event: "workflow_dispatch",
		head_branch: "main",
		head_sha: sha,
		status,
		conclusion,
		actor: who,
		triggering_actor: who,
	});
	const snapshots = () => ({
		"actions/runs/6": run(6, publisher, "in_progress", null),
		"actions/runs/1": run(1, rehearse, "completed", "success"),
		"actions/workflows/rehearse.yml": {
			id: 567,
			path: rehearse,
			state: "active",
		},
		["actions/workflows/verify.yml/runs?branch=main&event=push&head_sha=" +
			sha +
			"&per_page=1"]: {
			workflow_runs: [
				{
					...run(7, ".github/workflows/verify.yml", "completed", "success"),
					event: "push",
				},
			],
		},
		"actions/runs/7/attempts/1/jobs": {
			jobs: [
				{
					name: "foundation",
					conclusion: "success",
					steps: [{ name: "Require every job", conclusion: "success" }],
				},
			],
		},
		"branches/main": { commit: { sha }, protected: true },
		"rulesets?per_page=100": [{ id: 4, target: "tag", enforcement: "active" }],
		["actions/workflows/rehearse.yml/runs?branch=main&event=workflow_dispatch&status=success&head_sha=" +
			sha +
			"&per_page=100"]: {
			workflow_runs: [run(1, rehearse, "completed", "success")],
		},
		"actions/runs/1/artifacts": {
			artifacts: [
				{
					id: 9,
					name: "pair-1-1",
					expired: false,
					expires_at: "2999-01-01T00:00:00Z",
					digest: "sha256:" + hex,
				},
			],
		},
		"rulesets/4": {
			id: 4,
			target: "tag",
			enforcement: "active",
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
			protection_rules: [{ type: "branch_policy" }],
		},
		"environments/npm-release/deployment-branch-policies": {
			total_count: 1,
			branch_policies: [{ type: "branch", name: "main" }],
		},
	});
	const env = {
		GITHUB_REPOSITORY: repo,
		GITHUB_REPOSITORY_ID: String(pid),
		GITHUB_REF: ref,
		GITHUB_REF_PROTECTED: "true",
		GITHUB_WORKFLOW_REF: repo + "/" + publisher + "@" + ref,
		GITHUB_EVENT_NAME: "workflow_dispatch",
		GITHUB_WORKFLOW_SHA: sha,
		GITHUB_SHA: sha,
		GITHUB_RUN_ATTEMPT: "1",
		GITHUB_ACTOR_ID: "128233",
		GITHUB_ACTOR: "Takazudo",
		GITHUB_TRIGGERING_ACTOR: "Takazudo",
		GITHUB_RUN_ID: "6",
	};
	const derived = runtimeContext(env, (path) => snapshots()[path]);
	assert.equal(derived.runId, 6);
	assert.deepEqual(derived.c, { sha, version, rehearsal: 1, archive: hex });
	assert.equal(derived.artifact, 9);
	// Main may move past the dispatched commit, but only forward.
	const moved = snapshots();
	moved["branches/main"].commit.sha = "c".repeat(40);
	moved["compare/" + sha + "..." + "c".repeat(40)] = {
		status: "ahead",
		merge_base_commit: { sha },
	};
	assert.equal(runtimeContext(env, (path) => moved[path]).runId, 6);
	assert.equal(
		runtimeContext({ ...env, TEAM_POSTS_REHEARSAL: "1" }, (p) => snapshots()[p])
			.c.rehearsal,
		1,
	);
	assert.throws(() =>
		runtimeContext(
			{ ...env, TEAM_POSTS_REHEARSAL: "2" },
			(p) => snapshots()[p],
		),
	);
	const pattern = snapshots();
	pattern["rulesets/4"].conditions.ref_name.include = [
		"refs/tags/team-posts-attempt/**/*",
	];
	assert.equal(runtimeContext(env, (path) => pattern[path]).runId, 6);
	assert.equal(
		coversMarkers({
			...pattern["rulesets/4"],
			conditions: { ref_name: { include: ["refs/tags/*"], exclude: [] } },
		}),
		false,
	);
	for (const [path, mutate] of [
		[
			"actions/runs/6",
			(r) => {
				r.run_attempt = 2;
			},
		],
		[
			"branches/main",
			(r) => {
				r.commit.sha = "b".repeat(40);
			},
		],
		[
			"branches/main",
			(r) => {
				r.protected = false;
			},
		],
		[
			"actions/runs/1/artifacts",
			(r) => {
				r.artifacts[0].expired = true;
			},
		],
		[
			"actions/runs/1/artifacts",
			(r) => {
				r.artifacts[0].name = "pair-1-2";
			},
		],
		[
			"actions/workflows/rehearse.yml/runs?branch=main&event=workflow_dispatch&status=success&head_sha=" +
				sha +
				"&per_page=100",
			(r) => {
				r.workflow_runs = [];
			},
		],
		[
			"rulesets/4",
			(r) => {
				r.conditions.ref_name.include = [
					"refs/tags/team-posts-attempt/0.0.1/runtime",
				];
			},
		],
		[
			"rulesets/4",
			(r) => {
				r.bypass_actors = [{ actor_type: "RepositoryRole" }];
			},
		],
		[
			"rulesets/4",
			(r) => {
				r.rules.pop();
			},
		],
		[
			"environments/npm-release",
			(r) => {
				r.can_admins_bypass = true;
			},
		],
		[
			"environments/npm-release",
			(r) => {
				r.protection_rules.pop();
			},
		],
		[
			"environments/npm-release",
			(r) => {
				r.protection_rules.push({ type: "required_reviewers" });
			},
		],
		[
			"environments/npm-release",
			(r) => {
				r.protection_rules.push({ type: "wait_timer" });
			},
		],
		[
			"environments/npm-release/deployment-branch-policies",
			(r) => {
				r.branch_policies[0].name = "*";
			},
		],
	]) {
		const fixture = snapshots();
		mutate(fixture[path]);
		assert.throws(
			() => runtimeContext(env, (key) => fixture[key]),
			undefined,
			path,
		);
	}
});

test("the publish unpacker accepts only this version's three files", async () => {
	const { execFileSync } = await import("node:child_process");
	const { mkdtempSync } = await import("node:fs");
	const { tmpdir } = await import("node:os");
	const { join } = await import("node:path");
	const { createHash } = await import("node:crypto");
	const dir = mkdtempSync(join(tmpdir(), "unpack-"));
	const zip = (files) => {
		const path = join(dir, files.join("+").replace(/\//g, "_") + ".zip");
		execFileSync("python3", [
			"-I",
			"-c",
			"import sys, zipfile\nwith zipfile.ZipFile(sys.argv[1], 'w') as z:\n    for n in sys.argv[2:]: z.writestr(n, b'x')",
			path,
			...files,
		]);
		return [
			path,
			createHash("sha256").update(readFileSync(path)).digest("hex"),
		];
	};
	const unpack = ([path, sum], out) =>
		execFileSync(
			"python3",
			[
				"-I",
				"scripts/release/unpack-publish-pair.py",
				path,
				sum,
				join(dir, out),
			],
			{ stdio: "pipe" },
		);
	const pair = (v) => [
		"manifest.json",
		`takazudo-zudo-team-posts-${v}.tgz`,
		`create-zudo-team-posts-${v}.tgz`,
	];
	assert.doesNotThrow(() => unpack(zip(pair(version)), "ok"));
	assert.throws(() => unpack(zip(pair("99.0.0")), "other"));
});
