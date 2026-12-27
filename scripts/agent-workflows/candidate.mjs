import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const branch = "release/team-posts-pair";
const ref = `refs/heads/${branch}`;

// The adapter is scoped to one verified repository. create must be atomic
// and return false only for an existing ref. Propagate all other errors.
export async function prepareCandidate({ authorized, remote, cwd }) {
	assert.equal(authorized, true, "Owner request required");
	const git = (...args) =>
		execFileSync("git", args, {
			cwd,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		}).trim();
	assert.equal(git("status", "--porcelain"), "", "Use a clean checkout");
	const existing = await remote.read(ref);
	if (existing) return { role: "observer", ref, tip: existing };
	const base = await remote.read("refs/heads/main");
	const frozen = await remote.read("refs/heads/develop");
	for (const sha of [base, frozen]) {
		assert.match(sha, /^[0-9a-f]{40}$/);
		assert.equal(git("rev-parse", "--verify", `${sha}^{commit}`), sha);
	}
	assert.equal(git("rev-parse", "HEAD"), base, "Start at current main");
	const created = await remote.create(ref, base);
	if (created === false) {
		const tip = await remote.read(ref);
		assert(tip, "Claim disappeared");
		return { role: "observer", ref, tip };
	}
	assert.equal(created, true, "Unknown claim result");
	assert.equal(await remote.read(ref), base, "Claim changed");
	assert.equal(await remote.read("refs/heads/main"), base, "Main moved");
	git("switch", "-c", branch, base);
	git("merge", "--no-ff", "--no-edit", frozen);
	const head = git("rev-parse", "HEAD");
	git("merge-base", "--is-ancestor", frozen, head);
	return { role: "writer", ref, base, frozen, head };
}
