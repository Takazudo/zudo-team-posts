import type { Bindings, Identity } from "./auth.js";
import { Elements } from "./blocks.js";
import {
	commentBlocks,
	commentLimit,
	commentScript,
	commentView,
} from "./commentmarkup.js";
import { ArticleError } from "./content.js";
import { Icon } from "./icons.js";
import { memberLifecycle, type Comment } from "./lifecycle.js";
import { Portrait } from "./studio.js";
import { commentHash } from "./writerbundle.js";

export function when(recorded: number) {
	const date = new Date(recorded * 1000);
	const minutes = Math.max(
		0,
		Math.floor((Date.now() - date.getTime()) / 60000),
	);
	const label =
		minutes < 1
			? "Just now"
			: minutes < 60
				? minutes + "m ago"
				: minutes < 1440
					? Math.floor(minutes / 60) + "h ago"
					: date.toLocaleDateString("en-US", {
							month: "short",
							day: "numeric",
							timeZone: "UTC",
							year:
								date.getUTCFullYear() === new Date().getUTCFullYear()
									? undefined
									: "numeric",
						});
	return (
		<time datetime={date.toISOString()} title={date.toUTCString()}>
			{label}
		</time>
	);
}
const avatar = (id: string, image: string | null) =>
	image ? "/account?image=" + encodeURIComponent(id) : undefined;

export function CommentItem({ c }: { c: Comment }) {
	return (
		<div class="message" id={"comment-" + c.id} tabindex={-1}>
			<Portrait
				fallback="user-round"
				person={{
					id: c.author,
					name: c.name,
					image: avatar(c.author, c.avatar),
				}}
			/>
			<div>
				<div class="line">
					<b>
						<bdi>{c.name}</bdi>
					</b>
					{!!c.isOwner && <span class="by-author">Author</span>}
					{when(c.recorded)}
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
	me,
	draft = "",
	problem,
}: {
	post: string;
	comments: Comment[];
	me: Identity;
	draft?: string;
	problem?: string;
}) {
	return (
		<section id="comments" class="comments" aria-labelledby="comments-title">
			<div class="between">
				<h2 id="comments-title">
					Comments <span data-comment-count="">{comments.length}</span>
				</h2>
				<small>
					<Icon name="lock" /> Team members
				</small>
			</div>
			<div id="thread" data-thread="">
				{comments.map((c) => (
					<CommentItem c={c} />
				))}
				{!comments.length && <p class="no-comments">No comments yet.</p>}
			</div>
			<form
				id="answer"
				method="post"
				action={"/?view=post&id=" + encodeURIComponent(post) + "#answer"}
				data-comment-form=""
				data-member={me.id}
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
						aria-describedby="comment-help"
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
						<small id="comment-help">Markdown · ⌘ / Ctrl + Enter to post</small>
						<output data-comment-status="" role={problem ? "alert" : undefined}>
							{problem}
						</output>
						<button type="submit" class="fill" name="action" value="comment">
							Post comment
						</button>
					</div>
					<input type="hidden" name="id" value={post} />
					<input type="hidden" name="key" value={crypto.randomUUID()} />
				</div>
			</form>
			<script
				src={commentScript}
				integrity={commentHash}
				defer
				data-zfb-rerun=""
			/>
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
