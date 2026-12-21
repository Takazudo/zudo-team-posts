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
import { digest, names, verifyBytes, version } from "./pack.mjs";
import { checkOwner } from "./review.mjs";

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

export function config(input, expected = version) {
	assert.equal(typeof input, "string");
	const result = JSON.parse(input);
	assert.deepEqual(Object.keys(result).sort(), [
		"acceptance",
		"approval",
		"archive",
		"environment",
		"manifest",
		"previous",
		"receipt",
		"rehearsal",
		"ruleUpdated",
		"sha",
		"tagRule",
		"version",
	]);
	assert.equal(
		result.version,
		expected,
		"Release setup must name the version in the reviewed package.json",
	);
	assert.match(result.sha, /^[a-f0-9]{40}$/);
	for (const k of ["archive", "manifest", "receipt"])
		assert.match(result[k], hex);
	for (const k of [
		"acceptance",
		"approval",
		"environment",
		"rehearsal",
		"tagRule",
	]) {
		assert.ok(Number.isSafeInteger(result[k]) && result[k] > 0, k);
	}
	assert.match(
		result.ruleUpdated,
		/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/,
	);
	assert.ok(Number.isFinite(Date.parse(result.ruleUpdated)));
	assert.ok(Array.isArray(result.previous));
	assert.equal(result.previous.length, 2);
	for (const item of result.previous) {
		assert.deepEqual(Object.keys(item).sort(), ["integrity", "version"]);
		assert.ok(
			reservation.test(item.version) ||
				(semver.test(item.version) && older(item.version, expected)),
			"previous must be the reviewed reservation or an older release",
		);
		assert.match(item.integrity, /^sha512-[a-zA-Z0-9+/]{86}==$/);
	}
	return result;
}

export const marker = (phase, v = version) =>
	"team-posts-attempt/" + v + "/" + phase;
export function runtimeContext(env, request = api) {
	const c = config(env.TEAM_POSTS_RELEASE);
	dispatchEnv(env, c.sha);
	const runId = currentRun(env, c.sha, request);
	releaseControls(c, request);
	const rehearsal = source(c.sha, c.rehearsal, request, true);
	return { c, runId, rehearsal };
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

// The tag rule, deployment environment, #12 acceptance and #14 approval of
// one reviewed release setup.
export function releaseControls(c, request = api) {
	const rule = request("rulesets/" + c.tagRule);
	assert.equal(rule.id, c.tagRule);
	assert.equal(rule.target, "tag");
	assert.equal(rule.updated_at, c.ruleUpdated);
	assert.equal(rule.enforcement, "active");
	// One ruleset may keep protecting earlier versions' markers, but it must
	// name exact marker tags only and include both markers of this version.
	const include = rule.conditions.ref_name.include;
	assert.equal(new Set(include).size, include.length);
	for (const name of include) assert.match(name, markerName);
	for (const p of phaseNames)
		assert.ok(include.includes("refs/tags/" + marker(p)));
	assert.deepEqual(rule.conditions.ref_name.exclude, []);
	assert.deepEqual(rule.rules.map((r) => r.type).sort(), [
		"deletion",
		"update",
	]);
	// An authenticated operator must additionally check no bypass actors when
	// the read-only workflow token omits that field.
	if (Object.hasOwn(rule, "bypass_actors"))
		assert.deepEqual(rule.bypass_actors, []);
	const deployment = request("environments/npm-release");
	assert.equal(deployment.id, c.environment);
	assert.equal(deployment.name, "npm-release");
	assert.deepEqual(deployment.deployment_branch_policy, {
		protected_branches: false,
		custom_branch_policies: true,
	});
	if (Object.hasOwn(deployment, "can_admins_bypass"))
		assert.equal(deployment.can_admins_bypass, false);
	assert.deepEqual(deployment.protection_rules.map((r) => r.type).sort(), [
		"branch_policy",
		"required_reviewers",
	]);
	const reviewer = deployment.protection_rules.find(
		(r) => r.type === "required_reviewers",
	);
	assert.equal(reviewer.prevent_self_review, false);
	assert.equal(reviewer.reviewers.length, 1);
	assert.equal(reviewer.reviewers[0].type, "User");
	assert.equal(reviewer.reviewers[0].reviewer.id, owner.id);
	const branch = request("environments/npm-release/deployment-branch-policies");
	assert.equal(branch.total_count, 1);
	assert.equal(branch.branch_policies.length, 1);
	assert.equal(branch.branch_policies[0].name, "main");
	assert.equal(branch.branch_policies[0].type, "branch");
	checkOwner(
		`accept-rehearsal ${c.sha} ${c.rehearsal}.1 ${c.receipt}`,
		c.acceptance,
		request,
	);
	const approval = request("issues/comments/" + c.approval);
	assert.equal(approval.id, c.approval);
	assert.equal(
		approval.issue_url,
		"https://api.github.com/repos/" + repo + "/issues/14",
	);
	assert.equal(approval.user.type, "User");
	assert.equal(approval.user.id, owner.id);
	assert.equal(approval.user.login, owner.login);
	assert.equal(approval.author_association, "OWNER");
	assert.ok(Number.isFinite(Date.parse(approval.created_at)));
	assert.equal(approval.updated_at, approval.created_at);
	assert.equal(
		approval.body,
		`authorize-release ${c.sha} ${c.rehearsal}.1 ${c.receipt} ${c.archive} latest @takazudo/zudo-team-posts@${c.version} create-zudo-team-posts@${c.version}`,
	);
}

export function ref(phase, request = api) {
	const name = "refs/tags/" + marker(phase);
	const matches = request("git/matching-refs/tags/" + marker(phase)).filter(
		(r) => r.ref === name,
	);
	assert.ok(matches.length <= 1);
	return matches[0];
}

export function body(phase, context) {
	return JSON.stringify({
		phase,
		run: context.runId,
		attempt: 1,
		receipt: digest(Buffer.from(JSON.stringify(context.c))),
	});
}

export function requireMarker(phase, context, request = api) {
	const at = ref(phase, request);
	assert.equal(at.object.type, "tag");
	const tag = request("git/tags/" + at.object.sha);
	assert.equal(tag.tag, marker(phase));
	assert.equal(tag.object.type, "commit");
	assert.equal(tag.object.sha, context.c.sha);
	assert.equal(tag.message, body(phase, context));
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

async function request(url) {
	return fetch(url, {
		redirect: "error",
		cache: "no-store",
		signal: AbortSignal.timeout(20000),
	});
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

export async function previous(name, entry) {
	const response = await request(registry + pkgPath(name));
	assert.equal(
		response.status,
		200,
		"Expected the independently verified reservation or previous release",
	);
	assertPrevious(await response.json(), name, entry);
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
	output,
	recheck = () => runtimeContext(process.env),
) {
	const name = pack.name;
	// Only public read retries, never writes. Registry metadata/tarball can lag
	// a successful submission for over ten minutes on an initial live publish.
	const pauses = Array.from({ length: 32 }, (_, i) => (i === 0 ? 0 : 30000));
	for (const pause of pauses) {
		if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
		recheck();
		const meta = await request(registry + pkgPath(name));
		if (meta.status === 404) continue;
		assert.equal(meta.status, 200);
		const record = await meta.json();
		assert.equal(record.name, name);
		const item = record.versions[version];
		if (!item) continue;
		if (
			record["dist-tags"].latest !== version &&
			record["dist-tags"].latest ===
				context.c.previous[names.indexOf(name)].version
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

		const [t, p] = await Promise.all([
			request(tarball(name)),
			request(attest(name)),
		]);
		if ([t.status, p.status].includes(404)) continue;
		assert.equal(t.status, 200);
		assert.equal(p.status, 200);
		const bytes = Buffer.from(await t.arrayBuffer());
		verifyBytes(bytes, pack);
		assert.equal(item.dist.shasum, digest(bytes, "sha1"));
		const [{ bundle }, ...other] = (await p.json()).attestations.filter(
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
		const rs = api(`actions/runs/${context.rehearsal.run}/artifacts`).artifacts;
		const [artifact, ...rest] = rs.filter(
			(a) => a.name === `pair-${context.rehearsal.run}-1`,
		);
		assert.equal(rest.length, 0);
		assert.equal(artifact.expired, false);
		assert.equal(artifact.digest, "sha256:" + context.c.archive);
		assert.ok(Date.parse(artifact.expires_at) > Date.now());
		appendFileSync(
			process.env.GITHUB_OUTPUT,
			`artifact=${artifact.id}\narchive=${context.c.archive}\nversion=${context.c.version}\n`,
		);
	} else {
		const idx = phaseNames.indexOf(phase);
		assert.ok(idx >= 0);
		const artifactId = natural(process.env.CANDIDATE_ARTIFACT);
		evidence(
			context.rehearsal,
			artifactId,
			context.c.archive,
			context.c.manifest,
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
			await previous(pack.name, context.c.previous[idx]);
			if (idx === 1) requireMarker("runtime", context);
			assert.deepEqual(runtimeContext(process.env), context);
			const newTag = post("git/tags", {
				tag: marker(phase),
				message: body(phase, context),
				object: context.c.sha,
				type: "commit",
			});
			post("git/refs", { ref: "refs/tags/" + marker(phase), sha: newTag.sha });
			requireMarker(phase, context);
		} else if (action === "submit") {
			requireMarker(phase, context);
			await previous(pack.name, context.c.previous[idx]);
			if (idx === 1) requireMarker("runtime", context);
			assert.deepEqual(runtimeContext(process.env), context);
			appendFileSync(
				process.env.GITHUB_OUTPUT,
				"archive=" + pack.filename + "\n",
			);
		} else {
			assert.equal(action, "verify");
			requireMarker(phase, context);
			await readback(pack, context, arg);
		}
	}
}
