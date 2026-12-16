import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { api, evidence, owner, repo, repositoryId, source } from "./gate.mjs";
import { digest } from "./pack.mjs";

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
	assert.equal(protection.url, `https://api.github.com/repos/${repo}/${path}`);
	assert.equal(protection.enforce_admins.enabled, true);
	assert.equal(protection.allow_force_pushes.enabled, false);
	assert.equal(protection.allow_deletions.enabled, false);
	const status = protection.required_status_checks;
	assert.equal(status.strict, true);
	for (const context of ["foundation", "initializer", "pair"]) {
		assert.ok(
			status.contexts.includes(context) && Array.isArray(status.contexts),
		);
		assert.deepEqual(
			status.checks.filter((item) => item.context === context),
			[{ context, app_id: 15368 }],
		);
	}
	const rules = protection.required_pull_request_reviews;
	assert.ok(
		Number.isSafeInteger(rules.required_approving_review_count) &&
			rules.required_approving_review_count >= 0,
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

// Integrity checks only. The private ledger and human decision must be
// authenticated separately. Never synthesize either from the workflow.
export function reviewBody(
	record,
	receipt,
	cloudReport,
	moyaReport,
	ledgerHash,
) {
	assert.equal(record.phase, "rehearsal-only");
	assert.ok(Date.parse(record.expires) > Date.now());
	assert.ok(cloudReport.length && moyaReport.length);
	const cloud = digest(cloudReport);
	const moya = digest(moyaReport);
	assert.notEqual(cloud, moya);
	assert.equal(digest(receipt), ledgerHash);
	assert.deepEqual(JSON.parse(receipt), {
		decision: "accept-rehearsal",
		reviewer: "Moya",
		record,
		cloudReportSha256: cloud,
		moyaReportSha256: moya,
	});
	return [
		"accept-rehearsal",
		record.sha,
		`${record.run}.${record.attempt}`,
		ledgerHash,
	].join(" ");
}

export function checkOwner(body, id, request = api) {
	assert.ok(Number.isSafeInteger(id) && id > 0);
	const comment = request(`issues/comments/${id}`);
	assert.equal(comment.id, id);
	assert.equal(
		comment.issue_url,
		`https://api.github.com/repos/${repo}/issues/12`,
	);
	assert.equal(comment.user.type, "User");
	assert.equal(comment.user.login, owner.login);
	assert.equal(comment.user.id, owner.id);
	assert.equal(comment.author_association, "OWNER");
	assert.ok(Number.isFinite(Date.parse(comment.created_at)));
	assert.equal(comment.created_at, comment.updated_at);
	assert.equal(comment.body, body);
}

if (import.meta.main) {
	checkProtection();

	const [, , file, archive, dir, receipt, cloud, moya, ledgerHash, commentId] =
		process.argv;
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
	const body = reviewBody(
		current,
		readFileSync(receipt),
		readFileSync(cloud),
		readFileSync(moya),
		ledgerHash,
	);
	checkOwner(body, Number(commentId));
	console.log(
		"Rehearsal evidence and owner account record match. Confirm independent custody and owner intent separately. No release authority.",
	);
}
