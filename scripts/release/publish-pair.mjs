import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { api, evidence, owner, repo, repositoryId, source } from "./gate.mjs";
import { digest, verifyBytes, version } from "./pack.mjs";

export const workflow = ".github/workflows/publish-team-posts.yml";
export { version };
const phaseNames = ["runtime", "initializer"];
const hex = /^[a-f0-9]{64}$/;
const registry = "https://registry.npmjs.org/";
const slsa = "https://slsa.dev/provenance/v1";

const semver = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const reservation = /^0\.0\.0-[a-z0-9-]+$/;
const markerName =
	/^refs\/tags\/team-posts-attempt\/(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\/(?:runtime|initializer)$/;
const older = (a, b) => {
	const [x, y] = [a, b].map((v) => v.match(semver).slice(1).map(Number));
	const i = x.findIndex((n, j) => n !== y[j]);
	return i >= 0 && x[i] < y[i];
};

const natural = (s) => {
	assert.match(s, /^[1-9][0-9]*$/);
	assert.ok(Number.isSafeInteger(Number(s)));
	return Number(s);
};

export const marker = (phase, v = version) =>
	"team-posts-attempt/" + v + "/" + phase;
// GitHub's ruleset matcher needs `/**/*` to reach `<version>/<phase>` tags;
// the bare `/**` form is accepted too.
const markerPatterns = [
	"refs/tags/team-posts-attempt/**/*",
	"refs/tags/team-posts-attempt/**",
];

// Everything a publish needs is derived in CI from the dispatch itself: the
// dispatched main commit, the owner's successful rehearsal of that exact
// commit, its artifact, and the protected controls. No repository variable,
// receipt or operator ledger is read.
export function runtimeContext(env, request = api) {
	const sha = env.GITHUB_SHA;
	assert.match(sha ?? "", /^[a-f0-9]{40}$/);
	dispatchEnv(env, sha);
	const runId = currentRun(env, sha, request);
	releaseControls(request);
	const head = mainContains(sha, request);
	const run = env.TEAM_POSTS_REHEARSAL
		? natural(env.TEAM_POSTS_REHEARSAL)
		: latestRehearsal(sha, request);
	const rehearsal = source(sha, run, request, true, head);
	const artifact = rehearsalArtifact(rehearsal.run, request);
	return {
		c: { sha, version, rehearsal: rehearsal.run, archive: artifact.archive },
		runId,
		rehearsal,
		artifact: artifact.id,
	};
}

// The dispatched commit must still be on protected main. Main may move on
// during the run without stranding a half-published pair.
export function mainContains(sha, request = api) {
	const main = request("branches/main");
	assert.equal(main.protected, true);
	const head = main.commit.sha;
	if (head !== sha) {
		const diff = request("compare/" + sha + "..." + head);
		assert.equal(diff.status, "ahead", "Dispatched commit left main");
		assert.equal(diff.merge_base_commit.sha, sha);
	}
	return head;
}

export function latestRehearsal(sha, request = api) {
	const runs = request(
		"actions/workflows/rehearse.yml/runs?branch=main&event=workflow_dispatch&status=success&head_sha=" +
			sha +
			"&per_page=100",
	).workflow_runs.filter(
		(r) =>
			r.head_sha === sha &&
			r.run_attempt === 1 &&
			r.conclusion === "success" &&
			r.actor.id === owner.id &&
			r.triggering_actor.id === owner.id,
	);
	assert.ok(
		runs.length > 0,
		"Dispatch Rehearse candidate pair on this exact main commit first",
	);
	return Math.max(...runs.map((r) => r.id));
}

export function rehearsalArtifact(run, request = api) {
	const [artifact, ...rest] = request(
		"actions/runs/" + run + "/artifacts",
	).artifacts.filter((a) => a.name === "pair-" + run + "-1");
	assert.ok(artifact, "Rehearsal has no pair artifact");
	assert.equal(rest.length, 0);
	assert.equal(artifact.expired, false);
	assert.ok(Date.parse(artifact.expires_at) > Date.now());
	const archive = artifact.digest.replace(/^sha256:/, "");
	assert.match(archive, hex);
	assert.equal(artifact.digest, "sha256:" + archive);
	return { id: artifact.id, archive };
}

export function dispatchEnv(env, sha) {
	assert.equal(env.GITHUB_REPOSITORY, repo);
	assert.equal(env.GITHUB_REPOSITORY_ID, String(repositoryId));
	assert.equal(env.GITHUB_REF, "refs/heads/main");
	assert.equal(env.GITHUB_REF_PROTECTED, "true");
	assert.equal(
		env.GITHUB_WORKFLOW_REF,
		repo + "/" + workflow + "@refs/heads/main",
	);
	assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
	assert.equal(env.GITHUB_WORKFLOW_SHA, sha);
	assert.equal(env.GITHUB_SHA, sha);
	assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
	assert.equal(env.GITHUB_ACTOR_ID, String(owner.id));
	assert.equal(env.GITHUB_ACTOR, owner.login);
	assert.equal(env.GITHUB_TRIGGERING_ACTOR, owner.login);
}

export function currentRun(env, sha, request = api) {
	const runId = natural(env.GITHUB_RUN_ID);
	const run = request("actions/runs/" + runId);
	assert.equal(run.id, runId);
	assert.equal(run.repository.id, repositoryId);
	assert.equal(run.head_repository.id, repositoryId);
	assert.equal(run.path, workflow);
	assert.equal(run.run_attempt, 1);
	assert.equal(run.event, "workflow_dispatch");
	assert.equal(run.head_branch, "main");
	assert.equal(run.head_sha, sha);
	assert.equal(run.status, "in_progress");
	for (const actor of [run.actor, run.triggering_actor]) {
		assert.equal(actor.id, owner.id);
		assert.equal(actor.login, owner.login);
	}
	return runId;
}

// A tag ruleset must protect both attempt markers of this version from update
// and deletion, either by exact name or by the marker namespace pattern.
export function coversMarkers(rule) {
	if (rule.target !== "tag" || rule.enforcement !== "active") return false;
	const include = rule.conditions?.ref_name?.include ?? [];
	if (new Set(include).size !== include.length) return false;
	if (!include.every((n) => markerPatterns.includes(n) || markerName.test(n)))
		return false;
	if (
		!include.some((n) => markerPatterns.includes(n)) &&
		!phaseNames.every((p) => include.includes("refs/tags/" + marker(p)))
	)
		return false;
	if ((rule.conditions.ref_name.exclude ?? []).length !== 0) return false;
	const types = rule.rules.map((r) => r.type);
	if (!types.includes("update") || !types.includes("deletion")) return false;
	// The read-only workflow token may omit bypass actors; when present they
	// must be empty.
	return (
		!Object.hasOwn(rule, "bypass_actors") || rule.bypass_actors.length === 0
	);
}

export function releaseControls(request = api) {
	const tagRules = request("rulesets?per_page=100").filter(
		(r) => r.target === "tag" && r.enforcement === "active",
	);
	assert.ok(
		tagRules.some((r) => coversMarkers(request("rulesets/" + r.id))),
		"No active tag ruleset protects this version's attempt markers",
	);
	const deployment = request("environments/npm-release");
	assert.equal(deployment.name, "npm-release");
	assert.deepEqual(deployment.deployment_branch_policy, {
		protected_branches: false,
		custom_branch_policies: true,
	});
	if (Object.hasOwn(deployment, "can_admins_bypass"))
		assert.equal(deployment.can_admins_bypass, false);
	// The exact owner dispatch is the publication decision. Keep the
	// trusted environment, but fail closed on unexpected protection rules.
	assert.deepEqual(
		deployment.protection_rules.map((r) => r.type),
		["branch_policy"],
	);
	const branch = request("environments/npm-release/deployment-branch-policies");
	assert.equal(branch.total_count, 1);
	assert.equal(branch.branch_policies.length, 1);
	assert.equal(branch.branch_policies[0].name, "main");
	assert.equal(branch.branch_policies[0].type, "branch");
}

export function ref(phase, request = api) {
	const name = "refs/tags/" + marker(phase);
	const matches = request("git/matching-refs/tags/" + marker(phase)).filter(
		(r) => r.ref === name,
	);
	assert.ok(matches.length <= 1);
	return matches[0];
}

export function body(phase, context, prior) {
	return JSON.stringify({
		phase,
		run: context.runId,
		attempt: 1,
		sha: context.c.sha,
		version: context.c.version,
		rehearsal: context.c.rehearsal,
		archive: context.c.archive,
		previous: prior,
	});
}

// Returns the predecessor recorded when the marker was claimed.
export function requireMarker(phase, context, request = api) {
	const at = ref(phase, request);
	assert.ok(at, "Missing attempt marker for " + phase);
	assert.equal(at.object.type, "tag");
	const tag = request("git/tags/" + at.object.sha);
	assert.equal(tag.tag, marker(phase));
	assert.equal(tag.object.type, "commit");
	assert.equal(tag.object.sha, context.c.sha);
	const { previous: prior } = JSON.parse(tag.message);
	assert.deepEqual(Object.keys(prior).sort(), ["integrity", "version"]);
	assert.equal(tag.message, body(phase, context, prior));
	return prior;
}

function post(path, input) {
	return JSON.parse(
		execFileSync(
			"gh",
			[
				"api",
				"--hostname",
				"github.com",
				"--method",
				"POST",
				"repos/" + repo + "/" + path,
				"--input",
				"-",
			],
			{ input: JSON.stringify(input), encoding: "utf8" },
		),
	);
}

const pkgPath = (name) => name.replace("/", "%2f");
const tarball = (name) =>
	registry + name + "/-/" + name.split("/").at(-1) + "-" + version + ".tgz";
const attest = (name) =>
	registry + "-/npm/v1/attestations/" + pkgPath(name) + "@" + version;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The bytes behind a public address. Nothing means "not yet": the registry
// doesn't know it, is in trouble or doesn't answer. That is worth another look.
async function read(url) {
	try {
		const response = await fetch(url, {
			redirect: "error",
			cache: "no-store",
			signal: AbortSignal.timeout(20000),
		});
		const { status } = response;
		if (status === 200) return Buffer.from(await response.arrayBuffer());
		console.log(url, status);
		assert.ok([404, 408, 429].includes(status) || status >= 500, status + "");
	} catch (error) {
		if (error instanceof assert.AssertionError) throw error;
		console.log(url, error.cause?.message ?? error.message);
	}
}

export function assertPrevious(record, name, entry, target = version) {
	assert.equal(record.name, name);
	if (reservation.test(entry.version)) {
		const registryVersions = Object.keys(record.versions);
		const stage = "0.0.0-stage";
		if (
			entry.version === "0.0.0-reserved" &&
			Object.hasOwn(record.versions, stage)
		) {
			assert.deepEqual(registryVersions.sort(), [entry.version, stage]);
			const stub = record.versions[stage];
			assert.equal(stub.name, name);
			assert.equal(stub.version, stage);
			assert.equal(
				stub.description,
				"Temporary package placeholder for staged publishing",
			);
			assert.equal(
				stub.dist.tarball,
				registry + name + "/-/" + name.split("/").at(-1) + "-" + stage + ".tgz",
			);
			assert.equal(stub.dist.fileCount, 2);
			assert.match(stub.dist.integrity, /^sha512-[a-zA-Z0-9+/]{86}==$/);
			assert.ok(!Object.values(record["dist-tags"]).includes(stage));
			const stagedAt = Date.parse(record.time?.[stage]);
			const reservedAt = Date.parse(record.time?.[entry.version]);
			assert.ok(
				stagedAt < reservedAt,
				"npm marker must predate the reservation",
			);
		} else {
			assert.deepEqual(registryVersions, [entry.version]);
		}
	}
	assert.ok(!Object.hasOwn(record.versions, target), "Version is taken");
	assert.ok(
		Object.keys(record.versions).every(
			(v) =>
				v === entry.version ||
				reservation.test(v) ||
				(semver.test(v) && older(v, target)),
		),
		"Registry holds an unexpected or newer version",
	);
	assert.equal(record["dist-tags"].latest, entry.version);
	const item = record.versions[entry.version];
	assert.equal(item.name, name);
	assert.equal(item.version, entry.version);
	assert.equal(item.dist.integrity, entry.integrity);
	assert.ok(
		record.maintainers.some(
			({ name: maintainer }) => maintainer === "takazudo",
		),
	);
}

async function packument(name) {
	for (const pause of [0, 5000, 15000, 30000]) {
		await wait(pause);
		const record = await read(registry + pkgPath(name));
		if (record) return JSON.parse(record);
	}
	throw new Error("Expected an existing npm package");
}

// The predecessor is whatever npm currently serves as latest, provided it is
// an older release or the reviewed reservation.
export function latestEntry(record, name) {
	const latest = record["dist-tags"].latest;
	const entry = {
		version: latest,
		integrity: record.versions[latest]?.dist?.integrity,
	};
	assert.ok(
		reservation.test(entry.version) ||
			(semver.test(entry.version) && older(entry.version, version)),
		"npm latest must be an older release or the reservation",
	);
	assert.match(entry.integrity ?? "", /^sha512-[a-zA-Z0-9+/]{86}==$/);
	assertPrevious(record, name, entry);
	return entry;
}

export async function previous(name, entry) {
	assertPrevious(await packument(name), name, entry);
}

export function proofClaims(name, sha, run, archive) {
	const source = "https://github.com/" + repo;
	const ref = "refs/heads/main";
	const issuer = source + "/" + workflow + "@" + ref;
	const invocation = source + "/actions/runs/" + run + "/attempts/1";
	return {
		statement: {
			_type: "https://in-toto.io/Statement/v1",
			predicateType: slsa,
			subject: [
				{
					name: "pkg:npm/" + name.replace(/^@/, "%40") + "@" + version,
					digest: { sha512: archive },
				},
			],
			predicate: {
				buildDefinition: {
					buildType:
						"https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
					externalParameters: {
						workflow: { ref, repository: source, path: workflow },
					},
					internalParameters: {
						github: {
							event_name: "workflow_dispatch",
							repository_id: String(repositoryId),
							repository_owner_id: String(owner.id),
						},
					},
					resolvedDependencies: [
						{ uri: "git+" + source + "@" + ref, digest: { gitCommit: sha } },
					],
				},
				runDetails: {
					builder: { id: "https://github.com/actions/runner/github-hosted" },
					metadata: { invocationId: invocation },
				},
			},
		},
		extensions: {
			9: issuer,
			10: sha,
			11: "github-hosted",
			12: source,
			13: sha,
			14: ref,
			15: String(repositoryId),
			17: String(owner.id),
			18: issuer,
			19: sha,
			20: "workflow_dispatch",
			21: invocation,
			22: "public",
		},
	};
}

export async function readback(
	pack,
	context,
	prior,
	output,
	recheck = () => runtimeContext(process.env),
	pause = 30000,
) {
	const name = pack.name;
	// Only public read retries, never writes. Registry metadata/tarball can lag
	// a successful submission for over ten minutes on an initial live publish.
	for (let round = 0; round < 32; round++) {
		if (round) await wait(pause);
		recheck();
		const meta = await read(registry + pkgPath(name));
		if (!meta) continue;
		const record = JSON.parse(meta);
		assert.equal(record.name, name);
		const item = record.versions[version];
		if (!item) continue;
		if (
			record["dist-tags"].latest !== version &&
			record["dist-tags"].latest === prior.version
		)
			continue;
		assert.equal(record["dist-tags"].latest, version);
		assert.equal(item.name, name);
		assert.equal(item.version, version);
		assert.equal(item.stub ?? false, false);
		assert.deepEqual(item.repository, pack.manifest.repository);
		assert.equal(item.dist.tarball, tarball(name));
		assert.equal(item.dist.integrity, pack.integrity);
		assert.equal(item.dist.attestations?.url, attest(name));
		assert.equal(item.dist.attestations?.provenance?.predicateType, slsa);

		const [bytes, proof] = await Promise.all([
			read(tarball(name)),
			read(attest(name)),
		]);
		if (!bytes || !proof) continue;
		verifyBytes(bytes, pack);
		assert.equal(item.dist.shasum, digest(bytes, "sha1"));
		const [{ bundle }, ...other] = JSON.parse(proof).attestations.filter(
			(a) => a.predicateType === slsa,
		);
		assert.equal(other.length, 0);
		const { statement, extensions } = proofClaims(
			name,
			context.c.sha,
			context.runId,
			digest(bytes, "sha512"),
		);
		assert.equal(
			bundle.dsseEnvelope.payloadType,
			"application/vnd.in-toto+json",
		);
		assert.deepEqual(
			JSON.parse(Buffer.from(bundle.dsseEnvelope.payload, "base64")),
			statement,
		);
		const npm = createRequire(realpathSync(process.env.PINNED_NPM));
		assert.equal(npm("../package.json").version, "11.9.0");
		await npm("sigstore").verify(bundle, {
			tufCachePath: resolve(process.env.RUNNER_TEMP, "sigstore-cache"),
			certificateIdentityURI: extensions[9],
			certificateIssuer: "https://token.actions.githubusercontent.com",
			ctLogThreshold: 1,
			tlogThreshold: 1,
		});
		const cert = npm("@sigstore/core").X509Certificate.parse(
			Buffer.from(bundle.verificationMaterial.certificate.rawBytes, "base64"),
		);
		for (const [id, value] of Object.entries(extensions)) {
			const raw = Buffer.from(value);
			const length =
				raw.length < 128
					? Buffer.from([raw.length])
					: Buffer.from([0x81, raw.length]);
			assert.deepEqual(
				cert.extension("1.3.6.1.4.1.57264.1." + id).value,
				Buffer.concat([Buffer.from([12]), length, raw]),
			);
		}
		writeFileSync(output, bytes, { flag: "wx" });
		return;
	}
	throw new Error(
		"Registry readback could not establish publication; do not republish.",
	);
}

if (import.meta.main) {
	const [action, phase, candidate, arg] = process.argv.slice(2);
	const context = runtimeContext(process.env);
	if (action === "locate") {
		appendFileSync(
			process.env.GITHUB_OUTPUT,
			`artifact=${context.artifact}\narchive=${context.c.archive}\nversion=${context.c.version}\nrehearsal=${context.c.rehearsal}\n`,
		);
	} else {
		const idx = phaseNames.indexOf(phase);
		assert.ok(idx >= 0);
		const artifactId = natural(process.env.CANDIDATE_ARTIFACT);
		assert.equal(artifactId, context.artifact);
		evidence(
			context.rehearsal,
			artifactId,
			context.c.archive,
			digest(readFileSync(resolve(candidate, "manifest.json"))),
			candidate,
		);
		const packs = JSON.parse(
			readFileSync(resolve(candidate, "manifest.json")),
		).packages;
		const pack = packs[idx];
		if (action === "claim") {
			assert.equal(
				ref(phase),
				undefined,
				"Existing or uncertain attempt: reconcile; no retry",
			);
			if (idx === 1) requireMarker("runtime", context);
			const prior = latestEntry(await packument(pack.name), pack.name);
			assert.deepEqual(runtimeContext(process.env), context);
			const newTag = post("git/tags", {
				tag: marker(phase),
				message: body(phase, context, prior),
				object: context.c.sha,
				type: "commit",
			});
			post("git/refs", { ref: "refs/tags/" + marker(phase), sha: newTag.sha });
			requireMarker(phase, context);
		} else if (action === "submit") {
			const prior = requireMarker(phase, context);
			await previous(pack.name, prior);
			if (idx === 1) requireMarker("runtime", context);
			assert.deepEqual(runtimeContext(process.env), context);
			appendFileSync(
				process.env.GITHUB_OUTPUT,
				"archive=" + pack.filename + "\n",
			);
		} else {
			assert.equal(action, "verify");
			const prior = requireMarker(phase, context);
			await readback(pack, context, prior, arg);
		}
	}
}
