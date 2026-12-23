// Builds dist/visual/index.html from the shard reports of tests/visual/run.mjs.
// The page is self-contained (relative image links) so the CI artifact can be
// downloaded, unzipped and opened directly.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const out = process.argv[2] ?? "dist/visual";
const reports = readdirSync(out)
	.filter((f) => /^report-\d+\.json$/.test(f))
	.sort()
	.map((f) => JSON.parse(readFileSync(`${out}/${f}`, "utf8")));
if (!reports.length) throw Error(`No visual reports in ${out}`);
const all = (key) => reports.flatMap((r) => r[key]);
const captures = all("captures");
const failures = all("failures");
const a11y = all("a11y");
const keyboard = all("keyboard");
const denied = all("denied");
const html = (s) =>
	String(s).replace(
		/[&<>"]/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
	);
const counts = Object.groupBy(captures, (c) => c.status);
const image = (kind, name) =>
	existsSync(`${out}/${kind}/${name}`)
		? `<a href="${kind}/${name}"><img loading="lazy" src="${kind}/${name}" alt="${kind} ${html(name)}"></a>`
		: `<span class="none">no ${kind}</span>`;
const screens = Object.groupBy(captures, (c) => c.screen);
const sections = Object.entries(screens)
	.map(([screen, rows]) => {
		const worst = rows.some(
			(r) => !["same", "updated", "within"].includes(r.status),
		);
		return `<details id="${screen}" ${worst ? "open" : ""}><summary><b>${screen}</b> · ${rows[0].role} · <code>${html(rows[0].path)}</code>${rows[0].state ? ` · state ${rows[0].state}` : ""} · ${rows.length} captures${worst ? ' <span class="bad">changed</span>' : ""}</summary>
${rows
	.map(
		(r) => `<figure class="${r.status}" data-status="${r.status}">
<figcaption>${r.scheme} ${r.width}px · <span class="tag">${r.status}</span>${r.changed ? ` · ${r.changed} pixels differ` : ""}${r.size ? ` · size ${html(JSON.stringify(r.size))}` : ""}</figcaption>
<div class="trio"><div><h4>Baseline</h4>${image("baseline", r.name)}</div><div><h4>Actual</h4>${image("actual", r.name)}</div><div><h4>Diff</h4>${image("diff", r.name)}</div></div>
</figure>`,
	)
	.join("\n")}
</details>`;
	})
	.join("\n");
const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>zudo-team-posts visual review</title>
<style>
:root{color-scheme:light dark;font:14px/1.5 system-ui,sans-serif}
body{margin:0 auto;max-width:1600px;padding:1rem 2rem}
summary{cursor:pointer;padding:.5rem 0}
details{border-top:1px solid #8884}
figure{margin:0 0 1.5rem}
figcaption{font-weight:600;margin:.25rem 0}
.trio{display:grid;grid-template-columns:repeat(3,1fr);gap:.75rem;align-items:start}
.trio img{width:100%;border:1px solid #8886;max-height:900px;object-fit:contain;object-position:top}
h4{margin:0;font-size:12px;opacity:.7}
.tag{padding:0 .4em;border-radius:3px;background:#8882}
.changed .tag,.size .tag,.bad{background:#c0003a;color:#fff;padding:0 .4em;border-radius:3px}
.within .tag{background:#a06800;color:#fff}
.none{opacity:.6;font-style:italic}
table{border-collapse:collapse;margin:.5rem 0 1rem}
td,th{border:1px solid #8886;padding:.2rem .5rem;text-align:left;vertical-align:top}
nav label{margin-right:1rem}
</style>
<h1>zudo-team-posts visual review</h1>
<p>Chromium ${html(reports[0].browser)} · CJK font ${html(reports[0].cjkFont ?? "unknown")} · tolerance: channel &gt; ${reports[0].tolerance.channel}, fail above ${reports[0].tolerance.pixels} differing pixels · shards ${reports.map((r) => `${r.shard} (${r.seconds}s)`).join(", ")}</p>
<p>${captures.length} captures: ${Object.entries(counts)
	.map(([k, v]) => `${v.length} ${k}`)
	.join(", ")} · ${failures.length} failures</p>
${failures.length ? `<h2>Failures</h2><ul>${failures.map((f) => `<li>${html(f)}</li>`).join("")}</ul>` : "<h2>No failures</h2>"}
<nav><label><input type="checkbox" id="only"> Show only changed captures</label></nav>
<h2>Screens</h2>
${sections}
<h2>Accessibility (axe-core)</h2>
${a11y.length ? `<table><tr><th>Screen</th><th>Scheme</th><th>Width</th><th>Rule</th><th>Impact</th><th>Nodes</th><th>Known</th></tr>${a11y.map((v) => `<tr><td>${v.screen}</td><td>${v.scheme}</td><td>${v.width}</td><td>${html(v.rule)}: ${html(v.help)}</td><td>${v.impact}</td><td>${v.nodes.map(html).join("<br>")}</td><td>${html(v.known ?? "NEW")}</td></tr>`).join("")}</table>` : "<p>No violations.</p>"}
<h2>Keyboard focus</h2>
<table><tr><th>Screen</th><th>Tab order (first 12)</th><th>Problems</th></tr>${keyboard.map((k) => `<tr><td>${k.screen}</td><td>${k.steps.map((s) => html(s.name)).join(" → ")}</td><td>${k.problems.map(html).join("<br>") || "none"}</td></tr>`).join("")}</table>
<h2>Access refusals</h2>
<table><tr><th>Role</th><th>Route</th><th>Status</th></tr>${denied.map((d) => `<tr><td>${d.role}</td><td>${d.path}</td><td>${d.status}${d.ok ? "" : " (unexpected)"}</td></tr>`).join("")}</table>
<script>
document.getElementById("only").addEventListener("change", (e) => {
	for (const f of document.querySelectorAll("figure"))
		f.hidden = e.target.checked && ["same", "updated"].includes(f.dataset.status);
});
</script>
</html>
`;
writeFileSync(`${out}/index.html`, page);
console.log(
	`Gallery ${out}/index.html: ${captures.length} captures, ${failures.length} failures`,
);
