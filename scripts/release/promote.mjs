import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { api, checkManifest, gate, repo } from "./gate.mjs";
import { names, verifyBytes } from "./pack.mjs";

export function checkSource(env, query = api) {
	for (const field of ["ARTIFACT_ID", "CANDIDATE_RUN", "CANDIDATE_ATTEMPT"])
		assert.match(env[field], /^[1-9]\d*$/);
	assert.match(env.MANIFEST_SHA256, /^[a-f0-9]{64}$/);
	assert.match(env.ARCHIVE_SHA256, /^[a-f0-9]{64}$/);
	const run = query("actions/runs/" + env.CANDIDATE_RUN);
	assert.equal(run.repository.full_name, repo);
	assert.equal(run.path, ".github/workflows/rehearse.yml");
	assert.equal(run.event, "workflow_dispatch");
	assert.equal(run.head_branch, "main");
	assert.equal(run.head_sha, env.EXPECTED_SHA);
	assert.equal(run.run_attempt, Number(env.CANDIDATE_ATTEMPT));
	assert.equal(run.status, "completed");
	assert.equal(run.conclusion, "success");
	const artifact = query("actions/artifacts/" + env.ARTIFACT_ID);
	assert.equal(artifact.workflow_run.id, run.id);
	assert.equal(artifact.workflow_run.head_sha, env.EXPECTED_SHA);
	assert.equal(artifact.name, "pair-" + run.id + "-" + run.run_attempt);
	assert.equal(artifact.digest, "sha256:" + env.ARCHIVE_SHA256);
	assert.equal(artifact.expired, false);
	assert.ok(Date.parse(artifact.expires_at) > Date.now());
}
export async function registryState(pack, request = fetch) {
	const base = "https://registry.npmjs.org/";
	const response = await request(base + pack.name.replace("/", "%2f"), {
		redirect: "error",
	});
	if (response.status === 404) return "absent";
	assert.equal(response.status, 200);
	const record = await response.json();
	assert.equal(record.name, pack.name);
	const version = record.versions[pack.version];
	// The first pair must never take over an occupied name.
	assert.equal(version?.name, pack.name);
	assert.equal(version.version, pack.version);
	assert.equal(record["dist-tags"].latest, pack.version);
	assert.equal(version.dist.integrity, pack.integrity);
	assert.ok(version.dist.attestations?.provenance);
	const expected =
		base +
		pack.name +
		"/-/" +
		pack.name.split("/").at(-1) +
		"-" +
		pack.version +
		".tgz";
	assert.equal(version.dist.tarball, expected);
	const tar = await request(expected, { redirect: "error" });
	assert.equal(tar.status, 200);
	verifyBytes(Buffer.from(await tar.arrayBuffer()), pack);
	return "verified";
}
export function nextPhase(phase, runtime, cli) {
	if (runtime === "absent" && cli === "absent" && phase === "runtime") return 0;
	if (runtime === "verified" && cli === "absent" && phase === "initializer")
		return 1;
	throw Error(
		"Unexpected registry state. Verify both versions before resuming.",
	);
}
if (import.meta.main) {
	const env = process.env;
	const foundation = gate(env);
	checkSource(env);
	for (const name of names) {
		const metadata = JSON.parse(
			readFileSync("packages/" + name.split("/").at(-1) + "/package.json"),
		);
		assert.ok(
			metadata.license && metadata.license !== "UNLICENSED",
			"Distribution license pending owner review",
		);
	}
	if (process.argv[2] === "publish") {
		const dir = "dist/candidate";
		const { packages: pair } = checkManifest(dir, env, foundation);
		assert.ok(
			env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN,
		);
		assert.ok(
			!env.NPM_TOKEN && !env.NODE_AUTH_TOKEN && !env.npm_config__authToken,
		);
		assert.equal(
			env.APPROVAL,
			[
				env.PHASE,
				env.EXPECTED_SHA,
				env.CANDIDATE_RUN,
				env.CANDIDATE_ATTEMPT,
				env.ARTIFACT_ID,
				env.ARCHIVE_SHA256,
				env.MANIFEST_SHA256,
			].join(":"),
		);
		for (const [index, p] of pair.entries()) {
			const tag = (index ? "initializer-v" : "runtime-v") + p.version;
			const ref = api("git/ref/tags/" + tag);
			assert.equal(ref.object.type, "commit");
			assert.equal(ref.object.sha, env.EXPECTED_SHA);
			assert.ok(p.manifest.license && p.manifest.license !== "UNLICENSED");
		}
		const selected = nextPhase(
			env.PHASE,
			await registryState(pair[0]),
			await registryState(pair[1]),
		);
		const pack = pair[selected];
		checkSource(env);
		assert.equal(gate(env), foundation);
		const home = mkdtempSync(env.RUNNER_TEMP + "/publish-");
		const clean = {
			PATH: env.PATH,
			HOME: home,
			NPM_CONFIG_USERCONFIG: "/dev/null",
			NPM_CONFIG_GLOBALCONFIG: home + "/global.npmrc",
			...Object.fromEntries(
				Object.entries(env).filter(
					([key]) =>
						/^(GITHUB_|ACTIONS_ID_TOKEN_REQUEST_|RUNNER_ENVIRONMENT$|CI$)/.test(
							key,
						) && key !== "GITHUB_TOKEN",
				),
			),
		};
		execFileSync(
			"npm",
			[
				"publish",
				process.cwd() + "/" + dir + "/" + pack.filename,
				"--access=public",
				"--tag=latest",
				"--ignore-scripts",
				"--provenance",
				"--registry=https://registry.npmjs.org/",
			],
			{ env: clean, cwd: home, stdio: "inherit" },
		);
		assert.equal(await registryState(pack), "verified");
	}
}
