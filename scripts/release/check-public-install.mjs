import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { digest, names } from "./pack.mjs";

const [name, archive] = process.argv.slice(2);
assert.ok(names.includes(name));
const id = "node_modules/" + name;
const version = "0.2.0";
const record = JSON.parse(readFileSync("package-lock.json")).packages[id];
assert.equal(record.version, version);
assert.equal(
	record.resolved,
	"https://registry.npmjs.org/" +
		name +
		"/-/" +
		name.split("/").at(-1) +
		"-" +
		version +
		".tgz",
);
assert.equal(
	record.integrity,
	"sha512-" + digest(readFileSync(archive), "sha512", "base64"),
);
const installed = JSON.parse(readFileSync(id + "/package.json"));
assert.equal(installed.name, name);
assert.equal(installed.version, version);
