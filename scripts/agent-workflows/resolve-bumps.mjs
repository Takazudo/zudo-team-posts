import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";

const locks = {
	"pnpm-lock.yaml": "pnpm",
	"package-lock.json": "npm",
	"npm-shrinkwrap.json": "npm",
	"yarn.lock": "yarn",
	"bun.lock": "bun",
	"bun.lockb": "bun",
};
const ignored = new Set(
	"node_modules dist build coverage out target vendor cache fixtures fixture __fixtures__ generated".split(
		" ",
	),
);
const read = (file) => readFileSync(file, "utf8");
export function inventory(root) {
	const roots = [],
		files = [],
		manual = [];
	function walk(dir) {
		const entries = readdirSync(dir, { withFileTypes: true });
		if (dir !== root && entries.some((e) => e.name === ".git")) return;
		const found = entries.filter(
			(e) => e.isFile() && Object.hasOwn(locks, e.name),
		);
		if (found.length > 1) throw Error(`Multiple lockfiles in ${dir}`);
		if (found.length)
			roots.push({
				dir: relative(root, dir) || ".",
				manager: locks[found[0].name],
			});
		for (const e of entries) {
			const file = join(dir, e.name),
				path = relative(root, file);
			if (e.isDirectory()) {
				if (["template", "templates", "generated", "vendor"].includes(e.name))
					manual.push({ path, kind: e.name });
				else if (!ignored.has(e.name) && !e.name.startsWith(".")) walk(file);
			}
			if (!e.isFile()) continue;
			if (e.name === "package.json") files.push(path);
			if (e.name === "pnpm-workspace.yaml") {
				const lines = read(file).split("\n");
				for (const kind of [
					"catalog",
					"catalogs",
					"overrides",
					"packageExtensions",
					"patchedDependencies",
				])
					if (lines.some((line) => line.trimStart().startsWith(`${kind}:`)))
						manual.push({ path, kind });
			}
			if (/package\.json\.in$|PINS\.md$/.test(e.name))
				manual.push({ path, kind: "pins" });
		}
	}
	walk(root);
	return { roots, files, manual };
}

const numeric = /^(0|[1-9]\d*)$/;
function version(value) {
	const match =
		/^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(
			value,
		);
	if (!match) return;
	const core = match.slice(1, 4),
		pre = match[4]?.split(".") ?? [];
	if (
		core.some((v) => !numeric.test(v)) ||
		pre.some((v) => !v || v.includes("_") || /^0\d+$/.test(v))
	)
		return;
	return { core, pre };
}
function compare(a, b) {
	if (a === b) return 0;
	if (numeric.test(a) && numeric.test(b)) return BigInt(a) > BigInt(b) ? 1 : -1;
	if (numeric.test(a) !== numeric.test(b)) return numeric.test(a) ? -1 : 1;
	return a > b ? 1 : -1;
}
function order(a, b) {
	const x = version(a),
		y = version(b);
	for (let i = 0; i < 3; i++)
		if (x.core[i] !== y.core[i]) return compare(x.core[i], y.core[i]);
	if (!x.pre.length || !y.pre.length)
		return Math.sign(y.pre.length - x.pre.length);
	for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++)
		if (x.pre[i] !== y.pre[i]) return compare(x.pre[i], y.pre[i]);
	return x.pre.length - y.pre.length;
}
export function resolve(spec, metadata) {
	const prefix = spec.match(/^[~^]?/)[0],
		base = spec.slice(prefix.length),
		current = version(base);
	if (!current) return { reason: "non-version" };
	const tags = metadata["dist-tags"],
		latest = tags.latest;
	const versions = Object.keys(metadata.versions).filter(version).sort(order);
	if (!versions.includes(latest) || version(latest).pre.length)
		throw Error("Invalid stable latest");
	let target = latest;
	const notes = [];
	if (current.pre.length) {
		const line = current.core.join("."),
			channel = current.pre[0];
		target = versions
			.filter(
				(v) =>
					version(v).core.join(".") === line && version(v).pre[0] === channel,
			)
			.at(-1);
		if (order(latest, line) >= 0 || versions.includes(line))
			return { reason: "confirm graduation" };
		if (!target) return { reason: "missing prerelease line" };
		if (target !== tags[channel]) notes.push("stale prerelease tag");
	} else if (versions.filter((v) => !version(v).pre.length).at(-1) !== latest)
		notes.push("stale latest");
	if (order(target, base) < 0) return { reason: "refuse downgrade" };
	return { next: prefix + target, notes };
}

export function audit({ manager, dir }, root, run = spawnSync) {
	const args = {
		npm: ["audit", "--json"],
		pnpm: ["audit", "--json"],
		yarn: ["npm", "audit", "--all", "--recursive", "--json"],
		bun: ["audit", "--json"],
	}[manager];
	const result = run(manager, args, {
		cwd: join(root, dir),
		encoding: "utf8",
		maxBuffer: 32 * 1024 * 1024,
	});
	try {
		const report = JSON.parse(result.stdout);
		const facts =
			report.vulnerabilities ?? report.advisories ?? report.data?.advisories;
		if (
			result.error ||
			report.error ||
			![0, 1].includes(result.status) ||
			!facts ||
			typeof facts !== "object"
		)
			throw Error();
		const ids = Object.keys(facts);
		if (result.status && !ids.length) throw Error();
		return { dir, status: ids.length ? "advisories" : "clean", ids, report };
	} catch {
		return {
			dir,
			status: "error",
			exit: result.status,
			reason: "Check registry, authorization and native audit format",
		};
	}
}
async function lookup(name) {
	const response = await fetch(
		`https://registry.npmjs.org/${encodeURIComponent(name)}`,
	);
	if (!response.ok) throw Error(`${name} registry ${response.status}`);
	return response.json();
}
export async function plan(
	root,
	{
		filters = [],
		composite = false,
		apply = false,
		reviewed,
		dryRun = false,
		get = lookup,
		run,
	} = {},
) {
	const { roots, files, manual } = inventory(root);
	const reports = composite
		? roots.map((entry) => audit(entry, root, run))
		: [];
	if (reports.some((r) => r.status === "error"))
		return { roots, reports, blocked: true, changes: [], manual };
	const cache = new Map(),
		changes = [],
		writes = [];
	for (const path of files) {
		const file = join(root, path),
			text = read(file),
			pkg = JSON.parse(text);
		for (const kind of [
			"overrides",
			"resolutions",
			"catalog",
			"catalogs",
			"peerDependencies",
			"pnpm",
		])
			if (pkg[kind]) manual.push({ path, kind, value: pkg[kind] });
		let changed = false;
		for (const field of [
			"dependencies",
			"optionalDependencies",
			"devDependencies",
		]) {
			for (const [name, spec] of Object.entries(pkg[field] ?? {})) {
				if (
					!name.startsWith("@takazudo/") ||
					(filters.length &&
						!filters.includes("all") &&
						!filters.includes(name))
				)
					continue;
				const item = { path, field, name, spec };
				if (!version(spec.replace(/^[~^]/, ""))) {
					manual.push({ ...item, kind: "non-version" });
					continue;
				}
				if (!cache.has(name)) cache.set(name, await get(name));
				const { next, reason, notes } = resolve(spec, cache.get(name));
				if (reason || notes?.length)
					manual.push({ ...item, kind: reason ?? notes.join(", ") });
				if (next && next !== spec) {
					changes.push({ ...item, next });
					pkg[field][name] = next;
					changed = true;
				}
			}
		}
		if (changed)
			writes.push({
				file,
				text,
				output:
					JSON.stringify(pkg, null, text.match(/\n([ \t]+)"/)?.[1] ?? 2) +
					(text.endsWith("\n") ? "\n" : ""),
			});
	}
	const review = createHash("sha256")
		.update(
			JSON.stringify({
				roots,
				manual,
				changes,
				inputs: writes.map((w) => w.text),
			}),
		)
		.digest("hex");
	if (apply && !dryRun) {
		if (reviewed !== review)
			throw Error("Supply --reviewed with the current plan digest");
		if (
			composite ||
			manual.some(
				(m) => m.kind === "confirm graduation" || m.kind === "refuse downgrade",
			)
		)
			throw Error("Requires manual reconciliation");
		for (const { file, text } of writes)
			if (read(file) !== text) throw Error(`Stale input ${file}`);
		for (const { file, output } of writes) writeFileSync(file, output);
	}
	return { roots, reports, changes, manual, review };
}
if (import.meta.main) {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			reviewed: { type: "string" },
			...Object.fromEntries(
				["apply", "dry-run", "json", "composite"].map((k) => [
					k,
					{ type: "boolean" },
				]),
			),
		},
	});
	const result = await plan(process.cwd(), {
		...values,
		dryRun: values["dry-run"],
		filters: positionals,
	});
	console.log(
		values.json ? JSON.stringify(result) : JSON.stringify(result, null, 2),
	);
	if (result.blocked) process.exitCode = 1;
}
