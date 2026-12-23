import { diffLines, diffWordsWithSpace } from "diff";
import { block } from "./blocks.js";
import type { Bindings, Identity } from "./auth.js";
import { ArticleError, parseArticle } from "./content.js";
import {
	type GitHistoryProblem,
	type GitHistoryState,
	gitHistoryAvailable,
	gitHistoryState,
	retryGitHistory,
	setGitHistory,
} from "./githistory.js";
import { Icon } from "./icons.js";
import {
	type Fields,
	type GitStatus,
	memberLifecycle,
	sameFields,
	type TimelineEntry,
} from "./lifecycle.js";
import { Portrait } from "./studio.js";
import type { page } from "./account.js";

type Ref = string;
interface Point {
	ref: Ref;
	kind: "draft" | "checkpoint" | "publish" | "restore" | "save";
	label: string;
	at: number | null;
	actor: string | null;
	name: string;
	notes: string;
	source: { version: number } | { save: number } | null;
	version: number | null;
	git?: GitStatus | null;
}
const gitLabels: Record<GitStatus, string> = {
	kept: "In Git history",
	pending: "Waiting for Git history",
	attention: "Git history needs attention",
};
interface Marker {
	kind: "publish" | "withdraw";
	at: number;
	name: string;
	version: number | null;
}
export interface DiffLine {
	sign: " " | "+" | "-";
	old: number | null;
	now: number | null;
	parts: { text: string; mark: boolean }[];
}

const glyphs = {
	flag: (
		<path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 8 2a6 6 0 0 0 4-1.5V15a6 6 0 0 1-4 1.5c-3 0-5-2-8-2a6 6 0 0 0-4 1.5" />
	),
	globe: (
		<>
			<circle cx="12" cy="12" r="10" />
			<path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20" />
		</>
	),
	history: (
		<>
			<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
			<path d="M3 3v5h5M12 7v5l4 2" />
		</>
	),
	branch: (
		<>
			<circle cx="18" cy="6" r="3" />
			<circle cx="6" cy="18" r="3" />
			<path d="M6 3v12M18 9a9 9 0 0 1-9 9" />
		</>
	),
	compare: (
		<>
			<rect width="18" height="18" x="3" y="3" rx="2" />
			<path d="M12 3v18M8 10h0M16 14h0" />
		</>
	),
	hidden: (
		<>
			<path d="M10.7 5.1A10.7 10.7 0 0 1 22 12a13 13 0 0 1-1.7 2.7M6.6 6.6A13.5 13.5 0 0 0 2 12a10.8 10.8 0 0 0 16.4 5.4" />
			<path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M2 2l20 20" />
		</>
	),
	x: <path d="M18 6 6 18M6 6l12 12" />,
};
// Lucide shapes (ISC, see NOTICE.txt) kept local until the shared icon set gains them.
function Glyph({ name }: { name: keyof typeof glyphs }) {
	return (
		<svg
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="1.65"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			{glyphs[name]}
		</svg>
	);
}

const notices = {
	restored:
		"Restored as a new draft. The published post and its comments are unchanged.",
	saved: "Checkpoint saved.",
	stale:
		"This post changed while you were looking. Review the latest history and try again.",
	unrestorable:
		"That version could not be restored. Reload the history and try again.",
	invalid:
		"Name the checkpoint (1–100 characters), keep notes under 1,200 characters and fix any Markdown errors first.",
	gitOn: "Git history is on. Versions you save from now on are copied to a private Git repository.",
	gitPaused:
		"Git history is paused. The repository and the versions already copied are kept.",
	gitRetry: "Git history will try those versions again.",
	gitUnavailable: "Git history isn’t set up for this team.",
	gitNoRetry: "Git history can’t try again until the problem shown above is resolved.",
} as const;
/** Owner banner copy; an admin owner is never told to ask an admin. */
function gitProblem(problem: GitHistoryProblem, admin: boolean) {
	switch (problem) {
		case "conflict":
			return (
				"Git history stopped: the repository was changed outside Team Posts. Nothing was overwritten, and every version is kept here. " +
				(admin
					? "Check the repository outside Team Posts. Git history won’t continue for this post until it is resolved."
					: "Ask an admin to check the repository.")
			);
		case "repository-capacity":
			return "Git history stopped: this post’s repository is full. Every version is kept here. You can pause Git history for this post.";
		case "account-capacity":
			return (
				"Git history stopped: the team’s Git storage is full. Every version is kept here. " +
				(admin ? "Add storage, then try again." : "Ask an admin to add storage, then try again.")
			);
		case "failed":
			return "Git history couldn’t copy some versions. They are kept here. You can try again.";
	}
}
const retryable = (problem: GitHistoryProblem) =>
	problem === "failed" || problem === "account-capacity";

const day = (at: number) =>
	new Date(at * 1000).toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		year: "numeric",
		timeZone: "UTC",
	});
function dayLabel(at: number, now: number) {
	const label = day(at);
	if (label === day(now)) return "Today";
	if (label === day(now - 86400)) return "Yesterday";
	const date = new Date(at * 1000);
	return date.getUTCFullYear() === new Date(now * 1000).getUTCFullYear()
		? date.toLocaleDateString("en-US", {
				month: "short",
				day: "numeric",
				timeZone: "UTC",
			})
		: label;
}
const clock = (at: number) =>
	new Date(at * 1000).toLocaleTimeString("en-GB", {
		hour: "2-digit",
		minute: "2-digit",
		timeZone: "UTC",
	});
const stamp = (at: number | null) =>
	at === null ? "Not yet synced" : day(at) + ", " + clock(at) + " UTC";
function Time({ at }: { at: number }) {
	const date = new Date(at * 1000);
	return (
		<time datetime={date.toISOString()} title={date.toUTCString()}>
			{clock(at)}
		</time>
	);
}
const brief = (text: string, size: number) =>
	[...text].length > size ? [...text].slice(0, size - 1).join("") + "…" : text;

const flatten = (f: Fields) =>
	[f.title, f.topic, f.summary, "", f.body].join("\n") + "\n";

/** Older-to-newer line diff with word marks on replaced lines. */
export function compareFields(older: Fields, newer: Fields) {
	const before = flatten(older),
		after = flatten(newer);
	const exact = diffLines(before, after, {
		timeout: 150,
		maxEditLength: 750,
	});
	// Bound word marking so long rewrites stay within the Worker CPU budget.
	let wordBudget = exact ? 200 : 0;
	const deadline = Date.now() + 250;
	const parts = exact ?? [
		{ removed: true, added: false, value: before, count: 0 },
		{ added: true, removed: false, value: after, count: 0 },
	];
	const lines: DiffLine[] = [];
	let old = 0,
		now = 0,
		plus = 0,
		minus = 0;
	parts.forEach((part, k) => {
		const rows = part.value.replace(/\n$/, "").split("\n");
		const other = parts[k + (part.added ? -1 : 1)];
		const paired =
			(part.removed && other?.added) || (part.added && other?.removed)
				? other.value.split("\n")
				: null;
		rows.forEach((line, i) => {
			const sign = part.removed ? "-" : part.added ? "+" : " ";
			if (part.removed) minus++;
			if (part.added) plus++;
			let pieces = [{ text: line, mark: false }];
			const twin = paired?.[i];
			if (
				twin &&
				line.length < 1400 &&
				twin.length < 1400 &&
				wordBudget-- > 0 &&
				Date.now() < deadline
			) {
				const words = diffWordsWithSpace(
					part.removed ? line : twin,
					part.removed ? twin : line,
					{ timeout: 40 },
				);
				if (words)
					pieces = words
						.filter((w) => !(part.removed ? w.added : w.removed))
						.map((w) => ({ text: w.value, mark: w.added || w.removed }));
			}
			lines.push({
				sign,
				old: part.added ? null : ++old,
				now: part.removed ? null : ++now,
				parts: pieces,
			});
		});
	});
	return { lines, plus, minus };
}

function parseRef(value: string | null): Ref {
	return value && /^(draft|[vs][1-9]\d{0,15})$/.test(value) ? value : "draft";
}

async function collect(
	lifecycle: ReturnType<typeof memberLifecycle>,
	id: string,
) {
	const state = await lifecycle.draft(id);
	const entries = await lifecycle.timeline(id);
	const versions = entries.filter((e) => e.kind === "checkpoint");
	const saves = entries
		.filter((e) => e.kind === "save")
		.sort((a, b) => (b.save ?? 0) - (a.save ?? 0));
	const implicit = new Set(
		versions.filter((v) => v.published).map((v) => v.version),
	);
	const markers: Marker[] = entries
		.filter(
			(e) =>
				e.kind === "withdraw" ||
				(e.kind === "publish" && !implicit.has(e.version)),
		)
		.map((e) => ({
			kind: e.kind as Marker["kind"],
			at: e.at,
			name: e.name,
			version: e.version,
		}));
	const fromVersion = (v: TimelineEntry): Point => ({
		ref: "v" + v.version,
		kind: v.published ? "publish" : "checkpoint",
		label: v.label,
		at: v.at,
		actor: v.actor,
		name: v.name,
		notes: v.notes,
		source: { version: v.version as number },
		version: v.version,
		git: v.git ?? null,
	});
	const fromSave = (s: TimelineEntry): Point => ({
		ref: "s" + s.save,
		kind: s.label.startsWith("Restored") ? "restore" : "save",
		label: s.label,
		at: s.at,
		actor: s.actor,
		name: s.name,
		notes: "",
		source: { save: s.save as number },
		version: null,
	});
	const head = versions.find((v) => v.version === state.head);
	const dirty = !head || !sameFields(state.fields, state.headFields);
	let working: Point;
	let rest: Point[];
	if (!dirty && head) {
		working = { ...fromVersion(head), ref: "draft" };
		rest = [
			...versions.filter((v) => v !== head).map(fromVersion),
			...saves.map(fromSave),
		];
	} else {
		const latest = saves[0];
		const current =
			latest &&
			(!head || latest.at >= head.at) &&
			sameFields(
				await lifecycle.snapshotOf(id, { save: latest.save as number }),
				state.fields,
			)
				? latest
				: null;
		const restored = current && fromSave(current);
		working = restored
			? {
					...restored,
					ref: "draft",
					kind: restored.kind === "restore" ? "restore" : "draft",
				}
			: {
					ref: "draft",
					kind: "draft",
					label: "Working draft",
					at: null,
					actor: null,
					name: "",
					notes: "",
					source: null,
					version: null,
				};
		if (working.kind === "draft") working.label = "Working draft";
		rest = [
			...versions.map(fromVersion),
			...saves.filter((s) => s !== current).map(fromSave),
		];
	}
	rest.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
	return { state, points: [working, ...rest], markers, versions };
}

function restoredLabel(point: Point, points: Point[]) {
	if (point.kind !== "restore") return point.label;
	const source = point.label.replace(/^Restored\s*/, "");
	const origin = points.find(
		(p) =>
			(p.version !== null && "v" + p.version === source) ||
			(p.source && "save" in p.source && "save:" + p.source.save === source),
	);
	return origin && origin.kind !== "save"
		? "Restored “" + brief(origin.label, 60) + "”"
		: "Restored an earlier save";
}

/** Member-only POST handler for restore and checkpoint actions on the history page. */
export async function historyRequest(
	request: Request,
	env: Bindings,
	me: Identity,
) {
	const url = new URL(request.url);
	const id = url.searchParams.get("id") ?? "";
	const size = request.headers.get("content-length");
	if (!size || Number(size) > 20000) return new Response(null, { status: 413 });
	if (
		!/^application\/x-www-form-urlencoded(;|$)/.test(
			request.headers.get("content-type") ?? "",
		)
	)
		return new Response(null, { status: 415 });
	const form = await request.formData();
	const get = (name: string) => String(form.get(name) ?? "");
	const lifecycle = memberLifecycle(env, request);
	const back = (notice: keyof typeof notices, extra = "") =>
		new Response(null, {
			status: 303,
			headers: {
				Location:
					"/?view=history&id=" +
					encodeURIComponent(id) +
					extra +
					"&notice=" +
					notice,
			},
		});
	const number = (value: string) => (/^\d{1,15}$/.test(value) ? +value : -1);
	try {
		switch (get("action")) {
			case "restore": {
				const ref = parseRef(get("at"));
				if (ref === "draft") return new Response(null, { status: 400 });
				await lifecycle.restore(id, {
					from:
						ref[0] === "v"
							? { version: +ref.slice(1) }
							: { save: +ref.slice(1) },
					revision: number(get("revision")),
					key: get("key"),
				});
				return back("restored");
			}
			case "checkpoint":
				await lifecycle.checkpoint(id, {
					head: number(get("head")),
					revision: number(get("revision")),
					name: get("name"),
					notes: get("notes"),
					key: get("key"),
				});
				return back("saved");
			case "git-on":
				if (!gitHistoryAvailable(env)) return back("gitUnavailable");
				await setGitHistory(env, me.id, id, true);
				return back("gitOn");
			case "git-pause":
				await setGitHistory(env, me.id, id, false);
				return back("gitPaused");
			case "git-retry":
				return back((await retryGitHistory(env, me.id, id)) === null ? "gitNoRetry" : "gitRetry");
			default:
				return new Response(null, { status: 400 });
		}
	} catch (error) {
		if (!(error instanceof ArticleError) || error.code === "unavailable")
			throw error;
		if (error.code === "invalid" && get("action") === "checkpoint")
			return back("invalid", "&confirm=save");
		if (error.code === "invalid") return back("unrestorable");
		return back("stale");
	}
}

function GitForm({ id, action, label }: { id: string; action: string; label: string }) {
	return (
		<form method="post" action={"/?view=history&id=" + encodeURIComponent(id)}>
			<input type="hidden" name="action" value={action} />
			<button type="submit" class="git-action">
				{label}
			</button>
		</form>
	);
}

/** Opt-in and status of the post's Git history; hidden where it can't apply. */
function GitPanel({ git, id }: { git: GitHistoryState; id: string }) {
	if (git.state === "off" && !(git.owner && git.available)) return null;
	const text =
		git.state === "off"
			? "Copy the versions you save to a private Git repository. Only you and your co-editors can read it."
			: git.state === "paused"
				? "Git history is paused. Versions saved now are not copied."
				: !git.available
					? git.pending > 0
						? `Git history is on, but copying isn’t available on this site right now. ${git.pending} ${git.pending === 1 ? "version is" : "versions are"} kept here and copied once it is back.`
						: "Git history is on, but copying isn’t available on this site right now. Every version is kept here and copied once it is back."
				: git.problem
					? git.owner
						? "Git history is on, but copying has stopped. Every version is kept here."
						: "Git history has stopped copying this post. Every version is kept here, and the post’s owner can see what to do."
					: git.pending > 0
					? `Git history is on. ${git.pending} ${git.pending === 1 ? "version is" : "versions are"} waiting to be copied.`
					: "Git history is on. Saved versions are copied to a private Git repository.";
	return (
		<section class="git-panel" aria-label="Git history">
			<p>{text}</p>
			{git.owner &&
				(git.state === "active" ? (
					<GitForm id={id} action="git-pause" label="Pause Git history" />
				) : (
					git.available && (
						<GitForm
							id={id}
							action="git-on"
							label={git.state === "off" ? "Turn on Git history" : "Resume Git history"}
						/>
					)
				))}
		</section>
	);
}

function Snapshot({
	fields,
	point,
	person,
}: {
	fields: Fields;
	point: Point;
	person: { id: string; name: string; image?: string } | null;
}) {
	let blocks: ReturnType<typeof parseArticle>["blocks"] | null = null;
	try {
		blocks = parseArticle(fields.body).blocks;
	} catch {
		blocks = null;
	}
	return (
		<div class="reading snapshot">
			<p class="line audience">
				{fields.topic && <span class="topic">{fields.topic}</span>}
				<Icon name="lock" /> Team only
			</p>
			<h1>{fields.title || "Untitled draft"}</h1>
			{person && (
				<div class="line article-byline">
					<Portrait person={person} />
					<bdi>{person.name}</bdi>
					{point.at !== null && (
						<span class="muted">· {stamp(point.at).replace(" UTC", "")}</span>
					)}
				</div>
			)}
			{fields.summary && <p class="intro">{fields.summary}</p>}
			<div class="rendered">
				{blocks ? (
					blocks.map((b) => block(b))
				) : (
					<pre>
						<code>{fields.body}</code>
					</pre>
				)}
			</div>
		</div>
	);
}

/** Server-rendered post history: timeline, preview, comparison and restore. */
export async function historyView(
	request: Request,
	env: Bindings,
	me: Identity,
) {
	const params = new URL(request.url).searchParams;
	const id = params.get("id") ?? "";
	const lifecycle = memberLifecycle(env, request);
	const { state, points, markers } = await collect(lifecycle, id);
	const git = await gitHistoryState(env, me.id, id);
	const now = Math.floor(Date.now() / 1000);
	const published = state.published;
	const toPublished =
		params.get("compare") === "published" && published !== null;
	let all = params.get("filter") === "all";
	const atRef = toPublished ? "draft" : parseRef(params.get("at"));
	const selected = points.find((p) => p.ref === atRef) ?? points[0];
	if (
		selected.ref !== "draft" &&
		(selected.kind === "save" || selected.kind === "restore")
	)
		all = true;
	const rows = params.get("layout") === "rows";
	const list = params.get("list") === "1" && !rows;
	const confirm = params.get("confirm");
	const isHead = selected.ref === "draft";
	const options = points.filter((p) => p !== selected);
	const fallback = toPublished
		? options.find((p) => p.version === published)
		: isHead
			? options[0]
			: options.find((p) => p.ref === "draft");
	const withRef = parseRef(params.get("with"));
	const pair =
		(params.has("with") ? options.find((p) => p.ref === withRef) : undefined) ??
		fallback;
	const changes =
		(params.get("mode") === "changes" || toPublished) && pair !== undefined;
	const visible = points.filter(
		(p, i) => i === 0 || all || p.kind === "checkpoint" || p.kind === "publish",
	);
	const hiddenSaves = points.length - visible.length;
	const items: ({ point: Point } | { marker: Marker })[] = [
		...visible.map((point) => ({ point })),
		...(all ? markers.map((marker) => ({ marker })) : []),
	].sort((a, b) => {
		const at = (x: typeof a) =>
			"point" in x
				? x.point.ref === "draft"
					? Infinity
					: (x.point.at ?? 0)
				: x.marker.at;
		return at(b) - at(a);
	});
	const folded = rows && params.has("fold");
	const query = (patch: Record<string, string | null>) => {
		const q = new URLSearchParams({ view: "history", id });
		const base: Record<string, string | null> = {
			at: selected.ref === "draft" ? null : selected.ref,
			filter: all ? "all" : null,
			mode: changes ? "changes" : null,
			with: changes && pair && pair !== fallback ? pair.ref : null,
			layout: rows ? "rows" : null,
			...patch,
		};
		if (base.mode && !base.with && toPublished && !("at" in patch))
			base.with = pair?.ref ?? null;
		for (const [k, v] of Object.entries(base)) if (v) q.set(k, v);
		return "/?" + q;
	};
	const actorIds = [
		...new Set(points.map((p) => p.actor).filter((a): a is string => !!a)),
	];
	const avatars = new Set(
		actorIds.length
			? (
					await env.DB.prepare(
						`SELECT id FROM tp_members WHERE avatar IS NOT NULL AND role!='revoked' AND id IN (${actorIds.map(() => "?").join(",")})`,
					)
						.bind(...actorIds)
						.all<{ id: string }>()
				).results.map((r) => r.id)
			: [],
	);
	const person = (p: Point) =>
		p.actor
			? {
					id: p.actor,
					name: p.name,
					image: avatars.has(p.actor)
						? "/account?image=" + encodeURIComponent(p.actor)
						: undefined,
				}
			: null;
	const label = (p: Point) => restoredLabel(p, points);
	const snapshot = async (p: Point): Promise<Fields> =>
		p.ref === "draft"
			? state.fields
			: await lifecycle.snapshotOf(id, p.source as { version: number });
	const glyph = (p: Point) =>
		p.kind === "restore"
			? "history"
			: p.kind === "publish"
				? "globe"
				: p.kind === "checkpoint"
					? "flag"
					: p.kind === "draft"
						? "branch"
						: null;
	const pointMarker = (p: Point) =>
		p.version !== null && p.version === published ? (
			<span class="live">Published</span>
		) : p.ref === "draft" ? (
			<span class="current">{published !== null ? "Current" : "Draft"}</span>
		) : null;

	const selectedFields = await snapshot(selected);
	let body: Parameters<typeof page>[0];
	if (changes && pair) {
		const order = (p: Point) => points.indexOf(p);
		const [older, newer] =
			order(selected) > order(pair) ? [selected, pair] : [pair, selected];
		const diff = compareFields(
			older === selected ? selectedFields : await snapshot(older),
			newer === selected ? selectedFields : await snapshot(newer),
		);
		body = (
			<>
				<form class="comparehead" method="get" action="/">
					<input type="hidden" name="view" value="history" />
					<input type="hidden" name="id" value={id} />
					{selected.ref !== "draft" && (
						<input type="hidden" name="at" value={selected.ref} />
					)}
					{all && <input type="hidden" name="filter" value="all" />}
					{rows && <input type="hidden" name="layout" value="rows" />}
					<input type="hidden" name="mode" value="changes" />
					<label for="history-compare">Compare with</label>
					<span class="selectwrap">
						<select id="history-compare" name="with">
							{options.map((p) => (
								<option value={p.ref} selected={p === pair}>
									{brief(label(p), 48)} · {stamp(p.at)}
								</option>
							))}
						</select>
						<Icon name="chevron-down" />
					</span>
					<button type="submit" class="outline">
						Compare
					</button>
				</form>
				<div id="delta">
					<div class="legend">
						<b>{label(older)}</b>
						<Icon name="chevron-right" />
						<b>{label(newer)}</b>
						<span class="push">
							<span class="plus">
								+{diff.plus}
								<span class="visually-hidden"> lines added</span>
							</span>
							<span class="minus">
								−{diff.minus}
								<span class="visually-hidden"> lines removed</span>
							</span>
						</span>
					</div>
					{diff.plus + diff.minus ? (
						<div class="diffbox">
							{diff.lines.map((line) => (
								<div
									class={
										"dline" +
										(line.sign === "-"
											? " del"
											: line.sign === "+"
												? " add"
												: "")
									}
								>
									<span aria-hidden="true">{line.old ?? ""}</span>
									<span aria-hidden="true">{line.now ?? ""}</span>
									<b>
										{line.sign === "-" ? (
											<span class="visually-hidden">Removed</span>
										) : line.sign === "+" ? (
											<span class="visually-hidden">Added</span>
										) : null}
										<span aria-hidden="true">{line.sign}</span>
									</b>
									<code>
										{line.parts.some((p) => p.text)
											? line.parts.map((p) =>
													p.mark ? <mark>{p.text}</mark> : p.text,
												)
											: " "}
									</code>
								</div>
							))}
						</div>
					) : (
						<p>These versions have the same content.</p>
					)}
				</div>
			</>
		);
	} else
		body = (
			<Snapshot
				fields={selectedFields}
				point={selected}
				person={person(selected)}
			/>
		);

	const editHref = "/?view=write&id=" + encodeURIComponent(id);
	const back = (
		<a class="backedit" href={editHref} aria-label="Back to editor">
			<Icon name="chevron-left" />
			<span>Back to editor</span>
		</a>
	);
	const behind = state.base !== state.head;
	const unchanged =
		isHead &&
		!behind &&
		selected.kind === "checkpoint" &&
		selected.version !== null;
	const canSave = isHead && !behind && !unchanged;
	const action = !isHead ? (
		<a class="fill hist-cta" href={query({ confirm: "restore" })}>
			<Glyph name="history" />
			Restore as draft
		</a>
	) : behind ? (
		<a
			class="fill hist-cta"
			href={editHref}
			title="A co-editor saved a newer version. Reconcile your draft in the editor before saving."
		>
			Reconcile in editor
		</a>
	) : unchanged ? (
		<span class="hist-cta save-hint">
			No changes since “{brief(selected.label, 40)}”
		</span>
	) : (
		<a
			class="fill hist-cta"
			href={query({ confirm: "save" })}
			title="Save a checkpoint"
		>
			<Glyph name="flag" />
			Save
		</a>
	);
	const pane = (
		<>
			<div class="histbar">
				{rows ? null : back}
				<nav class="switch" aria-label="Version view">
					<a
						href={query({ mode: null, with: null })}
						aria-current={changes ? undefined : "true"}
					>
						<Icon name="eye" />
						Preview
					</a>
					{pair && (
						<a
							href={query({ mode: "changes" })}
							aria-current={changes ? "true" : undefined}
						>
							<Glyph name="compare" />
							Changes
						</a>
					)}
				</nav>
				{action}
			</div>
			{!rows && (
				<a class="mobileVer" href={query({ list: "1" })}>
					<Glyph name="history" />
					<strong>{label(selected)}</strong>
					<span class="push">
						History <Icon name="chevron-down" />
					</span>
				</a>
			)}
			<div
				id="histbody"
				data-outlet="version"
				data-query="at with mode compare"
			>
				<div class="proof-page">
					{body}
					{selected.notes && !rows && (
						<div class="checkpoint-note">
							<Glyph name="flag" />
							<div>
								<strong>{label(selected)}</strong>
								<p>{selected.notes}</p>
								<small>
									{selected.name} · {stamp(selected.at)}
								</small>
							</div>
						</div>
					)}
				</div>
			</div>
		</>
	);
	let previous = "";
	const timeline = (
		<>
			<div class="time-head">
				<div class="between">
					<h2 id="timeline-title">Post history</h2>
					<div class="history-tools">
						<a
							class="plain"
							href={query({ layout: rows ? null : "rows" })}
							aria-label={rows ? "Show split view" : "Show full timeline"}
							title={rows ? "Show split view" : "Show full timeline"}
						>
							<Icon name={rows ? "layout-grid" : "list"} />
						</a>
						{list && (
							<a
								class="plain"
								href={query({})}
								aria-label="Close history list"
								title="Close history list"
							>
								<Glyph name="x" />
							</a>
						)}
					</div>
				</div>
				<nav class="switch wide" aria-label="Timeline filter">
					<a
						href={query({
							filter: null,
							at:
								selected.kind === "save" || selected.kind === "restore"
									? null
									: selected.ref === "draft"
										? null
										: selected.ref,
							list: list ? "1" : null,
						})}
						aria-current={all ? undefined : "true"}
					>
						Checkpoints
					</a>
					<a
						href={query({ filter: "all", list: list ? "1" : null })}
						aria-current={all ? "true" : undefined}
					>
						All saves
					</a>
				</nav>
				{git && <GitPanel git={git} id={id} />}
			</div>
			<ol
				class="rail-scroll"
				aria-labelledby="timeline-title"
				data-outlet="timeline"
				data-query="filter"
			>
				{items.map((item) => {
					if ("marker" in item) {
						const m = item.marker;
						return (
							<li class={"event marker " + m.kind}>
								<span class="point">
									<span class="event-icon">
										<Glyph name={m.kind === "publish" ? "globe" : "hidden"} />
									</span>
									<span class="event-copy">
										<span class="event-title">
											{m.kind === "publish"
												? "Published to team"
												: "Moved to draft"}
										</span>
										<span class="event-meta">
											<bdi>{m.name}</bdi>
											<i />
											<Time at={m.at} />
										</span>
									</span>
								</span>
							</li>
						);
					}
					const p = item.point;
					const date = dayLabel(p.at ?? now, now);
					const heading = date !== previous;
					previous = date;
					const chosen = p === selected;
					const open = chosen && !folded;
					const g = glyph(p);
					const type =
						p.kind === "checkpoint"
							? "Checkpoint"
							: p.kind === "publish"
								? "Published"
								: p.kind === "restore"
									? "Restored"
									: p.kind === "draft"
										? "Working draft"
										: "Autosave";
					const who = person(p);
					return (
						<>
							{heading && (
								<li class="date-label" aria-hidden="true">
									{date}
								</li>
							)}
							<li
								class={
									"event " +
									p.kind +
									(open ? " chosen" : "") +
									(p.ref === "draft" ? " head" : "")
								}
							>
								<a
									class="point"
									href={query({
										at: p.ref === "draft" ? null : p.ref,
										with: null,
										mode: null,
										fold: rows && open ? "1" : null,
									})}
									aria-current={chosen ? "true" : undefined}
									aria-expanded={rows ? String(open) : undefined}
								>
									<span class="event-icon">
										{g ? <Glyph name={g} /> : <Icon name="pending" />}
									</span>
									<span class="event-copy">
										<span class="event-title">{label(p)}</span>
										<span class="visually-hidden">{", " + stamp(p.at)}</span>
										<span class="event-meta">
											{who && <Portrait person={who} />}
											{p.name && <bdi>{p.name}</bdi>}
											{p.at !== null && (
												<>
													<i />
													<Time at={p.at} />
												</>
											)}
											{pointMarker(p)}
										</span>
										{p.git && (
											<span class="event-git" data-git={p.git}>
												{gitLabels[p.git]}
											</span>
										)}
										{p.notes && rows && (
											<span class="event-note">{p.notes}</span>
										)}
									</span>
									{rows && (
										<>
											<span class="event-type">{type}</span>
											<Icon name={open ? "chevron-down" : "chevron-right"} />
										</>
									)}
								</a>
								{rows && open && <div id="inline">{pane}</div>}
							</li>
						</>
					);
				})}
				{!all && hiddenSaves > 0 && (
					<li>
						<a class="reveal" href={query({ filter: "all" })}>
							<Icon name="pending" />
							Show {hiddenSaves} {hiddenSaves === 1 ? "autosave" : "autosaves"}
						</a>
					</li>
				)}
			</ol>
		</>
	);
	const notice = params.get("notice") as keyof typeof notices | null;
	const message = notice && notice in notices ? notices[notice] : null;
	const fieldsLabel = label(selected);
	const selectedGlyph = glyph(selected);
	return (
		<div
			id="historyScreen"
			class={(rows ? "rows " : "") + (list ? "is-list" : "")}
			data-post={id}
			data-outlet={
				"history:" + id + (rows ? ":rows" : "") + (list ? ":list" : "")
			}
		>
			{(message || (git?.owner && git.problem)) && (
				<div class="history-notices">
					{message && (
						<p
							class={
								"history-notice" +
								(notice === "stale" || notice === "invalid" || notice === "gitNoRetry" ? " warn" : "")
							}
							role={notice === "stale" || notice === "invalid" ? "alert" : "status"}
						>
							{message}
						</p>
					)}
					{git?.owner && git.problem && (
						<div class="history-notice warn git-problem" role="alert">
							<p>{gitProblem(git.problem, me.role === "admin")}</p>
							{retryable(git.problem) && (
								<GitForm id={id} action="git-retry" label="Try again" />
							)}
						</div>
					)}
				</div>
			)}
			{!rows && (
				<section id="historyPane" aria-label="Selected version">
					{pane}
				</section>
			)}
			<section id="timeline" aria-labelledby="timeline-title">
				{rows && (
					<div class="listback">
						{back}
						<span>{state.fields.title || "Untitled draft"}</span>
					</div>
				)}
				{timeline}
			</section>
			{confirm === "restore" && !isHead && (
				<dialog open class="history-dialog" aria-labelledby="restore-title">
					<h2 id="restore-title">Restore as draft?</h2>
					<div class="peek">
						{selectedGlyph ? (
							<Glyph name={selectedGlyph} />
						) : (
							<Icon name="pending" />
						)}{" "}
						<strong>{fieldsLabel}</strong>
						<p>
							{selected.name} · {stamp(selected.at)}
						</p>
					</div>
					<p>
						This creates a new draft from the selected version. Your current
						edits stay in history. The published post and its comments won’t
						change.
					</p>
					<form
						method="post"
						action={"/?view=history&id=" + encodeURIComponent(id)}
					>
						<input type="hidden" name="action" value="restore" />
						<input type="hidden" name="at" value={selected.ref} />
						<input
							type="hidden"
							name="revision"
							value={String(state.revision)}
						/>
						<input type="hidden" name="key" value={crypto.randomUUID()} />
						<div class="end">
							<a class="quiet" href={query({ confirm: null })}>
								Cancel
							</a>
							<button type="submit" class="fill" autofocus>
								<Glyph name="history" />
								Restore as draft
							</button>
						</div>
					</form>
				</dialog>
			)}
			{confirm === "save" && canSave && (
				<dialog open class="history-dialog" aria-labelledby="save-title">
					<h2 id="save-title">Save checkpoint</h2>
					<p>
						Keep this version in the post history. Only you and your co-editors
						can see it.
					</p>
					<form
						method="post"
						action={"/?view=history&id=" + encodeURIComponent(id)}
					>
						<input type="hidden" name="action" value="checkpoint" />
						<input type="hidden" name="head" value={String(state.head)} />
						<input
							type="hidden"
							name="revision"
							value={String(state.revision)}
						/>
						<input type="hidden" name="key" value={crypto.randomUUID()} />
						<label>
							Checkpoint name
							<input
								name="name"
								required
								maxlength={100}
								placeholder="What changed?"
								autocomplete="off"
								autofocus
							/>
						</label>
						<label>
							Notes <span class="muted">(optional)</span>
							<textarea
								name="notes"
								rows={3}
								maxlength={1200}
								placeholder="Why did you make this change?"
							/>
						</label>
						<p class="quietline">
							<Icon name="lock" /> This won’t change the published post.
						</p>
						<div class="end">
							<a class="quiet" href={query({ confirm: null })}>
								Cancel
							</a>
							<button type="submit" class="fill">
								<Glyph name="flag" />
								Save checkpoint
							</button>
						</div>
					</form>
				</dialog>
			)}
		</div>
	);
}
