import { closer, DialogHeading, opener } from "./administration.js";
import type { Bindings, Identity } from "./auth.js";
import { Elements } from "./blocks.js";
import {
	commentBlocks,
	commentLimit,
	commentView,
} from "./commentmarkup.js";
import { ArticleError } from "./content.js";
import { brief, plainText } from "./excerpt.js";
import { Icon } from "./icons.js";
import { commentPart, memberLifecycle, type Comment } from "./lifecycle.js";
import { Portrait } from "./studio.js";
import type { Times } from "./time.js";
import { commentHash, paths } from "./writerbundle.js";

const avatar = (id: string, image: string | null) =>
	image ? "/account?image=" + encodeURIComponent(id) : undefined;

/** Headings in a post have ids in lower case, so ids around it need a capital letter. */
export const commentsPlace = "#postComments";
/** A post with its newest comments, or with those that many parts before them. */
export const discussion = (post: string, part = 1) =>
	"/?view=post&id=" +
	encodeURIComponent(post) +
	(part > 1 ? "&comments=" + part : "");

/** The button and dialog that delete a comment. */
function DeleteComment({ c, own }: { c: Comment; own: boolean }) {
	const dialog = "delete-" + c.id;
	return (
		<div class="account">
			<button
				class="icon-button"
				aria-label={own ? "Delete your comment" : "Delete the comment by " + c.name}
				title="Delete"
				{...opener(dialog)}
			>
				<Icon name="discard" />
			</button>
			<dialog id={dialog} class="ask" aria-labelledby={dialog + "-title"}>
				<form method="post" data-stay="commentsTitle">
					<DialogHeading id={dialog} title="Delete this comment?" />
					<input type="hidden" name="id" value={c.id} />
					<div class="fields">
						<strong>{brief(plainText(c.body))}</strong>
						<p>
							{!own && (
								<>
									<bdi>{c.name}</bdi> wrote it.{" "}
								</>
							)}
							It goes for everybody. This can’t be undone.
						</p>
					</div>
					<div class="line dialog-actions">
						<button {...closer(dialog)} autofocus>
							Keep comment
						</button>
						<button
							class="danger-fill"
							type="submit"
							name="action"
							value="delete-comment"
						>
							Delete comment
						</button>
					</div>
				</form>
			</dialog>
		</div>
	);
}

export function CommentItem({
	c,
	times,
	me,
}: {
	c: Comment;
	times: Times;
	me: Identity;
}) {
	const own = c.author === me.id;
	return (
		<div
			class="message"
			id={"comment-" + c.id}
			data-key={c.key ?? undefined}
			tabindex={-1}
		>
			<Portrait
				fallback="user-round"
				person={{
					id: c.author,
					name: c.name,
					image: avatar(c.author, c.avatar),
				}}
			/>
			<div>
				<div class="comment-head">
					<div class="line">
						<b>
							<bdi>{c.name}</bdi>
						</b>
						{!!c.isOwner && <span class="by-author">Author</span>}
						{times.ago(c.recorded)}
					</div>
					{(own || me.role === "admin") && <DeleteComment c={c} own={own} />}
				</div>
				<div class="comment-body">
					<Elements of={commentView(c.body)} />
				</div>
			</div>
		</div>
	);
}

/** Member-only discussion under a published article. */
export function CommentSection({
	post,
	comments,
	part,
	me,
	times,
	draft = "",
	author = me.id,
	requestKey = crypto.randomUUID(),
	problem,
}: {
	post: string;
	comments: Comment[];
	part: number;
	me: Identity;
	times: Times;
	draft?: string;
	/** Who wrote the draft. */
	author?: string;
	/** The key of a draft that may have been posted already. */
	requestKey?: string;
	problem?: string;
}) {
	const total = comments[0]?.total ?? 0;
	const other = (to: number, label: string) => (
		<p class="more-comments">
			<a class="outlined" href={discussion(post, to) + commentsPlace}>
				{label}
			</a>
		</p>
	);
	return (
		<section id="postComments" class="comments" aria-labelledby="commentsTitle">
			{/* Links to the comments that people saved earlier lead here. */}
			<div id="comments" class="between">
				<h2 id="commentsTitle" tabindex={-1}>
					Comments <span data-comment-count="">{total}</span>
				</h2>
				<small>
					<Icon name="lock" /> Team members
				</small>
			</div>
			{part * commentPart < total && other(part + 1, "Older comments")}
			<div data-thread="">
				{comments.map((c) => (
					<CommentItem c={c} times={times} me={me} />
				))}
				{!comments.length && <p class="no-comments">No comments yet.</p>}
			</div>
			{part > 1 ? (
				other(part - 1, "Newer comments")
			) : (
				<>
					<form
						id="newComment"
						method="post"
						action={"/?view=post&id=" + encodeURIComponent(post) + "#newComment"}
						data-comment-form=""
						data-post={post}
					>
						<Portrait
							fallback="user-round"
							person={{ id: me.id, name: me.name, image: avatar(me.id, me.avatar) }}
						/>
						<div class="composer" data-preview="false">
							<div class="comment-modes" hidden>
								<button type="button" data-mode="write" aria-pressed="true">
									Write
								</button>
								<button type="button" data-mode="preview" aria-pressed="false">
									Preview
								</button>
							</div>
							<textarea
								name="body"
								rows={3}
								required
								maxlength={commentLimit}
								aria-label="Write a comment"
								aria-describedby="commentHelp"
								placeholder="Write a comment…"
							>
								{draft}
							</textarea>
							<div class="comment-mount" hidden />
							<section
								class="comment-body comment-preview"
								tabindex={0}
								aria-label="Comment preview"
								hidden
							/>
							<div class="comment-bar" hidden>
								<span data-comment-mode="" />
								<span data-comment-length="">0 / 3,000</span>
							</div>
							<div class="between">
								<small id="commentHelp">Markdown · ⌘ / Ctrl + Enter to post</small>
								<output data-comment-status="" role={problem ? "alert" : undefined}>
									{problem}
								</output>
								<button type="submit" class="fill" name="action" value="comment">
									Post comment
								</button>
							</div>
							<input type="hidden" name="id" value={post} />
							<input type="hidden" name="as" value={author} />
							<input type="hidden" name="key" value={requestKey} />
						</div>
					</form>
					<script
						src={paths.comment}
						integrity={commentHash}
						defer
						data-zfb-rerun=""
					/>
				</>
			)}
		</section>
	);
}

/**
 * Counts of visible comments for published posts, for an active member only.
 * Guests, agents and revoked members never reach this query.
 */
export async function commentCounts(
	env: Bindings,
	member: string,
	ids: string[],
) {
	const counts = new Map<string, number>();
	if (!ids.length) return counts;
	const rows = await env.DB.prepare(
		`SELECT c.post,count(*) n FROM tp_comments c JOIN tp_posts p ON p.id=c.post AND p.published IS NOT NULL
 WHERE c.post IN (SELECT value FROM json_each(?2))
 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?1 AND role IN ('member','admin')) GROUP BY c.post`,
	)
		.bind(member, JSON.stringify(ids.slice(0, 100)))
		.all<{ post: string; n: number }>();
	for (const row of rows.results) counts.set(row.post, row.n);
	return counts;
}

/**
 * Posts a comment. Validates with the shared comment grammar first, so the
 * stored body always renders exactly as the composer preview showed it.
 */
export async function postComment(
	env: Bindings,
	request: Request,
	me: string,
	post: string,
	body: string,
	key: string,
) {
	commentBlocks(body);
	const lifecycle = memberLifecycle(env, request);
	const { id } = await lifecycle.comment(post, { body, key });
	// Same visibility as memberLifecycle.comments, read by id so long threads still answer.
	const posted = await env.DB.prepare(
		`SELECT c.id,c.author,u.name,CASE WHEN m.role!='revoked' THEN m.avatar END avatar,c.body,c.recorded,c.author=p.owner isOwner,
 (SELECT count(*) FROM tp_comments t WHERE t.post=c.post) total
 FROM tp_comments c JOIN tp_posts p ON p.id=c.post AND p.published IS NOT NULL
 JOIN user u ON u.id=c.author JOIN tp_members m ON m.id=c.author
 WHERE c.id=?2 AND c.post=?3 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?1 AND role IN ('member','admin'))`,
	)
		.bind(me, id, post)
		.first<Comment & { total: number }>();
	if (!posted) throw new ArticleError("unavailable");
	const { total, ...comment } = posted;
	return { id, count: total, comment };
}

export function commentFailure(error: unknown) {
	if (error instanceof ArticleError) {
		const status =
			error.code === "invalid" ? 400 : error.code === "unavailable" ? 404 : 409;
		const message =
			error.code === "replay"
				? "This comment was already sent with different text. Post it again."
				: error.code === "unavailable"
					? "Comments are unavailable for this post."
					: error.message;
		return { status, error: error.code, message };
	}
	return {
		status: 503,
		error: "unavailable",
		message: "Could not post the comment. Your text is kept here.",
	};
}
