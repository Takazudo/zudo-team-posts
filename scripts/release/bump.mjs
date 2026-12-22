import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { releaseVersion } from "./pack.mjs";

const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const runtimeDir = "packages/zudo-team-posts/";
const initializerDir = "packages/create-zudo-team-posts/";
// Every reviewed file that names the current version.
export const versioned = [
	runtimeDir + "package.json",
	runtimeDir + "README.md",
	initializerDir + "package.json",
	initializerDir + "README.md",
	initializerDir + "template/v1/package.json.in",
];
export const changelogs = [
	runtimeDir + "CHANGELOG.md",
	initializerDir + "CHANGELOG.md",
];

export function nextVersion(current, request = "patch") {
	const parts = current.match(semver).slice(1).map(Number);
	const mode = ["major", "minor", "patch"].indexOf(request);
	if (mode >= 0)
		return parts
			.map((n, i) => (i < mode ? n : i === mode ? n + 1 : 0))
			.join(".");
	const target = request.match(semver)?.slice(1).map(Number);
	assert.ok(target, "Use major, minor, patch or a plain MAJOR.MINOR.PATCH");
	const i = target.findIndex((n, j) => n !== parts[j]);
	assert.ok(i >= 0 && target[i] > parts[i], request + " is not newer");
	return request;
}

export function bumpText(text, current, next) {
	const updated = text.replaceAll(current, next);
	assert.notEqual(updated, text, "Current version not found");
	return updated;
}

export function changelogText(text, next) {
	const heading = "# " + next + "\n";
	return text.startsWith("# Unreleased\n")
		? text.replace("# Unreleased\n", heading)
		: heading + "\nTODO: release notes\n\n" + text;
}

if (import.meta.main) {
	const current = releaseVersion();
	const next = nextVersion(current, process.argv[2]);
	const edits = [
		...versioned.map((path) => [
			path,
			bumpText(readFileSync(path, "utf8"), current, next),
		]),
		...changelogs.map((path) => [
			path,
			changelogText(readFileSync(path, "utf8"), next),
		]),
	];
	for (const [path, text] of edits) writeFileSync(path, text);
	console.log(next);
}
