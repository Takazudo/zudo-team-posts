import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { digest } from "./pack.mjs";
import { api, evidence, source, owner, repo, repositoryId } from "./gate.mjs";

// Only an independently reviewed policy change can enroll a reviewer.
// Never take this key, identity or a bypass flag from workflow inputs.
const enrolledReviewer = null;

export function checkProtection(request = api) {
	const repository = request("");
	assert.equal(
		repository.permissions?.pull,
		true,
		"Authenticated repository evidence required",
	);
	assert.equal(repository.id, repositoryId);
	assert.equal(repository.full_name, repo);
	assert.equal(repository.owner.type, "User");
	assert.equal(repository.owner.id, owner.id);
	assert.equal(repository.owner.login, owner.login);
	const path = "branches/main/protection";
	const protection = request(path);
	assert.equal(
		protection.url,
		"https://api.github.com/repos/" + repo + "/" + path,
	);
	assert.equal(protection.enforce_admins.enabled, true);
	const rules = protection.required_pull_request_reviews;
	assert.ok(
		Number.isSafeInteger(rules.required_approving_review_count) &&
			rules.required_approving_review_count > 0,
	);
	assert.equal(rules.dismiss_stale_reviews, true);
	// GitHub permits bypass actors only on organization-owned repositories.
	if (Object.hasOwn(rules, "bypass_pull_request_allowances"))
		assert.deepEqual(rules.bypass_pull_request_allowances, {
			users: [],
			teams: [],
			apps: [],
		});
}

export function checkReviewer(reviewer, request = api) {
	assert.ok(reviewer, "No independent rehearsal reviewer enrolled");
	assert.match(reviewer.login, /^[a-zA-Z0-9-]+$/);
	const access = request("collaborators/" + reviewer.login + "/permission");
	assert.equal(access.user.type, "User");
	assert.equal(access.user.login, reviewer.login);
	assert.equal(access.user.id, reviewer.id);
	assert.equal(access.user.permissions.admin, false);
	assert.ok(["read", "triage", "write"].includes(access.role_name));
	assert.ok(["read", "write"].includes(access.permission));
}

export function verifyReview(record, reviewer, signature) {
	assert.ok(reviewer, "No independent rehearsal reviewer enrolled");
	assert.equal(record.phase, "rehearsal-only");
	assert.ok(Number.isSafeInteger(reviewer.id) && reviewer.id > 0);
	assert.match(reviewer.login, /^[a-zA-Z0-9-]+$/);
	for (const actor of [record.actor, record.triggeringActor]) {
		assert.notEqual(reviewer.id, actor.id);
		assert.notEqual(reviewer.login.toLowerCase(), actor.login.toLowerCase());
	}
	const key = createPublicKey(reviewer.publicKey);
	assert.equal(key.asymmetricKeyType, "ed25519");
	const statement = JSON.stringify({
		decision: "accept-rehearsal",
		reviewer: { id: reviewer.id, login: reviewer.login },
		record,
	});
	assert.ok(
		verify(null, Buffer.from(statement), key, signature),
		"Missing or invalid independent signature",
	);
}
if (import.meta.main) {
	assert.ok(enrolledReviewer, "No independent rehearsal reviewer enrolled");
	checkProtection();
	checkReviewer(enrolledReviewer);
	const [, , file, archive, dir, signature] = process.argv;
	const claimed = JSON.parse(readFileSync(file));
	const context = source(claimed.sha, claimed.run, api, true);
	const current = evidence(
		context,
		claimed.artifactId,
		claimed.archiveHash,
		claimed.manifestHash,
		dir,
	);
	assert.deepEqual(claimed, current);
	assert.equal(digest(readFileSync(archive)), current.archiveHash);
	verifyReview(current, enrolledReviewer, readFileSync(signature));
	console.log("Independent rehearsal signature matches. No release authority.");
}
