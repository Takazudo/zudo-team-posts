// Packages dist/docs and dist/catalog as two assets-only Workers after checking
// that they hold only what the public sites may serve. Uses no credential.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const sites = {
	docs: {
		from: "dist/docs",
		worker: "zudo-team-posts",
		origin: "https://zudo-team-posts.zudolab.dev",
		files:
			/^(?:[a-z0-9-]+\.html|(?:favicon|intro)\.svg|inter-latin\.woff2|NOTICE\.txt)$/,
	},
	styleguide: {
		from: "dist/catalog",
		worker: "zudo-team-posts-sg",
		origin: "https://zudo-team-posts-sg.zudolab.dev",
		files:
			/^(?:index\.html|404\.html|favicon\.svg|team\.css|team-fonts\/(?:OFL\.txt|[A-Za-z0-9-]+\.woff2)|(?:studio|session-panel)-[A-Za-z]+\.html|studio\/(?:(?:person\d|mist)\.svg|inter-latin\.woff2|host\.css|head\.js|appearance\.js|NOTICE\.txt)|studio\/[a-z0-9-]+\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:css|json|txt|woff2))$/,
	},
};
// Story links lead to routes of an installed app; the 404 page says so.
const appRoute =
	/^\/(?:$|\?|(?:account|assets|collections|drafts|members|personal|posts|search|settings|starred)(?:$|[/?#]))/;
const externalLink =
	/^https:\/\/(?:zudo-team-posts-demo\.zudolab\.dev\/|developers\.cloudflare\.com\/|mise\.jdx\.dev\/|github\.com\/zudolab\/zudo-doc\/|github\.com\/Takazudo\/zudo-team-posts\/)/;
// Maintainers' own tools stay without a link. Restoring a backup needs one of them.
export const operatorFile =
	/\/zudo-team-posts\/blob\/[^/]+\/ops\/(?!split-export\.mjs$)/;
const testMail = /@(?:[a-z0-9-]+\.)*example\.(?:test|com|org)$/i;

export function filesOf(root, relative = "") {
	return readdirSync(join(root, relative), { withFileTypes: true })
		.flatMap((entry) => {
			const name = posix.join(relative, entry.name);
			if (entry.isDirectory()) return filesOf(root, name);
			assert.ok(entry.isFile(), `Not a regular file: ${name}`);
			return [name];
		})
		.sort();
}

export function check(name, root) {
	const files = filesOf(root);
	for (const required of ["index.html", "404.html", "favicon.svg"])
		assert.ok(files.includes(required), `${name}: missing ${required}`);
	const html = new Map(
		files
			.filter((file) => file.endsWith(".html"))
			.map((file) => [file, readFileSync(join(root, file), "utf8")]),
	);
	for (const file of files)
		assert.match(file, sites[name].files, `${name}: unexpected file ${file}`);
	for (const [file, text] of html) {
		for (const [mail] of text.matchAll(
			/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
		))
			assert.match(mail, testMail, `${name}: address in ${file}`);
		for (const [, attribute, raw] of text.matchAll(
			/\s(href|src|action)="([^"]*)"/g,
		)) {
			const url = raw.replaceAll("&amp;", "&");
			const where = `${name}: ${file} ${attribute}="${url}"`;
			if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(url)) {
				assert.equal(attribute, "href", where);
				assert.match(url, externalLink, where);
				assert.doesNotMatch(url, operatorFile, where);
				continue;
			}
			const { pathname, hash } = new URL(url, "http://site.test/" + file);
			const target = pathname === "/" ? "index.html" : pathname.slice(1);
			if (files.includes(target)) {
				if (hash && html.has(target))
					assert.ok(
						html
							.get(target)
							.includes(`id="${decodeURIComponent(hash.slice(1))}"`),
						where,
					);
				continue;
			}
			assert.ok(
				name === "styleguide" && attribute !== "src" && appRoute.test(url),
				where,
			);
		}
	}
	return files;
}

export function prepare(name, out, commit) {
	const { from } = sites[name];
	check(name, from);
	rmSync(out, { recursive: true, force: true });
	mkdirSync(out, { recursive: true });
	cpSync(from, out, { recursive: true });
	writeFileSync(
		join(out, "_headers"),
		"/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Content-Security-Policy: frame-ancestors 'none'\n/version.json\n  Cache-Control: no-store\n",
	);
	writeFileSync(
		join(out, "version.json"),
		JSON.stringify({ site: name, commit }) + "\n",
	);
}

function cf(cwd, ...args) {
	const env = Object.fromEntries(
		Object.entries(process.env).filter(
			([key]) => !/^(?:CLOUDFLARE_|CF_)/.test(key),
		),
	);
	const run = spawnSync(
		resolve("node_modules/.bin/cf"),
		["deploy", ...args, "--dry-run", "--no-provision"],
		{ cwd, env, stdio: "inherit" },
	);
	if (run.error) throw run.error;
	assert.equal(run.status, 0, `cf dry run failed in ${cwd}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const commit =
		process.env.GITHUB_SHA ??
		spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
	assert.match(commit, /^[0-9a-f]{40}$/);
	for (const [name, { worker }] of Object.entries(sites)) {
		const project = join("dist/sites", name);
		const assets = join(project, "assets");
		prepare(name, assets, commit);
		cpSync(
			join("sites", name, "cloudflare.config.ts"),
			join(project, "cloudflare.config.ts"),
		);
		cf(project, "assets");
		const output = join(project, ".cloudflare/output/v1/workers/default");
		assert.deepEqual(
			JSON.parse(readFileSync(join(output, "worker.config.json"), "utf8")),
			{
				name: worker,
				compatibilityDate: "2026-06-01",
				workersDev: false,
				previewUrls: false,
				assets: {
					htmlHandling: "auto-trailing-slash",
					notFoundHandling: "404-page",
				},
			},
		);
		assert.deepEqual(readdirSync(output).sort(), [
			"assets",
			"worker.config.json",
		]);
		const packaged = filesOf(assets);
		assert.deepEqual(filesOf(join(output, "assets")), packaged);
		for (const file of packaged)
			assert.ok(
				readFileSync(join(assets, file)).equals(
					readFileSync(join(output, "assets", file)),
				),
				`Asset changed: ${file}`,
			);
		assert.ok(!existsSync(join(output, "index.js")));
		cf(project, "--prebuilt");
		console.log(`${name}: ${packaged.length} files for ${worker}`);
	}
}
