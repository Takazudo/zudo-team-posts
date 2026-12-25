import {
	alone,
	closer,
	DialogHeading,
	HandOverButton,
	nobody,
	opener,
	type RosterRow,
	stuck,
} from "./administration.js";
import { type Bindings, type Identity, sameOrigin } from "./auth.js";
import { ArticleError } from "./content.js";
import { startAgain } from "./githistory.js";
import { Icon } from "./icons.js";
import { pictureFiles } from "./media.js";
import { report } from "./report.js";
import { formerMember, StudioMark } from "./studio.js";
import { bringTextsBack } from "./texts.js";

/** What deleting the account of a member would affect. */
export interface Leaving {
	email: string;
	/** Published posts, the ones written by AI agents included. */
	published: number;
	/** Drafts that a co-editor works on. They follow the choice for the posts. */
	sharedDrafts: number;
	/** How many of both have a co-editor. */
	shared: number;
	/** Drafts nobody else can open. They always go. */
	drafts: number;
}
/** Whether somebody else can edit the post `p`. */
const coEdited = `EXISTS(SELECT 1 FROM tp_editors e JOIN tp_members m ON m.id=e.member
 WHERE e.post=p.id AND e.member!=p.owner AND m.role!='revoked')`;
/** Whether the author of the post `p` deleted the account. */
export const orphaned =
	"EXISTS(SELECT 1 FROM tp_members o WHERE o.id=p.owner AND o.deleted IS NOT NULL)";
/** Posts of a deleted author that only the member `?1` can still edit. */
const lastHands = `${orphaned}
 AND EXISTS(SELECT 1 FROM tp_editors WHERE post=p.id AND member=?1)
 AND NOT EXISTS(SELECT 1 FROM tp_editors e JOIN tp_members m ON m.id=e.member
 WHERE e.post=p.id AND e.member!=?1 AND m.role!='revoked')`;
export async function leaving(
	env: Bindings,
	member: string,
): Promise<Leaving | undefined> {
	const row = await env.DB.prepare(
		`SELECT u.email,EXISTS(SELECT 1 FROM tp_trash WHERE kind='picture') trash,
 count(CASE WHEN live THEN 1 END) published,
 count(CASE WHEN co AND NOT live THEN 1 END) sharedDrafts,count(CASE WHEN co THEN 1 END) shared,
 count(CASE WHEN NOT co AND NOT live THEN 1 END)+(SELECT count(*) FROM tp_posts p WHERE p.published IS NULL AND ${lastHands}) drafts
 FROM user u LEFT JOIN (SELECT p.owner,p.published IS NOT NULL live,${coEdited} co FROM tp_posts p WHERE p.owner=?1) p ON p.owner=u.id
 WHERE u.id=?1 GROUP BY u.id`,
	)
		.bind(member)
		.first<Leaving & { trash: number }>();
	if (!row) return undefined;
	const { trash, ...facts } = row;
	// Finishes what an interrupted deletion left.
	if (trash) await emptyTrash(env);
	return facts;
}

export type PostsChoice = "keep" | "delete";
export const postsChoice = (value: string): PostsChoice | null =>
	value === "keep" || value === "delete" ? value : null;

/** Every version that goes: those of whole posts, and the ones after the published one of kept posts. */
const versions = `SELECT v.seq FROM tp_erasing e CROSS JOIN tp_versions v ON v.post=e.post JOIN tp_posts p ON p.id=v.post
 WHERE e.whole=1 OR v.version>p.published`;
const gone = "(SELECT post FROM tp_erasing WHERE whole=1)";
const touched = "(SELECT post FROM tp_erasing)";
const mine = "(SELECT email FROM user WHERE id=?1)";
/**
 * Lists every generation of the Git repositories of the posts that a deletion touches.
 * Only a post with an old optional copy, listed in tp_git_repos, has a generation 0.
 */
export const repositoriesToTrash = `WITH RECURSIVE every(key,generation,oldest) AS (
 SELECT repository_key,max(generation),min(oldest) FROM (SELECT post,repository_key,generation,1 oldest FROM tp_repositories
  UNION ALL SELECT post,repository_key,generation,0 FROM tp_git_repos) WHERE post IN ${touched} GROUP BY repository_key
 UNION ALL SELECT key,generation-1,oldest FROM every WHERE generation>oldest)
 INSERT OR IGNORE INTO tp_trash(kind,name) SELECT 'repository',key||'/'||generation FROM every`;
/** Erases the posts listed in tp_erasing, in the order that foreign keys need. */
const erasePosts = [
	`DELETE FROM tp_references WHERE revision IN (${versions})`,
	`DELETE FROM tp_checkpoints WHERE revision IN (${versions})`,
	`DELETE FROM tp_outbox WHERE revision IN (${versions})`,
	`UPDATE tp_public_log SET revision=NULL WHERE revision IN (${versions})`,
	`DELETE FROM tp_requests WHERE post IN ${gone}`,
	`DELETE FROM tp_draft_requests WHERE post IN ${touched}`,
	`DELETE FROM tp_drafts WHERE post IN ${touched}`,
	`DELETE FROM tp_saves WHERE post IN ${touched}`,
	`DELETE FROM tp_pending WHERE post IN ${touched}`,
	`DELETE FROM tp_publications WHERE post IN ${gone}`,
	`DELETE FROM tp_comments WHERE post IN ${gone}`,
	`DELETE FROM tp_inbox WHERE post IN ${gone}`,
	`DELETE FROM tp_stars WHERE post IN ${gone}`,
	`DELETE FROM tp_bookmarks WHERE post IN ${gone}`,
	`DELETE FROM tp_editors WHERE post IN ${gone}`,
	`DELETE FROM tp_sharing WHERE post IN ${gone}`,
	`DELETE FROM tp_editor_changes WHERE post IN ${gone}`,
	repositoriesToTrash,
	`DELETE FROM tp_git_tokens WHERE repository_key IN (SELECT repository_key FROM tp_repositories WHERE post IN ${touched})`,
	`DELETE FROM tp_git_repos WHERE post IN ${touched}`,
	`DELETE FROM tp_commits WHERE post IN ${touched}`,
	`DELETE FROM tp_repositories WHERE post IN ${gone}`,
	// What stays of a shortened post goes to a new repository. A push that still runs loses its lease.
	`UPDATE tp_repositories SET ${startAgain},lease=NULL,leased=NULL WHERE post IN ${touched}`,
	`DELETE FROM tp_versions WHERE seq IN (${versions})`,
	`UPDATE tp_posts SET head=published WHERE id IN (SELECT post FROM tp_erasing WHERE whole=0)`,
	`DELETE FROM tp_posts WHERE id IN ${gone}`,
];
const departed = "(SELECT id FROM tp_members WHERE deleted IS NOT NULL)";
/** Erases what people with deleted accounts owned and no post uses any more. */
const eraseLeftovers = [
	`DELETE FROM tp_companions WHERE owner IN ${departed} AND id NOT IN (SELECT companion FROM tp_posts WHERE companion IS NOT NULL)`,
	`INSERT OR IGNORE INTO tp_trash(kind,name) SELECT 'picture',id FROM tp_assets WHERE owner IN ${departed}
 AND NOT EXISTS(SELECT 1 FROM tp_references WHERE asset=tp_assets.id)
 AND NOT EXISTS(SELECT 1 FROM tp_companions WHERE image=tp_assets.id)
 AND NOT EXISTS(SELECT 1 FROM tp_drafts WHERE instr(body,'asset:'||tp_assets.id))
 AND NOT EXISTS(SELECT 1 FROM tp_pending WHERE instr(body,'asset:'||tp_assets.id))
 AND NOT EXISTS(SELECT 1 FROM tp_saves WHERE instr(body,'asset:'||tp_assets.id))`,
	`DELETE FROM tp_assets WHERE owner IN ${departed} AND id IN (SELECT name FROM tp_trash WHERE kind='picture')`,
	"DELETE FROM tp_erasing",
];
/** Erases the member `?1`, after the posts. */
const eraseMember = [
	"DELETE FROM tp_requests WHERE owner=?1",
	"DELETE FROM tp_draft_requests WHERE member=?1",
	"DELETE FROM tp_drafts WHERE member=?1",
	"DELETE FROM tp_saves WHERE actor=?1",
	"DELETE FROM tp_inbox WHERE member=?1",
	"DELETE FROM tp_stars WHERE member=?1",
	"DELETE FROM tp_bookmarks WHERE collection IN (SELECT id FROM tp_collections WHERE owner=?1)",
	"DELETE FROM tp_collections WHERE owner=?1",
	"DELETE FROM tp_editors WHERE member=?1",
	"DELETE FROM tp_git_tokens WHERE member=?1",
	// The owner chose these two, and only the owner ever saw them.
	"UPDATE tp_assets SET label='Image',folder='' WHERE owner=?1",
	`UPDATE tp_invitations SET cancelled=unixepoch() WHERE issuer=?1
 AND accepted IS NULL AND cancelled IS NULL AND expires>unixepoch()`,
	`DELETE FROM tp_codes WHERE issuer=?1 OR email=${mine}`,
	`DELETE FROM tp_invitations WHERE email=${mine}`,
	// The stored emails name the person who invited.
	"UPDATE tp_invitations SET issuer=NULL,mail_subject=NULL,mail_text=NULL,mail_html=NULL WHERE issuer=?1",
	`DELETE FROM verification WHERE instr(identifier||' '||value,?1) OR instr(lower(identifier||' '||value),${mine})`,
	"DELETE FROM account WHERE userId=?1",
	`UPDATE user SET name='${formerMember}',email='deleted:'||id,emailVerified=0,image=NULL,
 createdAt=datetime('now'),updatedAt=datetime('now') WHERE id=?1`,
	// Ends the sessions and connected apps too, by trigger.
	`UPDATE tp_members SET role='revoked',introduction='',avatar=NULL,theme=NULL,changed_by=?1,deleted=unixepoch() WHERE id=?1`,
	"INSERT INTO tp_audit(actor,subject,event) VALUES(?1,?1,'deleted')",
];
/**
 * Posts that stay and get a new repository, with versions whose text is only in the old one. `?2` is 1 when
 * the posts of the member `?1` go too.
 */
const textsToKeep = `SELECT DISTINCT p.id FROM tp_posts p JOIN tp_versions v ON v.post=p.id
 WHERE v.in_git=1 AND v.version<=p.published AND ((?2=0 AND p.owner=?1 AND NOT ${coEdited}) OR (${lastHands}))`;
export type LeavingProblem = "changed" | "lastAdmin" | "unread";
/** Deletes the member's account for good. `email` is what the member typed. */
export async function leave(
	env: Bindings,
	member: string,
	email: string,
	posts: PostsChoice,
): Promise<LeavingProblem | null> {
	const { DB: db } = env;
	const whole = posts === "delete" ? 1 : 0;
	const { results } = await db.prepare(textsToKeep).bind(member, whole).all<{ id: string }>();
	for (const { id } of results) if (!(await bringTextsBack(env, id))) return "unread";
	try {
		await db.batch([
			// A post without an id is refused, which stops the whole transaction.
			db
				.prepare(`INSERT INTO tp_erasing(post,whole) SELECT NULL,1 WHERE NOT EXISTS(
 SELECT 1 FROM tp_members JOIN user USING(id) WHERE id=?1 AND role!='revoked' AND lower(email)=?2)`)
				.bind(member, email),
			db
				.prepare(`INSERT INTO tp_erasing(post,whole)
 SELECT p.id,?2 OR p.published IS NULL FROM tp_posts p WHERE p.owner=?1 AND (?2 OR NOT ${coEdited})
 UNION ALL SELECT p.id,p.published IS NULL FROM tp_posts p WHERE ${lastHands}`)
				.bind(member, whole),
			...erasePosts.map((step) => db.prepare(step)),
			...eraseMember.map((step) => db.prepare(step).bind(member)),
			...eraseLeftovers.map((step) => db.prepare(step)),
		]);
	} catch (error) {
		if (String(error).includes("last admin")) return "lastAdmin";
		// An operator removed texts again since they were brought back.
		if (String(error).includes("text only in Git")) return "unread";
		if (/NOT NULL constraint failed: tp_erasing/.test(String(error)))
			return "changed";
		throw error;
	}
	await emptyTrash(env);
	return null;
}

const administrator =
	"EXISTS(SELECT 1 FROM tp_members WHERE id=?2 AND role='admin')";
const editing =
	"EXISTS(SELECT 1 FROM tp_editors WHERE post=p.id AND member=?2)";
/** Which posts of deleted authors an administrator may open. Drafts stay with their co-editors. */
const manageable = `p.id=?1 AND ${orphaned} AND ${administrator} AND (p.published IS NOT NULL OR ${editing})`;
/**
 * Makes an administrator a co-editor of a post whose author deleted the
 * account. From then on the post is edited and unpublished like any shared one.
 */
export async function takeOver(
	request: Request,
	env: Bindings,
	me: Identity,
	post: string,
) {
	if (!sameOrigin(request, env)) throw new ArticleError("unavailable");
	const [, , editor] = await env.DB.batch([
		env.DB.prepare(
			`INSERT OR IGNORE INTO tp_editors(post,member) SELECT p.id,?2 FROM tp_posts p WHERE ${manageable}`,
		).bind(post, me.id),
		env.DB.prepare(
			"INSERT INTO tp_audit(actor,subject,event) SELECT ?2,owner,'takeover' FROM tp_posts WHERE id=?1 AND changes()=1",
		).bind(post, me.id),
		env.DB.prepare(
			`SELECT 1 FROM tp_posts p WHERE p.id=?1 AND ${editing}`,
		).bind(post, me.id),
	]);
	if (!editor.results.length) throw new ArticleError("unavailable");
}
/** Which posts a member may delete: their own, and an administrator those of deleted authors. */
const deletable = `p.id=?1 AND p.owner=?2 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?2 AND role!='revoked') OR ${manageable}`;
/** Deletes a post for everybody, with its versions, comments and Git repository. */
export async function deletePost(
	request: Request,
	env: Bindings,
	me: Identity,
	post: string,
) {
	const { DB: db } = env;
	if (!sameOrigin(request, env)) throw new ArticleError("unavailable");
	try {
		await db.batch([
			// A post without an id is refused, which stops the whole transaction.
			db
				.prepare(
					`INSERT INTO tp_erasing(post,whole) SELECT (SELECT p.id FROM tp_posts p WHERE ${deletable}),1`,
				)
				.bind(post, me.id),
			db
				.prepare(
					"INSERT INTO tp_audit(actor,subject,event) SELECT ?2,owner,'post' FROM tp_posts WHERE id=?1",
				)
				.bind(post, me.id),
			...erasePosts.map((step) => db.prepare(step)),
			...eraseLeftovers.map((step) => db.prepare(step)),
		]);
	} catch (error) {
		if (!/NOT NULL constraint failed: tp_erasing/.test(String(error)))
			throw error;
		// A second click finds the post gone.
		if (await db.prepare("SELECT 1 FROM tp_posts WHERE id=?").bind(post).first())
			throw new ArticleError("unavailable");
	}
	await emptyTrash(env);
}
/**
 * The button and dialog that delete a post. Its author gets an icon, in the list of posts. An administrator
 * gets a labelled button for a post of a former member, whose images go too.
 */
export function DeletePost({
	id,
	title,
	saved = true,
	published,
	own,
}: {
	id: string;
	title: string;
	/** Whether the post has a version, or only unsaved text. */
	saved?: boolean;
	published: boolean;
	/** For the author: whether the post has co-editors and images. */
	own?: { shared: boolean; pictures: boolean };
}) {
	const dialog = "delete-" + id;
	const kind = published ? "post" : "draft";
	const parts = own ? "comments and versions" : "comments, versions and images";
	return (
		<div class="account">
			<button
				class={own ? "icon-button" : "danger-button"}
				aria-label={"Delete " + title}
				title={own ? "Delete" : undefined}
				{...opener(dialog)}
			>
				{own ? <Icon name="discard" /> : "Delete"}
			</button>
			<dialog id={dialog} class="ask" aria-labelledby={dialog + "-title"}>
				<form method="post" data-stay={own && ""}>
					<DialogHeading id={dialog} title={`Delete this ${kind}?`} />
					<input type="hidden" name="id" value={id} />
					<div class="fields">
						<strong>{title}</strong>
						<p>
							{!saved
								? "It was never saved, so nothing is left of it."
								: published
									? `It goes for everybody, with its ${parts}. This can’t be undone.`
									: `It goes for good, with its ${parts}.${own?.shared ? " Your co-editors lose it too." : ""}`}
						</p>
						{own?.pictures && (
							<p>Images you added stay under “Images and AI companions”.</p>
						)}
						{published && (
							<p>
								To only take it off the feed, choose Edit and set its status to
								Draft.
							</p>
						)}
					</div>
					<div class="line dialog-actions">
						<button {...closer(dialog)} autofocus>
							Keep the {kind}
						</button>
						<button
							class="danger-fill"
							type="submit"
							name="action"
							value="delete-post"
						>
							Delete the {kind}
						</button>
					</div>
				</form>
			</dialog>
		</div>
	);
}
/** Whether this member deleted the account within the last minute, as a second click finds. */
export async function justLeft(env: Bindings, member: string) {
	return !!(await env.DB.prepare(
		"SELECT 1 FROM tp_members WHERE id=? AND deleted>unixepoch()-60",
	)
		.bind(member)
		.first());
}
/**
 * Deletes the pictures that nothing refers to any more. What fails stays
 * listed for the next time. Git repositories are up to delivery.ts.
 */
export async function emptyTrash(env: Bindings) {
	const bucket = env.MEDIA as unknown as {
		delete(keys: string[]): Promise<void>;
	};
	try {
		for (;;) {
			const names = (
				await env.DB.prepare(
					"SELECT name FROM tp_trash WHERE kind='picture' LIMIT 500",
				).all<{ name: string }>()
			).results.map(({ name }) => name);
			if (!names.length) return;
			await bucket.delete(names.flatMap(pictureFiles));
			await env.DB.prepare(
				"DELETE FROM tp_trash WHERE kind='picture' AND name IN (SELECT value FROM json_each(?))",
			)
				.bind(JSON.stringify(names))
				.run();
		}
	} catch (error) {
		report("deleted pictures", error);
	}
}

const dialog = "leave-dialog";
const count = (n: number, one: string, many = one + "s") =>
	`${n} ${n === 1 ? one : many}`;
/** Matches exactly `text`, in any case. */
const exactly = (text: string) =>
	text
		.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")
		.replace(/[a-z]/gi, (x) => `[${x.toLowerCase()}${x.toUpperCase()}]`);
/** A field that keeps its form from being sent until it holds `text`. */
export function TypeToConfirm({
	text,
	name,
	before,
	hint,
}: {
	text: string;
	name: string;
	before?: string;
	hint: string;
}) {
	return (
		<label class="type">
			<span>
				{before} Type <code>{text}</code> to confirm.
			</span>
			<input
				name={name}
				required
				pattern={exactly(text)}
				title={hint}
				autocomplete="off"
				autocapitalize="none"
				spellcheck={false}
			/>
		</label>
	);
}
function LeaveDialog({ me, facts }: { me: string; facts: Leaving }) {
	const { published, sharedDrafts, shared, drafts, email } = facts;
	const posts = [
		published && count(published, "published post"),
		sharedDrafts && count(sharedDrafts, "shared draft"),
	]
		.filter(Boolean)
		.join(" and ");
	const several = published + sharedDrafts > 1;
	return (
		<dialog id={dialog} class="ask" aria-labelledby={dialog + "-title"}>
			<form method="post" action="/account">
				<DialogHeading id={dialog} title="Delete your account?" />
				<input type="hidden" name="id" value={me} />
				<div class="fields">
					{posts ? (
						<fieldset>
							<legend>Your {posts}</legend>
							<label class="pick">
								<input type="radio" name="posts" value="keep" checked />
								<span>
									<strong>Keep {several ? "them" : "it"} for the team</strong>
									<em>
										{several ? "They show" : "It shows"} “{formerMember}” as the
										author.
										{!!shared && " Co-editors keep editing."}
									</em>
								</span>
							</label>
							<label class="pick">
								<input type="radio" name="posts" value="delete" />
								<span>
									<strong>Delete {several ? "them" : "it"} too</strong>
									<em>
										With {several ? "their" : "its"} comments, versions and
										images.
										{!!shared &&
											` ${several ? shared : "It"} ${several && shared > 1 ? "are" : "is"} shared with co-editors, who lose ${several && shared > 1 ? "them" : "it"} too.`}
									</em>
								</span>
							</label>
						</fieldset>
					) : (
						<input type="hidden" name="posts" value="keep" />
					)}
					<dl class="what">
						<div>
							<dt>Deleted right away</dt>
							<dd>
								Your name, email, sign-in,{" "}
								{!!drafts && count(drafts, "draft") + ", "}stars, collections
								and connected apps.
							</dd>
						</div>
						<div>
							<dt>Stays without your name</dt>
							<dd>Comments you wrote on other people’s posts.</dd>
						</div>
					</dl>
					<TypeToConfirm
						text={email}
						name="email"
						before="This can’t be undone."
						hint="Your email address, as shown above"
					/>
				</div>
				<div class="line dialog-actions">
					<button {...closer(dialog)} autofocus>
						Keep my account
					</button>
					<button class="danger-fill" type="submit" name="action" value="leave">
						Delete account
					</button>
				</div>
			</form>
		</dialog>
	);
}
/** The last section of Your account. `people` is filled for administrators. */
export function DeleteAccount({
	facts,
	...party
}: {
	facts: Leaving;
	people: readonly RosterRow[];
	me: string;
}) {
	const admin = party.people.some(
		({ id, role }) => id === party.me && role === "admin",
	);
	const only = admin && alone(party);
	return (
		<>
			<section
				class="box setting-row delete-box"
				id="delete-account"
				aria-label="Delete your account"
			>
				<div>
					<strong>Delete your account</strong>
					<em>
						{only
							? "You are the only administrator. Hand the team to someone else first, or delete the whole team."
							: "Removes your profile, sign-in, drafts, stars and connected apps. You choose what happens to your posts."}
						{only && stuck(party) && " " + nobody}
					</em>
				</div>
				{only ? (
					<div class="row-buttons">
						<HandOverButton {...party} outlined />
						<a class="outlined" href="/?view=team">
							Team settings
						</a>
					</div>
				) : (
					<button class="outlined danger-button" {...opener(dialog)}>
						Delete account
					</button>
				)}
			</section>
			{!only && <LeaveDialog me={party.me} facts={facts} />}
		</>
	);
}
/** What the browser sees after the account was deleted. */
export function AccountDeleted({
	posts,
	open,
}: {
	posts: PostsChoice | "none";
	/** Whether visitors can read the posts. */
	open: boolean;
}) {
	return (
		<div class="tp account" data-screen="signin">
			<header>
				<a href="/">
					<StudioMark />
					zudo-team-posts
				</a>
			</header>
			<main class="closed">
				<h1>Your account is deleted</h1>
				<p>
					You are signed out.
					{posts === "keep" &&
						` Your published posts stay with the team and show “${formerMember}” as the author.`}
					{posts === "delete" && " Your posts are deleted too."}
				</p>
				<p>To come back, you need a new invitation.</p>
				{open && (
					<div class="row-buttons">
						<a class="outlined" href="/public">
							Read the team feed
						</a>
					</div>
				)}
			</main>
		</div>
	);
}
