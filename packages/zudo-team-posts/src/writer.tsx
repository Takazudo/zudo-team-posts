import { memberArticles, ArticleError, type Change } from "./domain.js";
import { memberMedia } from "./media.js";
import type { Bindings, Identity } from "./auth.js";
import { Icon } from "./icons.js";
import { preferenceCode, writerCode, writerHash } from "./writerbundle.js";

type Articles = ReturnType<typeof memberArticles>;
async function snapshot(api: Articles, id: string) {
	const acl = await api.editors(id);
	const { title, summary, topic, body, first_seq } = await api.read(
		id,
		acl.version,
	);
	return {
		id,
		...acl,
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
	const api = memberArticles(env, request),
		media = memberMedia(env, request);
	try {
		if (request.method === "GET") {
			switch (url.searchParams.get("action")) {
				case "preference":
				case "client":
					return new Response(
						url.searchParams.get("action") === "preference"
							? preferenceCode
							: writerCode,
						{
							headers: { "Content-Type": "text/javascript; charset=utf-8" },
						},
					);
				case "snapshot":
					return Response.json(await snapshot(api, id));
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
		if (!size || size > 5300000) return new Response(null, { status: 413 });
		if (
			request.headers.get("content-type")?.startsWith("multipart/form-data;")
		) {
			const data = await request.formData(),
				file = data.get("file");
			if (!(file instanceof File)) throw new ArticleError("invalid");
			const label = file.name.slice(0, 100);
			return Response.json({ id: await media.upload(file, label), label });
		}
		if (
			request.headers.get("content-type") !== "application/json" ||
			size > 750000
		)
			return new Response(null, { status: 400 });
		const payload = await request.json();
		if (!payload || typeof payload !== "object")
			throw new ArticleError("invalid");
		const { action, fields, key, expected, publish, target, allow } =
			payload as {
				action: string;
				fields: Change;
				key: string;
				expected: number;
				publish: boolean;
				target: string;
				allow: boolean;
			};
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
							: 409,
			},
		);
	}
}

export async function writingView(api: Articles, id: string, me: Identity) {
	const initial = id
		? await snapshot(api, id)
		: {
				id: "",
				owner: me.id,
				version: 0,
				live: false,
				coEditors: [],
				fields: { title: "", summary: "", topic: "", body: "" },
			};
	return (
		<section
			class="writer"
			data-initial={JSON.stringify(initial)}
			aria-label="Write a post"
		>
			<div class="actions line">
				<a href="/?view=drafts" aria-label="Back to drafts">
					<Icon name="chevron-left" />
					<span>Back</span>
				</a>
				<span id="state">
					{id ? "Version " + initial.version : "New draft"}
				</span>
				<button type="button" id="share" aria-label="Co-editors">
					<Icon name="users" />
				</button>
				<button type="button" id="save">
					Save draft
				</button>
				<button type="button" id="publish">
					{initial.live ? "Update" : "Publish"}
				</button>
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
			<div id="desk">
				<div class="tools">
					<div class="format">
						<button type="button" id="heading" aria-label="Heading">
							H₂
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
					<div class="modes">
						<button type="button" id="write">
							Write
						</button>
						<button type="button" id="preview">
							Preview
						</button>
					</div>
					<div class="options">
						<button
							type="button"
							id="quick"
							aria-label="Save draft"
							title="Save draft"
						>
							<Icon name="save" />
							<span>Save draft</span>
						</button>
						<button type="button" id="vim" title="Vim mode">
							Vim
						</button>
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
				<dialog id="choices" aria-labelledby="prompt">
					<h2 id="prompt">Draft options</h2>
					<div id="answers" />
					<form method="dialog">
						<button type="submit">Cancel</button>
					</form>
				</dialog>
			</div>
			<div class="hint">
				<Icon name="lock" /> Team editor{" "}
				<span id="hint">Drafts stay private until shared.</span>
				<a
					id="history"
					hidden={!id}
					href={
						"/?view=post&id=" +
						encodeURIComponent(id) +
						"&revision=" +
						initial.version
					}
				>
					History
				</a>
				<button id="fresh" type="button">
					New draft
				</button>
			</div>
			<noscript>Enable JavaScript to edit this post.</noscript>
			<script src={"/?view=write&action=client"} integrity={writerHash} defer />
		</section>
	);
}
