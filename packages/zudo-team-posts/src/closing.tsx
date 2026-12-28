import { page } from "./account.js";
import {
	closer,
	DialogHeading,
	opener,
} from "./administration.js";
import { typographyLink } from "./assets.js";
import {
	type Bindings,
	type Identity,
	identity,
	renewing,
	sameOrigin,
} from "./auth.js";
import { formFields } from "./body.js";
import { readable } from "./failure.js";
import { type SiteGateBindings, siteGate } from "./gate.js";
import { repositoriesToTrash, TypeToConfirm } from "./leaving.js";
import { failed } from "./report.js";
import { pagePolicy } from "./shell.js";
import { StudioMark } from "./studio.js";
import { accountTheme, browserTheme } from "./theme.js";
import { readerTimes } from "./time.js";

const day = 86400;
/**
 * A closed team can be reopened for 7 days and the rest of the last one (UTC),
 * so that the date on the page is true until it ends.
 */
const deadline = `(unixepoch()/${day}+8)*${day}`;
/** The last day on which an administrator can reopen a team closed at `closed`. */
const lastDay = (closed = Math.floor(Date.now() / 1000)) =>
	(Math.floor(closed / day) + 7) * day;
const calendar = (seconds: number, timeZone = "UTC") =>
	new Date(seconds * 1000).toLocaleDateString("en-US", {
		month: "long",
		day: "numeric",
		timeZone,
	});

interface Closure {
	actor: string;
	closed: number;
	erases: number;
	erased: number | null;
	apps: number;
	/** The time is up. */
	due: number;
}
const closure = (env: Bindings) =>
	env.DB.prepare(
		"SELECT actor,closed,erases,erased,apps,erases<=unixepoch() due FROM tp_closure",
	).first<Closure>();

/** What the team holds, for the sentence that says what is at stake. */
export interface Holdings {
	members: number;
	posts: number;
	images: number;
	apps: number;
}
export async function holdings(env: Bindings): Promise<Holdings> {
	const row = await env.DB.prepare(
		`SELECT (SELECT count(*) FROM tp_members WHERE role!='revoked') members,(SELECT count(*) FROM tp_posts) posts,
 (SELECT count(*) FROM tp_assets) images,
 coalesce((SELECT apps FROM tp_closure),(SELECT count(*) FROM tp_connections WHERE token_digest IS NOT NULL AND coalesce(ends,expires)>unixepoch()*1000)) apps`,
	).first<Holdings>();
	if (!row) throw Error("No numbers");
	return row;
}
const count = (n: number, one: string, many = one + "s") =>
	`${n} ${n === 1 ? one : many}`;
const inventory = ({ members, posts, images, apps }: Holdings) =>
	`${count(members, "member")}, ${count(posts, "post or draft", "posts and drafts")}, ${count(images, "image")} and ${count(apps, "connected app")}.`;

/** The name of the site that an administrator types to delete the team. */
export const siteName = (env: Bindings) => new URL(env.BETTER_AUTH_URL).hostname;

/**
 * Closes the team for everybody. False when `me` is no longer an administrator.
 * When two do it at once, the first one counts and both find the team closed.
 */
export async function closeTeam(env: Bindings, me: Identity) {
	const { DB: db } = env;
	const results = await db.batch([
		db
			.prepare(`INSERT OR IGNORE INTO tp_closure(singleton,actor,erases,public,apps)
 SELECT 1,?1,${deadline},(SELECT enabled FROM tp_public_site),
 (SELECT count(*) FROM tp_connections WHERE token_digest IS NOT NULL AND coalesce(ends,expires)>unixepoch()*1000)
 WHERE EXISTS(SELECT 1 FROM tp_members WHERE id=?1 AND role='admin')`)
			.bind(me.id),
		db
			.prepare(
				"INSERT INTO tp_audit(actor,subject,event) SELECT ?1,'team','closed' WHERE changes()=1",
			)
			.bind(me.id),
		db.prepare(
			"UPDATE tp_public_site SET enabled=0 WHERE EXISTS(SELECT 1 FROM tp_closure)",
		),
		db.prepare(
			"DELETE FROM session WHERE userId!=(SELECT actor FROM tp_closure)",
		),
		db.prepare(
			"DELETE FROM tp_connections WHERE EXISTS(SELECT 1 FROM tp_closure)",
		),
		db.prepare("SELECT 1 FROM tp_closure"),
	]);
	return !!results.at(-1)?.results.length;
}
/** Opens the team as it was, unless the time is up. */
async function reopenTeam(env: Bindings, me: Identity) {
	const { DB: db } = env;
	const open = `EXISTS(SELECT 1 FROM tp_closure WHERE erases>unixepoch() AND erased IS NULL)
 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?1 AND role='admin')`;
	await db.batch(
		[
			`UPDATE tp_public_site SET enabled=(SELECT public FROM tp_closure) WHERE ${open}`,
			`INSERT INTO tp_audit(actor,subject,event) SELECT ?1,'team','reopened' WHERE ${open}`,
			`DELETE FROM tp_closure WHERE ${open}`,
		].map((step) => db.prepare(step).bind(me.id)),
	);
}

/**
 * Every table that holds something about the team, in the order that foreign
 * keys need. tests/closing.test.mjs compares it with the schema.
 */
export const erasedTables = [
	"tp_references",
	"tp_checkpoints",
	"tp_outbox",
	"tp_public_log",
	"tp_requests",
	"tp_draft_requests",
	"tp_drafts",
	"tp_saves",
	"tp_pending",
	"tp_publications",
	"tp_comments",
	"tp_inbox",
	"tp_stars",
	"tp_bookmarks",
	"tp_collections",
	"tp_editors",
	"tp_sharing",
	"tp_editor_changes",
	"tp_git_tokens",
	"tp_text_return",
	"tp_git_repos",
	"tp_commits",
	"tp_repositories",
	"tp_versions",
	"tp_posts",
	"tp_companions",
	"tp_asset_hashes",
	"tp_assets",
	"tp_invitations",
	"tp_codes",
	"tp_connections",
	"tp_notification_policy",
"tp_ai_identity",
	"tp_sign_in_attempts",
	"tp_audit",
	"tp_installation",
	"session",
	"account",
	"verification",
	"tp_members",
	"user",
	"preview_sessions",
	"tp_erasing",
];
/** Settings that a new installation starts with, as its migrations leave them. */
const defaults = [
	"UPDATE tp_public_site SET enabled=0,generation=0",
	"UPDATE tp_sign_in SET google=1,password=0,code=1",
	"UPDATE tp_git_settings SET salt=lower(hex(randomblob(32)))",
	"DELETE FROM tp_trash WHERE kind='picture'",
	"UPDATE tp_closure SET erased=unixepoch(),actor='',apps=0,public=0",
];
/**
 * Erases a team whose time is up. The database goes first, in one step, so
 * nothing can be read any more; the pictures follow. The site stays shut until
 * both are done, and a later request goes on where an interrupted one stopped.
 * Returns whether the site is ready for a new team.
 */
async function eraseTeam(env: Bindings, { erased }: Closure) {
	const { DB: db } = env;
	if (!erased)
		try {
			await db.batch([
				// A post without an id is refused, and with it all steps: somebody else was faster.
				db.prepare(`INSERT INTO tp_erasing(post,whole) SELECT NULL,1 WHERE NOT EXISTS(
 SELECT 1 FROM tp_closure WHERE erases<=unixepoch() AND erased IS NULL)`),
				db.prepare("INSERT INTO tp_erasing(post,whole) SELECT id,1 FROM tp_posts"),
				db.prepare(repositoriesToTrash),
				...erasedTables.map((table) => db.prepare("DELETE FROM " + table)),
				...defaults.map((step) => db.prepare(step)),
			]);
		} catch (error) {
			if (!/NOT NULL constraint failed: tp_erasing/.test(String(error)))
				throw error;
		}
	const bucket = env.MEDIA as unknown as {
		list(options: {
			prefix: string;
		}): Promise<{ objects: { key: string }[] }>;
		delete(keys: string[]): Promise<void>;
	};
	// Bounded, because one request may only make so many calls.
	for (let round = 0; round < 15; round++) {
		const { objects } = await bucket.list({ prefix: "articles/" });
		// Listed while the site was still shut, so none of them is a new team's.
		const shut = await db
			.prepare("SELECT 1 FROM tp_closure WHERE erased IS NOT NULL")
			.first();
		if (!shut) return true;
		if (!objects.length) {
			await db.prepare("DELETE FROM tp_closure WHERE erased IS NOT NULL").run();
			return true;
		}
		await bucket.delete(objects.map(({ key }) => key));
	}
	return false;
}

const headers = {
	"Cache-Control": "private, no-store",
	Vary: "Cookie, Origin",
	"Referrer-Policy": "same-origin",
	"X-Content-Type-Options": "nosniff",
	"Content-Security-Policy": pagePolicy(),
};
const bare = (status: number, extra: Record<string, string> = {}) =>
	new Response(null, { status, headers: { ...headers, ...extra } });
const own = new Set(["typography", "font", "stylesheet", "navigation"]);
const files = /^\/(?:team-fonts\/|team\.css$|favicon\.svg$)/;
/** Files of the app itself, the same for every team. */
const appFile = (url: URL) =>
	files.test(url.pathname) ||
	(url.pathname === "/" && own.has(url.searchParams.get("view") ?? ""));

/** The answer for somebody who is signed in while the team is closed. */
async function shutOut(
	request: Request,
	env: Bindings,
	me: Identity,
	row: Closure,
	next: () => Promise<Response>,
) {
	const url = new URL(request.url);
	if (request.method === "POST") {
		if (!sameOrigin(request, env)) return bare(403);
		const urlencoded =
			request.headers.get("content-type")?.split(";")[0] ===
			"application/x-www-form-urlencoded";
		if (url.pathname !== "/account" || !urlencoded) return bare(403);
		const form = await formFields(request.clone(), 16384);
		if (!form) return bare(413);
		const action = form.get("action");
		if (action === "logout") return next();
		if (action === "reopen" && me.role === "admin") {
			await reopenTeam(env, me);
			return bare(303, { Location: "/account?reopened=1" });
		}
		// Such as a second click on "Delete team".
		return bare(303, { Location: "/account" });
	}
	if (request.method !== "GET" && request.method !== "HEAD") return bare(403);
	if (!request.headers.get("Accept")?.includes("text/html")) return bare(403);
	const [numbers, person] =
		me.role === "admin"
			? await Promise.all([
					holdings(env),
					env.DB.prepare("SELECT name FROM user WHERE id=?")
						.bind(row.actor)
						.first<{ name: string }>(),
				])
			: [];
	const body = page(
		<TeamClosed
			admin={
				numbers && {
					numbers,
					who: person?.name ?? "An administrator",
					closed: calendar(row.closed, readerTimes(request).zone),
					until: row.erases - day,
				}
			}
		/>,
		{ title: "This team is closed" },
	).replace("</head>", typographyLink + "</head>");
	const response = new Response(request.method === "HEAD" ? null : body, {
		headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
	});
	return request.method === "HEAD"
		? response
		: browserTheme(await accountTheme(response, me.theme), env);
}
/**
 * Every route enters here, so that a closed team is closed everywhere. Closing
 * ends all sessions, app connections and public reading, so somebody who is
 * not signed in finds an ordinary private team and gets the ordinary answer.
 */
async function whileOpen(
	request: Request,
	env: Bindings,
	next: () => Promise<Response>,
	hosted = false,
): Promise<Response> {
	const url = new URL(request.url);
	const read = ["GET", "HEAD"].includes(request.method);
	if (read && !hosted && appFile(url)) return next();
	// A page asks at the same time, so that this costs no extra wait. Its answer
	// only leaves when the team is open. Everything that changes something waits.
	const eager =
		read && url.pathname !== "/api/auth/callback/google" ? next() : undefined;
	eager?.catch(() => {});
	const drop = async () => {
		await eager?.then((response) => response.body?.cancel()).catch(() => {});
	};
	try {
		const row = await closure(env);
		if (!row) return eager ?? next();
		if (row.due || row.erased) {
			await drop();
			return (await eraseTeam(env, row))
				? next()
				: readable(request, bare(503, { "Retry-After": "5" }));
		}
		if (url.pathname === "/ready") return eager ?? next();
		const me = await identity(request, env);
		if (me) {
			await drop();
			return readable(request, await shutOut(request, env, me, row, next));
		}
		// Connecting an app would sign somebody in, only to refuse them.
		if (!read && url.pathname === "/oauth/authorize") return readable(request, bare(403));
		// Nobody but the host knows what its page shows to visitors.
		if (hosted) {
			await drop();
			return readable(request, bare(404));
		}
		return eager ?? next();
	} catch (error) {
		const answer = await eager?.catch(() => undefined);
		// The page failed for the same reason and has logged it.
		if (answer && answer.status >= 500) return answer;
		await drop();
		return readable(request, failed(request, error, bare(503)));
	}
}
/** The site password first, then whether the team is open. */
export function enter(
	request: Request,
	env: Bindings & SiteGateBindings,
	next: () => Promise<Response>,
	mcp?: () => Promise<Response>,
) {
	const open = (page: typeof next) => () =>
		renewing(request, () => whileOpen(request, env, page));
	return siteGate(request, env, open(next), mcp && open(mcp));
}
/** The same for a page of the host's own, which is closed to visitors as well. */
export const enterHosted: typeof siteGate = (request, env, next, mcp) => {
	const open = (page: typeof next) => () =>
		renewing(request, () =>
			whileOpen(request, env as Bindings, page, true),
		);
	return siteGate(request, env, open(next), mcp && open(mcp));
};

const dialog = "close-dialog";
/** The last box of Team settings. Opens `CloseTeam`, which must be on the page. */
export function DeleteTeam() {
	return (
		<section id="delete-team" class="box delete-box" aria-label="Delete team">
			<div class="line">
				<div>
					<strong>Delete team</strong>
					<em>
						Closes the site for everyone now and erases all posts, images and
						accounts after 7 days.
					</em>
				</div>
				<button class="outlined danger-button" {...opener(dialog)}>
					Delete team
				</button>
			</div>
		</section>
	);
}
export function CloseTeam({
	numbers,
	site,
}: {
	numbers: Holdings;
	site: string;
}) {
	const until = calendar(lastDay());
	return (
		<dialog id={dialog} class="ask" aria-labelledby={dialog + "-title"}>
			<form method="post" action="/account">
				<DialogHeading id={dialog} title="Delete this team?" />
				<div class="fields">
					<p>{inventory(numbers)}</p>
					<dl class="what">
						<div>
							<dt>Today</dt>
							<dd>
								The site closes. Members are signed out, visitors can’t read
								anything and AI agents stop working.
							</dd>
						</div>
						<div>
							<dt>Until {until} (UTC)</dt>
							<dd>
								Any administrator can sign in and reopen the team as it was.
							</dd>
						</div>
						<div>
							<dt>After {until}</dt>
							<dd>
								The next visit to the site erases everything. Whoever runs the
								server can then set up a new team here.
							</dd>
						</div>
					</dl>
					<TypeToConfirm
						text={site}
						name="site"
						hint="The name of this site, as shown above"
					/>
				</div>
				<div class="line dialog-actions">
					<button {...closer(dialog)} autofocus>
						Keep the team
					</button>
					<button class="danger-fill" type="submit" name="action" value="close">
						Delete team
					</button>
				</div>
			</form>
		</dialog>
	);
}
function TeamClosed({
	admin,
}: {
	admin?: { numbers: Holdings; who: string; closed: string; until: number };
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
				<h1>This team is closed</h1>
				{admin ? (
					<>
						<p>
							{admin.who} deleted it on {admin.closed}. Members and
							visitors can’t open anything.
						</p>
						<div class="date">
							<strong>
								You can reopen it until{" "}
								<span class="nowrap">{calendar(admin.until)} (UTC)</span>
							</strong>
							After that, everything is erased:{" "}
							{inventory(admin.numbers)}
						</div>
						<p>
							Reopening brings the team back as it was. Members sign in again,
							and AI agents have to be connected again.
						</p>
					</>
				) : (
					<p>
						An administrator closed it, so posts and drafts can’t be opened. Ask
						your administrator if you still need something.
					</p>
				)}
				<form method="post" action="/account" class="row-buttons">
					{admin && (
						<button class="primary" type="submit" name="action" value="reopen">
							Reopen the team
						</button>
					)}
					<button class="outlined" type="submit" name="action" value="logout">
						Sign out
					</button>
				</form>
			</main>
		</div>
	);
}
