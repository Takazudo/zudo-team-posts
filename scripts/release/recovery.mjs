import assert from "node:assert/strict";
import { verifyBytes } from "./pack.mjs";

// Recovery simulation only. A matching archive cannot establish publisher identity.
export async function registryState(pack, request) {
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
	return "matching-bytes";
}
export function nextPhase(phase, runtime, cli) {
	if (runtime === "absent" && cli === "absent" && phase === "runtime") return 0;
	if (
		runtime === "matching-bytes" &&
		cli === "absent" &&
		phase === "initializer"
	)
		return 1;
	throw Error(
		"Unexpected registry state. Verify both versions before resuming.",
	);
}
