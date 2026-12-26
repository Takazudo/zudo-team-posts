import { memberArticles, ArticleError, type Change } from "./domain.js";
import { brief } from "./excerpt.js";
import { deletePost } from "./leaving.js";
import { memberLifecycle } from "./lifecycle.js";
import { memberMedia } from "./media.js";
import {
	type Bindings,
	type Identity,
	writerMark,
	writerOf,
} from "./auth.js";
import { Icon } from "./icons.js";
import { script } from "./assets.js";
import { readableName } from "./studio.js";
import { paths, preferenceCode, writerCode, writerHash } from "./writerbundle.js";

type Articles = ReturnType<typeof memberArticles>;
type Lifecycle = ReturnType<typeof memberLifecycle>;
const blankFields = { title: "", summary: "", topic: "", body: "" };
async function editingState(lifecycle: Lifecycle, api: Articles, id: string) {
	const [state, acl] = await Promise.all([
		lifecycle.draft(id),
		api.editors(id),
	]);
	return { ...state, coEditors: acl.coEditors, sharing: acl.sharing };
}
async function snapshot(api: Articles, id: string) {
	const acl = await api.editors(id);
	const { title, summary, topic, body, first_seq } = await api.read(
		id,
		acl.head,
	);
	const { owner, head: version, coEditors } = acl;
	return {
		id,
		owner,
		version,
		coEditors,
		live: first_seq !== null,
		fields: { title, summary, topic, body: body.replace(/\r\n?/g, "\n") },
	};
}

export async function writingRequest(
	request: Request,
	env: Bindings,
	me: Identity,
) {
	const url = new URL(request.url),
		id = url.searchParams.get("id") ?? "";
	// A text must never be saved under the name of whoever signed in since.
	if ((writerOf(request) || me.id) !== me.id)
		return Response.json({ code: "other" }, { status: 403 });
	const api = memberArticles(env, request, me),
		media = memberMedia(env, request, undefined, me),
		lifecycle = memberLifecycle(env, request, me);
	try {
		if (request.method === "GET") {
			switch (url.searchParams.get("action")) {
				case "session":
					return new Response(null, { status: 204 });
				case "preference":
					return script(request, paths.preference, preferenceCode);
				case "client":
					return script(request, paths.writer, writerCode);
				case "snapshot":
					return Response.json(await snapshot(api, id));
				case "draft":
					return Response.json(await editingState(lifecycle, api, id));
				case "version":
					return Response.json(
						await lifecycle.snapshotOf(id, {
							version: Number(url.searchParams.get("version")),
						}),
					);
				case "assets":
					return Response.json((await media.list()).assets);
				case "members": {
					if ((await api.editors(id)).owner !== me.id)
						throw new ArticleError("unavailable");
					const members = await env.DB.prepare(
						"SELECT id,name FROM user JOIN tp_members USING(id) WHERE role IN ('member','admin') AND id!=? ORDER BY name,id",
					)
						.bind(me.id)
						.all<{ id: string; name: string }>();
					return Response.json(members.results);
				}
				default:
					return new Response(null, { status: 404 });
			}
		}
		const size = Number(request.headers.get("content-length"));
		const json = request.headers.get("content-type") === "application/json";
		// No text of 100,000 characters takes that many bytes.
		if (json && size > 750000)
			throw new ArticleError("invalid", "Body must be at most 100000 characters");
		if (!size || size > 5300000) return new Response(null, { status: 413 });
		if (
			request.headers.get("content-type")?.startsWith("multipart/form-data;")
		) {
			const data = await request.formData(),
				file = data.get("file"),
				small = data.get("small");
			if (!(file instanceof File)) throw new ArticleError("invalid");
			const name = brief(file.name, 100),
				label = readableName(name) ? name : "Image";
			const id = await media.upload(
				file,
				label,
				undefined,
				undefined,
				small instanceof File ? small : undefined,
			);
			return Response.json({ id, label });
		}
		if (!json) return new Response(null, { status: 400 });
		const payload = await request.json();
		if (!payload || typeof payload !== "object")
			throw new ArticleError("invalid");
		const {
			action,
			fields,
			key,
			expected,
			publish,
			target,
			allow,
			revision,
			head,
			base,
			name,
			notes,
			published,
			version,
		} = payload as {
			action: string;
			fields: Change;
			key: string;
			expected: number;
			publish: boolean;
			target: string;
			allow: boolean;
			revision: number;
			head: number;
			base?: number;
			name: string;
			notes: string;
			published: number;
			version: number;
		};
		switch (action) {
			case "sync":
				return Response.json(
					await lifecycle.sync(id || undefined, {
						revision,
						fields,
						key,
						base,
					}),
				);
			case "checkpoint":
				return Response.json(
					await lifecycle.checkpoint(id, { head, revision, name, notes, key }),
				);
			case "publish":
				return Response.json(
					await lifecycle.publish(id, { head, key, published }),
				);
			case "comment":
				return Response.json(await lifecycle.annotate(id, { version, name, notes }));
			case "discard":
				return Response.json(await lifecycle.discard(id));
			case "delete":
				await deletePost(request, env, me, id);
				return Response.json({ id });
			case "withdraw":
				return Response.json(await lifecycle.withdraw(id, { published }));
		}
		// A receipt lookup never replays the mutation. Scope the key to this
		// authenticated member and check current editing rights on the exact version.
		if (action === "receipt" && typeof key === "string") {
			const row = await env.DB.prepare(
				"SELECT post,version FROM tp_requests WHERE owner=? AND client='' AND request_key=?",
			)
				.bind(me.id, key)
				.first<{ post: string; version: number }>();
			if (!row) return Response.json(null);
			if (id && row.post !== id) throw new ArticleError("unavailable");
			const { title, summary, topic, body, first_seq } = await api.read(
				row.post,
				row.version,
			);
			return Response.json({
				id: row.post,
				version: row.version,
				fields: { title, summary, topic, body },
				live: first_seq !== null,
			});
		}
		if (action === "save")
			return Response.json(
				await api.save(fields, { id: id || undefined, key, expected, publish }),
			);
		if (action === "share" && typeof target === "string")
			return Response.json(await api.share(id, target, allow, expected));
		throw new ArticleError("invalid");
	} catch (error) {
		if (error instanceof SyntaxError)
			return new Response(null, { status: 400 });
		if (!(error instanceof ArticleError)) throw error;
		return Response.json(
			{ code: error.code, message: error.message },
			{
				status:
					error.code === "unavailable"
						? 404
						: error.code === "invalid"
							? 400
							: ["setup", "unsaved", "checking", "unread"].includes(error.code)
								? 503
								: 409,
			},
		);
	}
}

export const historyHref = (id: string, compare = false) =>
	"/?view=history&id=" +
	encodeURIComponent(id) +
	(compare ? "&compare=published" : "");
export const settingsHref = (from = "") =>
	"/?view=settings&section=editor" +
	(from ? "&from=" + encodeURIComponent(from) : "");

/** Says whether the text is backed up. It keeps its size, whatever it has to say. */
function Backup({ id }: { id: string }) {
	return (
		<button
			type="button"
			id={id}
			class="backup"
			data-sync-status=""
			data-state="synced"
			aria-haspopup="dialog"
			aria-expanded="false"
		>
			<Icon name="cloud" />
			<Icon name="cloud-off" />
			<span class="visually-hidden">Everything is saved</span>
		</button>
	);
}
function MoreItem({
	name,
	icon,
	label,
	children,
}: {
	name: string;
	icon: Parameters<typeof Icon>[0]["name"];
	label: string;
	children: string;
}) {
	return (
		<button type="button" role="menuitem" data-command={name}>
			<Icon name={icon} />
			<span>
				<strong>{label}</strong>
				<small>{children}</small>
			</span>
		</button>
	);
}

function Choice({
	pref,
	label,
	help,
	options,
}: {
	pref: string;
	label: string;
	help?: string;
	options: [string, string][];
}) {
	const id = "pref-" + pref;
	return (
		<div class="pref-row">
			<div>
				<label for={id}>{label}</label>
				{help && <p>{help}</p>}
			</div>
			<select id={id} data-pref={pref}>
				{options.map(([value, text]) => (
					<option value={value}>{text}</option>
				))}
			</select>
		</div>
	);
}
function Toggle({
	pref,
	label,
	help,
}: {
	pref: string;
	label: string;
	help?: string;
}) {
	const id = "pref-" + pref;
	return (
		<div class="pref-row">
			<div>
				<label for={id}>{label}</label>
				{help && <p>{help}</p>}
			</div>
			<input id={id} type="checkbox" class="switch" data-pref={pref} />
		</div>
	);
}
const sizes = Array.from({ length: 15 }, (_, i) => String(i + 10));
const heights = [
	"1.2",
	"1.3",
	"1.4",
	"1.5",
	"1.6",
	"1.75",
	"1.9",
	"2",
	"2.2",
	"2.4",
];

/** Your account > Editor. Values live in this browser and load in the client. */
export function EditorSettings({
	from,
	inline,
}: {
	from: string;
	inline?: boolean;
}) {
	return (
		<section
			class="personal"
			id={inline ? "editor-settings-panel" : "editor-settings-page"}
			data-editor-settings=""
			aria-labelledby="personal-title"
			hidden={inline}
		>
			<div class="prefs-heading">
				<h1 id="personal-title" tabindex={-1}>
					Your account
				</h1>
				{(from || inline) && (
					<a
						class="back-to-post"
						id="back-to-editor"
						href={
							"/?view=write" + (from ? "&id=" + encodeURIComponent(from) : "")
						}
					>
						<Icon name="chevron-left" />
						Back to editor
					</a>
				)}
			</div>
			<nav class="pref-tabs" aria-label="Sections of your account">
				<a href="/account">
					<Icon name="settings" />
					General
				</a>
				<a href={settingsHref(from)} aria-current="page">
					<Icon name="code" />
					Editor
				</a>
			</nav>
			<div class="prefs-body">
				<fieldset class="prefs-controls" disabled>
					<legend class="visually-hidden">Editor preferences</legend>
					<section class="pref-section">
						<h2>Text</h2>
						<Choice
							pref="family"
							label="Font family"
							options={[
								["mono", "Monospace"],
								["sans", "Sans-serif"],
								["serif", "Serif"],
							]}
						/>
						<Choice
							pref="size"
							label="Font size"
							options={sizes.map((v) => [v, v + " px"])}
						/>
						<Choice
							pref="height"
							label="Line height"
							options={heights.map((v) => [v, v])}
						/>
						<Choice
							pref="spacing"
							label="Editor padding"
							options={[
								["compact", "Compact"],
								["regular", "Standard"],
								["spacious", "Spacious"],
							]}
						/>
					</section>
					<section class="pref-section">
						<h2>Layout</h2>
						<Choice
							pref="layout"
							label="Markdown preview"
							help="Automatic shows both panes when there’s room."
							options={[
								["auto", "Automatic"],
								["tabs", "Tabs"],
							]}
						/>
						<Toggle pref="wrap" label="Wrap long lines" />
						<Toggle pref="numbers" label="Line numbers" />
						<Toggle
							pref="bar"
							label="Status bar"
							help="Show the cursor position and character count."
						/>
					</section>
					<section class="pref-section">
						<h2>Editing</h2>
						<Toggle
							pref="hanging"
							label="Hanging indent"
							help="Align wrapped lines with the text after a list marker."
						/>
						<Toggle
							pref="spell"
							label="Browser spellcheck"
							help="Use your browser’s spelling settings for Markdown."
						/>
						<Toggle
							pref="vim"
							label="Vim mode"
							help="Use Vim keys in Markdown. Type :w to save."
						/>
					</section>
					<section class="pref-section">
						<h2>Autosave</h2>
						<Choice
							pref="delay"
							label="Back up after a pause"
							help="Your text is kept on this device after half a second and backed up at least once a minute while you type."
							options={[
								["1", "1 second"],
								["3", "3 seconds"],
								["10", "10 seconds (default)"],
								["30", "30 seconds"],
							]}
						/>
					</section>
					<div class="pref-reset">
						<button type="button" data-pref-action="reset">
							<Icon name="rotate-ccw" />
							Reset editor settings
						</button>
						<output data-pref-undo="" hidden>
							Editor settings reset.{" "}
							<button type="button" data-pref-action="undo">
								Undo
							</button>
						</output>
					</div>
				</fieldset>
				<section class="pref-preview" aria-labelledby="sample-title">
					<div class="between">
						<h2 id="sample-title">Live preview</h2>
						<output data-pref-saved="">
							<Icon name="check" />
							<span>Saved on this device</span>
						</output>
					</div>
					<div class="sample" data-sample="">
						<div class="caption">
							<span>
								<Icon name="code" /> Markdown
							</span>
							<button type="button" data-pref-action="sample">
								<Icon name="undo" />
								Reset sample
							</button>
						</div>
						<div class="sample-mount" data-sample-mount="" />
						<div class="info" data-sample-bar="">
							<span data-sample-position="">Ln 1, Col 1</span>
							<span data-sample-count="" />
						</div>
					</div>
					<p class="muted">
						Type here to try your settings. The sample is separate from your
						posts.
					</p>
				</section>
			</div>
			{!inline && (
				<>
					<noscript>Enable JavaScript to change editor settings.</noscript>
					<script
						src={paths.writer}
						integrity={writerHash}
						defer
					/>
				</>
			)}
		</section>
	);
}

/** What the editor starts with. Without an id that is a new post. */
export async function editedPost(
	api: Articles,
	lifecycle: Lifecycle,
	id: string,
	me: Identity,
	env: Bindings,
	publicTeam: Promise<boolean>,
) {
	const blank = {
		id: "",
		owner: me.id,
		head: 0,
		base: 0,
		revision: 0,
		published: null,
		coEditors: [] as { id: string; name: string }[],
		fields: blankFields,
		publishedFields: null,
		headFields: null,
	};
	const [initial, open, mark] = await Promise.all([
		id ? editingState(lifecycle, api, id) : blank,
		publicTeam,
		writerMark(env, me.id),
	]);
	return { id, initial, open, mark, own: initial.owner === me.id };
}
export function writingView({
	id,
	initial,
	open,
	mark,
	own,
}: Awaited<ReturnType<typeof editedPost>>) {
	const live = initial.published !== null;
	return (
		<>
			<section
				class="writer"
				data-initial={JSON.stringify(initial)}
				data-writer={mark}
				data-public={open ? "" : undefined}
				aria-label="Write a post"
			>
				<div class="actions line">
					<a href="/?view=drafts" aria-label="Back to my posts">
						<Icon name="chevron-left" />
						<span>Back</span>
					</a>
					<div class="publication">
						<button
							type="button"
							id="state"
							aria-haspopup="menu"
							aria-expanded="false"
							aria-controls="status-menu"
							data-status={live ? "published" : "draft"}
						>
							<span class="status-tag">{live ? "Published" : "Draft"}</span>
							<Icon name="chevron-down" />
						</button>
						<Backup id="backup" />
						<a class="delta-link" id="pending-edits" href={historyHref(id)} hidden>
							Unsaved changes
						</a>
					</div>
					<button type="button" id="share" aria-label="Co-editors">
						<Icon name="users" />
					</button>
					<a
						id="history"
						href={historyHref(id)}
						hidden={!id}
						aria-label="History"
					>
						<Icon name="rotate-ccw" />
						<span>History</span>
					</a>
					<button
						type="button"
						id="more"
						aria-label="More actions"
						aria-haspopup="menu"
						aria-expanded="false"
						aria-controls="more-menu"
					>
						<Icon name="more" />
					</button>
					<button type="button" id="save" aria-disabled="true">
						<Icon name="flag" />
						<span>Save</span>
					</button>
					<button type="button" id="publish" aria-disabled="true">
						<Icon name="send" />
						<span>{live ? "Update" : "Publish"}</span>
					</button>
				</div>
				<div id="more-menu" class="more-menu" role="menu" aria-labelledby="more" hidden>
					<MoreItem name="comment" icon="pencil" label="Save with a comment…">
						Say what changed. You can also add it later in History.
					</MoreItem>
					<MoreItem name="see" icon="compare" label="See unsaved changes">
						Compare the editor with your last save.
					</MoreItem>
					<hr />
					<MoreItem name="discard" icon="discard" label="Discard autosaved changes">
						Throw away what you typed since the last save.
					</MoreItem>
					<MoreItem name="live" icon="undo" label="Go back to the published version">
						Put it in the editor. Your saves stay in History.
					</MoreItem>
					{own && (
						<div data-deletion="" hidden={!initial.head}>
							<hr />
							<MoreItem
								name="delete"
								icon="discard"
								label={`Delete this ${live ? "post" : "draft"}…`}
							>
								With its comments and versions.
							</MoreItem>
						</div>
					)}
				</div>
				<div
					id="status-menu"
					class="status-menu"
					role="menu"
					aria-labelledby="status-heading"
					hidden
				>
					<h2 id="status-heading" role="none">
						Post status
					</h2>
					<button
						type="button"
						role="menuitemradio"
						aria-checked={live ? "false" : "true"}
						data-status-option="draft"
					>
						<span>
							<span class="status-tag" data-status="draft">
								Draft
							</span>
							<small>Only you and co-editors can read it.</small>
						</span>
						<Icon name="check" />
					</button>
					<button
						type="button"
						role="menuitemradio"
						aria-checked={live ? "true" : "false"}
						data-status-option="published"
					>
						<span>
							<span class="status-tag" data-status="published">
								Published
							</span>
							<small>
								{open
									? "Anyone can read it. Team members can comment."
									: "Team members can read and comment."}
							</small>
						</span>
						<Icon name="check" />
					</button>
					<div class="publication-links">
						<a
							role="menuitem"
							id="view-published-menu"
							href={"/?view=post&id=" + encodeURIComponent(id)}
						>
							<Icon name="eye" />
							View published post
						</a>
						<a role="menuitem" id="compare-menu" href={historyHref(id, true)}>
							<Icon name="pencil" />
							Compare unpublished changes
						</a>
					</div>
				</div>
				<div class="meta">
					<textarea
						rows={1}
						id="title"
						aria-label="Post title"
						placeholder="Post title"
						maxlength={240}
					>
						{initial.fields.title}
					</textarea>
					<input
						id="topic"
						aria-label="Topic"
						placeholder="Topic"
						maxlength={80}
						value={initial.fields.topic}
					/>
					<datalist id="topics">
						<option value="Team">Team</option>
						<option value="Engineering">Engineering</option>
						<option value="Design">Design</option>
					</datalist>
					<textarea
						id="summary"
						aria-label="Summary"
						placeholder="Short summary for the feed and Slack (optional)"
						rows={1}
						maxlength={600}
					>
						{initial.fields.summary}
					</textarea>
				</div>
				<div id="desk" data-spacing="regular">
					<div class="tools">
						<div class="format">
							<button type="button" id="heading" aria-label="H₂ Heading">
								H₂
							</button>
							<button type="button" id="bold" aria-label="Bold">
								<Icon name="bold" />
							</button>
							<button type="button" id="italic" aria-label="Italic">
								<Icon name="italic" />
							</button>
							<button type="button" id="list" aria-label="List">
								<Icon name="list" />
							</button>
							<button type="button" id="code" aria-label="Code block">
								<Icon name="code" />
							</button>
							<button type="button" id="assets" aria-label="Insert image">
								<Icon name="images" />
							</button>
							<button type="button" id="undo" aria-label="Undo">
								<Icon name="undo" />
							</button>
							<button type="button" id="redo" aria-label="Redo">
								<Icon name="redo" />
							</button>
						</div>
						<div class="focus-meta">
							<strong id="focus-title" />
							<span class="status-tag" id="focus-status" />
							<span class="delta-link" id="focus-pending" hidden />
						</div>
						<div class="modes">
							<button type="button" id="write">
								Write
							</button>
							<button type="button" id="preview">
								Preview
							</button>
						</div>
						<div class="options">
							<a
								id="notation"
								href="https://zudo-team-posts.zudolab.dev/notation.html"
								target="_blank"
								rel="noreferrer"
								aria-label="Markdown guide (new tab)"
								title="Markdown guide"
							>
								<Icon name="help" />
							</a>
							<Backup id="focus-sync" />
							<button type="button" id="quick" aria-disabled="true">
								<Icon name="flag" />
								<span>Save</span>
							</button>
							<a
								id="editor-settings"
								href={settingsHref(id)}
								aria-label="Editor settings"
								title="Editor settings"
							>
								<Icon name="settings" />
							</a>
							<button type="button" id="zoom" aria-label="Maximize editor">
								<Icon name="maximize" />
								<Icon name="restore" />
							</button>
						</div>
					</div>
					<div class="panes">
						<div id="source">
							<div class="caption">
								<Icon name="code" /> Markdown
							</div>
							<div id="mount" />
						</div>
						<hr
							id="divider"
							aria-controls="source render"
							tabindex={0}
							aria-label="Markdown width"
							aria-orientation="vertical"
							aria-valuemin={20}
							aria-valuemax={80}
							aria-valuenow={50}
						/>
						<div id="render">
							<div class="caption">
								<Icon name="eye" /> Preview
							</div>
							<section id="paper" tabindex={0} aria-label="Article preview" />
						</div>
					</div>
					<div class="info">
						<span id="position" />
						<output id="notice" />
						<span id="count" />
					</div>
					{/* In here, because everything outside is out of reach while the editor is maximized. */}
					<form id="comment-form" class="comment-form" hidden>
						<label>
							<span data-title="">What changed?</span>
							<input
								name="comment"
								maxlength={100}
								autocomplete="off"
								placeholder="Optional"
							/>
						</label>
						<div class="line">
							<small>Enter saves, also when it’s empty</small>
							<button type="submit" class="primary push">
								Save
							</button>
						</div>
					</form>
					<section id="messages" class="toasts" aria-label="Messages" aria-live="polite">
						<template id="message">
							<div class="toast">
								<Icon name="check" />
								<Icon name="alert" />
								<div>
									<strong />
									<p />
									<div class="toast-actions" />
								</div>
								<button type="button" data-close="" aria-label="Close message">
									<Icon name="x" />
								</button>
							</div>
						</template>
					</section>
					<dialog id="choices" aria-labelledby="prompt">
						<h2 id="prompt">Draft options</h2>
						<div id="answers" />
						<form method="dialog">
							<button type="submit">Cancel</button>
						</form>
					</dialog>
				</div>
				<div class="hint">
					<Icon name="lock" />
					<span id="hint">
						Only you can see this draft.
					</span>
					<a
						id="view-published"
						class="view-post"
						aria-label="View published post"
						href={"/?view=post&id=" + encodeURIComponent(id)}
						hidden={!live}
					>
						<Icon name="eye" />
						<span>View published post</span>
					</a>
					<button id="fresh" type="button">
						New draft
					</button>
				</div>
				<div
					id="sync-panel"
					class="sync-panel"
					role="dialog"
					tabindex={-1}
					aria-labelledby="sync-panel-title"
					hidden
				>
					<h2 id="sync-panel-title">Autosave</h2>
					<output id="sync-caption" />
					<label>
						Back up after a pause
						<select id="sync-delay">
							<option value="1">1 second</option>
							<option value="3">3 seconds</option>
							<option value="10">10 seconds (default)</option>
							<option value="30">30 seconds</option>
						</select>
					</label>
					<p class="muted">
						Your text is kept on this device after half a second. While you
						type, it’s backed up at least once a minute. Only you can see it
						until you save.
					</p>
					<button type="button" id="sync-now">
						<Icon name="refresh-cw" />
						Back up now
					</button>
				</div>
				<noscript>Enable JavaScript to edit this post.</noscript>
				<script
					src={paths.writer}
					integrity={writerHash}
					defer
				/>
			</section>
			<EditorSettings from={id} inline />
		</>
	);
}
