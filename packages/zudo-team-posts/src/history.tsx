import { diffWordsWithSpace } from "diff";
import { Elements } from "./blocks.js";
import type { Bindings, Identity } from "./auth.js";
import { ArticleError } from "./content.js";
import { changedLines, describeEdits, type Edits, editsText } from "./edits.js";
import { articleLines } from "./fields.js";
import { Icon } from "./icons.js";
import {
	type Fields,
	memberLifecycle,
	sameFields,
} from "./lifecycle.js";
import { articleView } from "./view.js";
import { Portrait } from "./studio.js";
import type { page } from "./account.js";
import type { PendingFrame } from "./shell.js";
import { readerTimes } from "./time.js";

type Ref = string;
interface Point {
	ref: Ref;
	kind: "draft" | "version";
	label: string;
	at: number | null;
	actor: string | null;
	name: string;
	notes: string;
	comment: string;
	edits: Edits | null;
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
	history: (
		<>
			<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
			<path d="M3 3v5h5M12 7v5l4 2" />
		</>
	),
	pencil: <path d="M21 6.8a2.8 2.8 0 0 0-4-4L4 16l-2 6 6-2zM15 5l4 4" />,
	check: <path d="M20 6 9 17l-5-5" />,
	compare: (
		<>
			<rect width="18" height="18" x="3" y="3" rx="2" />
			<path d="M12 3v18M8 10h0M16 14h0" />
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
	saved: "Saved.",
	comment: "Comment saved.",
	unsaved: "Not saved. Your text is still backed up. Try again.",
	checking:
		"Checking whether this was saved. Reload the page in a moment.",
	stopped:
		"Saving is stopped for this post, because Git holds a newer version. An administrator can bring it back in Team settings.",
	stale:
		"This post changed while you were looking. Review the latest history and try again.",
	invalid:
		"Not saved. Give the post a title, fix any Markdown errors in the editor, and keep the comment under 100 characters.",
} as const;
const warnings = ["unsaved", "checking", "stopped", "stale", "invalid"];
const brief = (text: string, size: number) =>
	[...text].length > size ? [...text].slice(0, size - 1).join("") + "…" : text;

/** Older-to-newer line diff with word marks on replaced lines. */
export function compareFields(older: Fields, newer: Fields) {
	const before = articleLines(older),
		after = articleLines(newer);
	const { parts, exact } = changedLines(before, after);
	// Limited by work, not by time: on Cloudflare the clock stands still while a page is computed.
	let work = exact ? 5_000_000 : 0;
	const compareWords = (line: string, twin?: string) => {
		if (!line || !twin || line.length >= 1400 || twin.length >= 1400 || work < 1)
			return undefined;
		const most = Math.min(800, Math.floor(Math.sqrt(work)));
		const words = diffWordsWithSpace(line, twin, { maxEditLength: most });
		const edits =
			words?.reduce((sum, w) => sum + (w.added || w.removed ? w.count : 0), 0) ?? most;
		// The comparison tries about the square of the number of edits.
		work -= edits ** 2;
		return words;
	};
	const lines: DiffLine[] = [];
	let words: ReturnType<typeof compareWords>[] = [];
	let old = 0,
		now = 0,
		plus = 0,
		minus = 0;
	parts.forEach((part, k) => {
		const rows = part.value.replace(/\n$/, "").split("\n");
		const next = parts[k + 1];
		// The added lines after removed ones share their comparison.
		if (!part.added) {
			const twins = part.removed && next?.added ? next.value.split("\n") : [];
			words = rows.map((line, i) => compareWords(line, twins[i]));
		}
		rows.forEach((line, i) => {
			const sign = part.removed ? "-" : part.added ? "+" : " ";
			if (part.removed) minus++;
			if (part.added) plus++;
			lines.push({
				sign,
				old: part.added ? null : ++old,
				now: part.removed ? null : ++now,
				parts: words[i]
					?.filter((w) => !(part.removed ? w.added : w.removed))
					.map((w) => ({ text: w.value, mark: w.added || w.removed })) ?? [
					{ text: line, mark: false },
				],
			});
		});
	});
	return { lines, plus, minus };
}

function parseRef(value: string | null): Ref {
	return value && /^(draft|v[1-9]\d{0,15})$/.test(value) ? value : "";
}

/** Undefined when the text of an old version is only in Git, and Git doesn't answer. */
const readable = (text: Promise<Fields>) =>
	text.catch((error) => {
		if (error instanceof ArticleError && error.code === "unread") return undefined;
		throw error;
	});
async function collect(
	lifecycle: ReturnType<typeof memberLifecycle>,
	id: string,
) {
	const [state, entries] = await Promise.all([
		lifecycle.draft(id),
		lifecycle.timeline(id),
	]);
	const points = entries
		.filter((e) => e.kind === "version")
		.map(
			(v): Point => ({
				ref: "v" + v.version,
				kind: "version",
				label: v.comment || editsText(v.edits, v.version),
				at: v.at,
				actor: v.actor,
				name: v.name,
				notes: v.notes,
				comment: v.comment,
				edits: v.edits,
				version: v.version,
			}),
		)
		.sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
	if (!sameFields(state.fields, state.headFields)) {
		const before = !state.base
			? null
			: state.base === state.head
				? state.headFields
				: await readable(lifecycle.snapshotOf(id, { version: state.base }));
		points.unshift({
			ref: "draft",
			kind: "draft",
			label: "Unsaved changes",
			at: null,
			actor: null,
			name: "",
			notes: "",
			comment: "",
			edits: before === undefined ? null : JSON.parse(describeEdits(before, state.fields)),
			version: null,
		});
	}
	return { state, points };
}

/** Member-only POST handler: Save and comments on the history page. */
export async function historyRequest(
	request: Request,
	env: Bindings,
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
	const layout = url.searchParams.get("layout") === "rows" ? "&layout=rows" : "";
	try {
		switch (get("action")) {
			case "comment":
				await lifecycle.annotate(id, {
					version: number(get("version")),
					name: get("name"),
					notes: get("notes"),
				});
				return back("comment", layout + "&at=v" + number(get("version")));
			case "checkpoint":
				await lifecycle.checkpoint(id, {
					head: number(get("head")),
					revision: number(get("revision")),
					key: get("key"),
				});
				return back("saved", layout);
			default:
				return new Response(null, { status: 400 });
		}
	} catch (error) {
		if (!(error instanceof ArticleError) || error.code === "unavailable")
			throw error;
		const { code } = error;
		return back(
			code === "setup" ? "unsaved" : code in notices ? (code as keyof typeof notices) : "stale",
			layout,
		);
	}
}

function Snapshot({
	fields,
	audience,
	written,
	person,
}: {
	fields: Fields;
	/** Who can read this version now. */
	audience: Parameters<typeof page>[0];
	written: string | null;
	person: { id: string; name: string; image?: string } | null;
}) {
	return (
		<div class="snapshot">
			<div class="reading">
				<p class="line audience">
					{fields.topic && <span class="topic">{fields.topic}</span>}{" "}
					{audience}
				</p>
				<h1>{fields.title || "Untitled draft"}</h1>
				{person && (
					<div class="line article-byline">
						<Portrait person={person} />
						<bdi>{person.name}</bdi>
						{written && <span class="muted">· {written}</span>}
					</div>
				)}
				{fields.summary && <p class="intro">{fields.summary}</p>}
			</div>
			<div class="article-body">
				<Elements of={articleView(fields.body).content} />
			</div>
		</div>
	);
}

/** Server-rendered post history: timeline, preview, comparison and restore. */
export async function historyView(
	request: Request,
	env: Bindings,
	me: Identity,
	shell: PendingFrame,
	publicTeam: Promise<boolean>,
) {
	const params = new URL(request.url).searchParams;
	const id = params.get("id") ?? "";
	const lifecycle = memberLifecycle(env, request, me);
	const [{ state, points }, open] = await Promise.all([
		collect(lifecycle, id),
		publicTeam,
	]);
	const now = Math.floor(Date.now() / 1000);
	const times = readerTimes(request);
	const stamp = (at: number | null) =>
		at === null ? "Not saved yet" : times.stamp(at);
	// Before release 0.18 every change of the co-editors made a version, which isn't listed. Its text is the
	// one of the version before it.
	const listed = (version: number | null) =>
		points.find((p) => p.version !== null && version !== null && p.version <= version);
	const live = listed(state.published);
	const toPublished = params.get("compare") === "published" && !!live;
	const atRef = toPublished ? listed(state.head)?.ref : parseRef(params.get("at"));
	const selected = points.find((p) => p.ref === atRef) ?? points[0];
	const isDraft = selected.kind === "draft";
	const rows = params.get("layout") === "rows";
	const list = params.get("list") === "1" && !rows;
	const commenting = params.get("comment") === "1" && !isDraft;
	const options = points.filter((p) => p !== selected);
	const previous = listed(isDraft ? state.base : (selected.version ?? 0) - 1);
	const fallback = (toPublished && live !== selected ? live : undefined) ?? previous;
	const withRef = parseRef(params.get("with"));
	const pair =
		(params.has("with") ? options.find((p) => p.ref === withRef) : undefined) ??
		fallback;
	const changes =
		(params.get("mode") === "changes" || toPublished) && pair !== undefined;
	const folded = rows && params.has("fold");
	const query = (patch: Record<string, string | null>) => {
		const q = new URLSearchParams({ view: "history", id });
		const base: Record<string, string | null> = {
			at: selected === points[0] ? null : selected.ref,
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
	const snapshot = async (p: Point): Promise<Fields | undefined> =>
		p.version === null
			? state.fields
			: p.version === state.head && state.headFields
				? state.headFields
				: await readable(lifecycle.snapshotOf(id, { version: p.version }));
	const glyph = (p: Point) => (p.kind === "draft" ? "pencil" : p.comment ? "flag" : "check");
	const numbers = ({ edits }: Point) =>
		edits && (
			<span class="num">
				<span class="plus">
					+{edits.plus}
					<span class="visually-hidden"> lines added</span>
				</span>
				<span class="minus">
					−{edits.minus}
					<span class="visually-hidden"> lines removed</span>
				</span>
			</span>
		);

	const selectedFields = await snapshot(selected);
	const pairFields = changes && pair && selectedFields ? await snapshot(pair) : undefined;
	let body: Parameters<typeof page>[0];
	if (!selectedFields || (changes && !pairFields))
		body = (
			<p>
				The text of this version is in Git, which doesn’t answer right now. Reload the page in a moment.
			</p>
		);
	else if (changes && pair && pairFields) {
		const order = (p: Point) => points.indexOf(p);
		const [older, newer] =
			order(selected) > order(pair) ? [selected, pair] : [pair, selected];
		const diff = compareFields(
			older === selected ? selectedFields : pairFields,
			newer === selected ? selectedFields : pairFields,
		);
		body = (
			<>
				<form class="comparehead" method="get" action="/">
					<input type="hidden" name="view" value="history" />
					<input type="hidden" name="id" value={id} />
					<input type="hidden" name="at" value={selected.ref} />
					{rows && <input type="hidden" name="layout" value="rows" />}
					<input type="hidden" name="mode" value="changes" />
					<label for="historyCompare">Compare with</label>
					<span class="selectwrap">
						<select id="historyCompare" name="with">
							{options.map((p) => (
								<option value={p.ref} selected={p === pair}>
									{p === live
										? "Published version"
										: p === previous
											? "Previous version"
											: brief(p.label, 48)}{" "}
									· {p.version === null ? "not saved yet" : "version " + p.version}
								</option>
							))}
						</select>
						<Icon name="chevron-down" />
					</span>
					<button type="submit" class="outline">
						Compare
					</button>
				</form>
				<div>
					<div class="legend">
						<b>{older.label}</b>
						<Icon name="chevron-right" />
						<b>{newer.label}</b>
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
						<div class={"diffbox" + (diff.lines.length > 999 ? " long" : "")}>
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
				audience={
					selected !== live ? (
						<>
							<Icon name="lock" /> Only you{isDraft ? "" : " and co-editors"}
						</>
					) : open ? (
						<a href={"/public/articles/" + encodeURIComponent(id)}>Public</a>
					) : (
						<>
							<Icon name="lock" /> Team only
						</>
					)
				}
				written={selected.at === null ? null : times.stamp(selected.at)}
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
	const postHref =
		"/?view=history&id=" + encodeURIComponent(id) + (rows ? "&layout=rows" : "");
	const behind = state.base !== state.head;
	const action = isDraft ? (
		behind ? (
			<a
				class="fill hist-cta"
				href={editHref}
				title="Somebody saved a newer version. Combine it with your text in the editor before saving."
			>
				Combine in the editor
			</a>
		) : (
			<form class="hist-cta" method="post" action={postHref}>
				<input type="hidden" name="action" value="checkpoint" />
				<input type="hidden" name="head" value={String(state.head)} />
				<input type="hidden" name="revision" value={String(state.revision)} />
				<input type="hidden" name="key" value={crypto.randomUUID()} />
				<button type="submit" class="fill" title="Save a new version">
					<Glyph name="flag" />
					Save
				</button>
			</form>
		)
	) : !selectedFields || sameFields(selectedFields, state.fields) ? null : (
		<a
			class="outline hist-cta"
			href={editHref + "&restore=" + selected.version}
			title="Put this version in the editor. Save to keep it."
		>
			<Glyph name="history" />
			Restore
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
					<strong>{selected.label}</strong>
					<span class="push">
						History <Icon name="chevron-down" />
					</span>
				</a>
			)}
			<section
				id="historyBody"
				aria-label={changes ? "Changes" : "Preview"}
				tabindex={0}
				data-outlet="version"
				data-query="at with mode compare"
			>
				<div class="proof-page">
					{body}
					{selected.notes && !rows && (
						<div class="checkpoint-note">
							<Glyph name="flag" />
							<div>
								<strong>{selected.label}</strong>
								<p>{selected.notes}</p>
								<small>
									{selected.name} · {stamp(selected.at)}
								</small>
							</div>
						</div>
					)}
				</div>
			</section>
		</>
	);
	let lastDate = "";
	const timeline = (
		<>
			<div class="time-head">
				<div class="between">
					<h2 id="historyTitle">Post history</h2>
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
			</div>
			<ol
				class="rail-scroll"
				aria-labelledby="historyTitle"
				data-outlet="timeline"
				data-query="comment"
			>
				{points.map((p) => {
					const date = times.day(p.at ?? now);
					const heading = date !== lastDate;
					lastDate = date;
					const chosen = p === selected;
					const open = chosen && !folded;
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
									"event" +
									(p.kind === "draft" ? " is-unsaved" : p.comment ? "" : " is-plain") +
									(open ? " chosen" : "")
								}
							>
								<a
									class="point"
									href={query({
										at: p === points[0] ? null : p.ref,
										with: null,
										fold: rows && open ? "1" : null,
									})}
									aria-current={chosen ? "true" : undefined}
									aria-expanded={rows ? String(open) : undefined}
								>
									<span class="event-icon">
										<Glyph name={glyph(p)} />
									</span>
									<span class="event-copy">
										<span class="event-title">{p.label}</span>
										<span class="visually-hidden">{", " + stamp(p.at)}</span>
										<span class="event-meta">
											{who && <Portrait person={who} />}
											{p.name && <bdi>{p.name}</bdi>}
											{p.at !== null && (
												<>
													<i />
													{times.clock(p.at)}
												</>
											)}
											{p.version !== null ? (
												<>
													<i />
													<span>Version {p.version}</span>
												</>
											) : (
												<span>Only you can see this</span>
											)}
											{numbers(p)}
											{p === live && <span class="live">Published</span>}
										</span>
										{p.notes && rows && (
											<span class="event-note">{p.notes}</span>
										)}
									</span>
									{rows && (
										<>
											<Icon name={open ? "chevron-down" : "chevron-right"} />
										</>
									)}
								</a>
								{p.version !== null &&
									(chosen && commenting ? (
										<form
											class="edit-comment"
											method="post"
											action={postHref}
										>
											<input type="hidden" name="action" value="comment" />
											<input type="hidden" name="version" value={String(p.version)} />
											<input type="hidden" name="notes" value={p.notes} />
											<input
												name="name"
												maxlength={100}
												autocomplete="off"
												aria-label="Comment"
												placeholder="What changed?"
												value={p.comment}
												autofocus
											/>
											<div class="line">
												<button type="submit" class="fill">
													Save comment
												</button>
												<a class="quiet" href={query({})}>
													Cancel
												</a>
											</div>
										</form>
									) : (
										<a
											class="add-comment"
											href={query({ at: p === points[0] ? null : p.ref, with: null, comment: "1" })}
											aria-label={(p.comment ? "Edit comment" : "Add comment") + ", version " + p.version}
											title={p.comment ? "Edit comment" : "Add comment"}
										>
											<Glyph name="pencil" />
										</a>
									))}
								{rows && open && <div id="historyInline">{pane}</div>}
							</li>
						</>
					);
				})}
				<li class="foot">Autosaves are not kept here. Each row is one Save.</li>
			</ol>
		</>
	);
	const notice = params.get("notice") ?? "";
	// The notice stays in the address. This one asks for a reload, so it has to end once the Save has ended.
	const message =
		Object.hasOwn(notices, notice) && (notice !== "checking" || state.pending)
			? notices[notice as keyof typeof notices]
			: null;
	const warn = warnings.includes(notice);
	return shell(
		<div
			id="historyScreen"
			class={(rows ? "rows " : "") + (list ? "is-list" : "")}
			data-post={id}
			data-outlet={
				"history:" + id + (rows ? ":rows" : "") + (list ? ":list" : "")
			}
		>
			{message && (
				<div class="history-notices">
					<p
						class={
							"history-notice" +
							(warn ? " warn" : "")
						}
						role={warn ? "alert" : "status"}
					>
						{message}
					</p>
				</div>
			)}
			{!rows && (
				<section id="historyPane" aria-label="Selected version">
					{pane}
				</section>
			)}
			<section id="historyTimeline" aria-labelledby="historyTitle">
				{rows && (
					<div class="listback">
						{back}
						<span>{state.fields.title || "Untitled draft"}</span>
					</div>
				)}
				{timeline}
			</section>
		</div>,
		{ title: "History of " + (state.fields.title || "Untitled draft") },
	);
}
