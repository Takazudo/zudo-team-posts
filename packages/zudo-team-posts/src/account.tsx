import {
	InvitationList,
	invitationPath,
	type InvitationPage,
} from "./invitations.js";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { paths, preferenceHash } from "./writerbundle.js";
import { StudioMark, Portrait } from "./studio.js";
import { Icon } from "./icons.js";
import type { Identity } from "./auth.js";
import {
	escapeHtml,
	invitationLife,
	lifetime,
	type MailLanguage,
} from "./mail.js";
import { HandOver, type RosterRow } from "./administration.js";
import {
	MemberList,
	RevokedList,
	type RevokedRow,
	revokedPath,
} from "./members.js";
import { type InvitationMails, MailChoice } from "./mailview.js";
import { ThemeSettings } from "./theme.js";
import type { Times } from "./time.js";
import {
	CodeForm,
	EmailCodeForm,
	PasswordForm,
	passwordHeading,
	passwordLimits,
	ResetPassword,
	SignIn,
	signInHeading,
	SignInRows,
} from "./signinview.js";
import type { SignInMethods } from "./signin.js";
import { DeleteAccount, type Leaving } from "./leaving.js";
export type MemberRow = Pick<Identity, "id" | "role" | "name"> & {
	email: string;
};
export const colors = { pine: "#155c54", blue: "#3564a6", plum: "#883f80" };
const site = "zudo-team-posts";
/** What a browser calls a page in its tabs and history. */
export const pageTitle = (name = "") =>
	escapeHtml(name ? `${name} · ${site}` : site);
/** `origin` is the configured address: link previews ignore a relative one. */
export const brandHead = (origin = "") =>
	'<link rel="icon" href="/favicon.svg" type="image/svg+xml">' +
	`<meta property="og:site_name" content="${site}">` +
	`<meta property="og:image" content="${escapeHtml(origin)}/img/social-card.png">` +
	'<meta property="og:image:width" content="1200">' +
	'<meta property="og:image:height" content="630">' +
	'<meta name="twitter:card" content="summary_large_image">' +
	`<meta name="twitter:image" content="${escapeHtml(origin)}/img/social-card.png">`;
export interface Head {
	/** The screen or post. Without it the page has only the site's name. */
	title?: string;
	/** Set on pages that a link preview can open without signing in. */
	origin?: string;
	/** For an article that anyone can read: what its links show. */
	article?: { path: string; summary: string };
}
function articleHead({ title = "", origin = "", article }: Head) {
	if (!article) return "";
	const address = escapeHtml(origin + article.path),
		summary = escapeHtml(article.summary);
	return (
		`<link rel="canonical" href="${address}"><meta property="og:url" content="${address}">` +
		`<meta property="og:type" content="article"><meta property="og:title" content="${escapeHtml(title)}">` +
		(summary &&
			`<meta name="description" content="${summary}"><meta property="og:description" content="${summary}">`)
	);
}
/** Content as HTML, for a page or a part of one. */
export const markup = (content: Parameters<typeof renderToString>[0]) =>
	// ZFB 9.1 lacks the native dialog invoker attributes. Translate only fixed button markers.
	renderToString(content).replace(
		/(<button [^>]*?)data-invoke="((?:profile|invite|transfer|stepdown|leave|close)-dialog|(?:cancel|resend|email|admin|member|revoked|restore)-[a-f0-9]{32}|(?:delete|rename)-[A-Za-z0-9_-]{1,80})" data-operation="(show-modal|close)"/g,
		'$1commandfor="$2" command="$3"',
	);
export function page(
	content: Parameters<typeof renderToString>[0],
	head: Head = {},
	language: MailLanguage = "en",
) {
	return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${pageTitle(head.title)}</title>${articleHead(head)}${brandHead(head.origin)}<link rel="stylesheet" href="/team.css"></head><body>${markup(content)}</body></html>`;
}
export function home(name: string, accountHref = "/account") {
	return (
		<div class="tp account">
			<header>
				<span class="line">
					<StudioMark />
					zudo-team-posts
				</span>
			</header>
			<main class="flex">
				<h1>Welcome, {name}</h1>
				<nav aria-label="Team">
					<a href={accountHref}>Your account</a>
					{" · "}
					<a href="/?view=feed">Team feed</a>
					{" · "}
					<a href="/?view=write">New post</a>
				</nav>
			</main>
		</div>
	);
}
export const errors = {
	stale:
		"The invitation changed or is unavailable. Refresh the list and wait at least one minute between sends.",
	code: "That code is invalid or expired. Request a new sign-in code or ask your administrator to resend the invitation.",
	password:
		"That email and password do not match. Check both, or set a new password.",
	limited: "Too many attempts. Wait 15 minutes before trying again.",
	passwordMail:
		"No new code was confirmed as sent. If you got one in the last 15 minutes, use it. Otherwise ask again in a few minutes.",
	newPassword: `Choose a password of ${passwordLimits.min} to ${passwordLimits.max} characters.`,
	lastAdmin:
		"Keep at least one administrator. Make another member an administrator before changing this role or revoking access.",
	changed:
		"Membership has changed. Review the current list before trying again.",
	heir: "They could not sign in again as the only administrator. Ask them to connect Google on their account page first.",
	heirs:
		"Nothing changed, because no administrator who stays could sign in again. One of them has to connect Google on their account page first.",
	profile:
		"Enter a display name of 1–80 characters and an introduction of up to 400 characters. Choose a listed image.",
	name: "Choose another display name. It needs a visible character and can’t contain control characters or change the reading direction. “Former member” is reserved.",
	leave:
		"Your account was not deleted. Type your own email address exactly as shown.",
	close:
		"The team was not deleted. Type the name of this site exactly as shown in Team settings.",
	leaveAdmin:
		"Your account was not deleted, because you are the only administrator. Hand the team to someone else first.",
	leaveHeirs:
		"Your account was not deleted, because no administrator who stays could sign in again. One of them has to connect Google on their account page first.",
	leaveTexts:
		"Your account was not deleted, because older versions of your posts can’t be read from Git right now. Try again in a few minutes.",
	language: "Choose English or Japanese for the email.",
	invite: "Enter a valid email address of up to 254 characters.",
	suppressed:
		"No new invitation was submitted. Check Members and Invitations. For a pending invitation, wait one minute and use Resend.",
	rejected:
		"The mail service rejected the invitation before sending. Check Invitations and wait one minute before resending.",
	delivery:
		"The invitation could not be confirmed. The code may still work. Check Invitations and wait one minute before resending.",
};
export type AccountError = keyof typeof errors;
export const connectionCodeError =
	"That code is invalid or expired. Request a new sign-in code.";
/** For a site where members don't sign in with codes. */
export const invitationCodeError =
	"That code is invalid or expired. Ask your administrator to resend the invitation.";
export const passwordCodeError =
	"That code is invalid or expired. Go back and ask for a new one.";
export type AccountSubmission =
	| { action: "google" | "connect-google"; back?: string }
	| { action: "request"; email: string; back?: string }
	| { action: "verify"; code: string; back?: string }
	| { action: "password"; email: string; password: string; back?: string }
	| { action: "reset-request"; email?: string; back?: string }
	| { action: "reset"; code: string; password: string; back?: string }
	| {
			action: "profile";
			name: string;
			intro: string;
			avatar: keyof typeof colors | "";
	  }
	| { action: "cancel"; id: string; expected: string }
	| { action: "resend"; id: string; expected: string; language?: MailLanguage }
	| { action: "invite"; email: string; language?: MailLanguage }
	| { action: "admin" | "member" | "revoked" | "restore"; id: string }
	/** Hands the role of the signed-in administrator to the member `id`. */
	| { action: "transfer"; id: string }
	/** Closes the team and deletes it after 7 days. `site` is the host name, typed by an administrator. */
	| { action: "close"; site: string }
	/** Deletes the account of the signed-in member `id`, who types `email` for it. */
	| { action: "leave"; id: string; email: string; posts: "keep" | "delete" }
	| { action: "logout" }
	/** Ends all sessions of the signed-in member except this one. */
	| { action: "logout-elsewhere" };
export interface AccountProps {
	viewer: Readonly<Identity> | null;
	members: readonly Readonly<MemberRow>[];
	/** For administrators: everyone with access, whichever list is shown. Empty after a conflict. */
	people?: readonly RosterRow[];
	/** One sentence about the role change that led here. */
	roleChanged?: string;
	/** An administrator just reopened the deleted team. */
	reopened?: boolean;
	/** What deleting the account of the signed-in member would affect. */
	leaving?: Leaving;
	/** People whose access was revoked, on their own page for administrators. */
	revoked?: readonly RevokedRow[];
	back: string;
	sent: boolean;
	invitationAccepted?: boolean;
	invitationCancelled?: boolean;
	invitations?: InvitationPage;
	/** For administrators: the invitation email in each language, as it would be sent now. */
	mails?: InvitationMails;
	/** Writes times in the zone of the reader. */
	times: Times;
	/** The ways to sign in that are on. Offer only these. */
	methods?: SignInMethods;
	/** "code" asks for an emailed code, "reset" sets a password, also when signed in. */
	step?: "code" | "reset";
	/** For a member, when passwords are on: whether they have set one. */
	hasPassword?: boolean;
	/** In how many browsers the member is signed in, this one included. */
	sessions?: number;
	/** True right after joining, when the member still needs a way to sign in again. */
	setup?: boolean;
	google?: "available" | "connected";
	googleError?: boolean;
	/** True when the shared site password gate is active. */
	siteGate?: boolean;
	/** The address typed with a password that did not work, to keep it in the form. */
	email?: string;
	feedback: {
		code: AccountError;
		message: string;
		target: "#code" | "#email" | "#new-password"
			| "#delete-account" | "#profile" | "#members" | "/?view=team#delete-team";
	} | null;
}
/** What the built-in page gets besides. */
export interface OwnAccountProps extends AccountProps {
	/** Somebody tried to sign in, although this browser was signed in. */
	already?: boolean;
	/** The profile as typed, when it was refused. */
	profile?: Pick<Identity, "name" | "introduction" | "avatar">;
}
export interface TeamViews {
	home(props: {
		viewer: Readonly<Identity>;
		accountHref: "/account";
	}): Parameters<typeof renderToString>[0];
	account(props: AccountProps): Parameters<typeof renderToString>[0];
}
/**
 * An emailed link carries the code after the "#". This puts it in the field and
 * takes it out of the address. It never submits, so opening the link alone
 * cannot use the code up. For members it says who is signed in already. The
 * response policy pins exactly these bytes.
 */
export const codeScript: string = String.raw`(() => {
	const fill = () => {
		if (!location.hash.startsWith("#code=")) return;
		const code = location.hash.slice(6);
		history.replaceState(history.state, "", location.pathname + location.search);
		const field = document.getElementById("code");
		if (!field) document.getElementById("signed-in")?.removeAttribute("hidden");
		if (!field || !/^[a-f0-9]{32}$/.test(code)) return;
		field.closest("details")?.setAttribute("open", "");
		field.value = code;
		field.form.querySelector('[name="password"], [value="verify"]')?.focus();
	};
	addEventListener("hashchange", fill);
	fill();
})();`;
function editor(
	kind: "profile" | "invite",
	me: Identity,
	mails?: InvitationMails,
) {
	const profile = kind === "profile";
	const id = kind + "-dialog";
	const open = { "data-invoke": id, "data-operation": "show-modal" };
	const close = { "data-invoke": id, "data-operation": "close" };
	return (
		<>
			<button
				type="button"
				class="push"
				{...open}
				aria-haspopup="dialog"
				aria-controls={id}
			>
				<Icon name={profile ? "pencil" : "plus"} />
				{profile ? "Edit profile" : "Invite member"}
			</button>
			<dialog
				id={id}
				class={mails && "mail-dialog"}
				aria-labelledby={id + "-title"}
			>
				<form method="post" action="/account">
					<div class="line">
						<h2 id={id + "-title"}>
							{profile ? "Your profile" : "Invite a member"}
						</h2>
						<button
							class="push dismiss"
							type="button"
							aria-label="Close"
							{...close}
						>
							×
						</button>
					</div>
					<div class="fields">
						{profile ? (
							<>
								<div class="line">
									<Portrait person={person(me)} />
									<span>
										{me.role === "admin" ? "Administrator" : "Member"}
									</span>
								</div>
								<label>
									Display name
									<input
										name="name"
										required
										maxlength={80}
										value={me.name}
										autofocus
									/>
								</label>
								<label>
									Introduction
									<textarea name="intro" rows={3} maxlength={400}>
										{me.introduction}
									</textarea>
								</label>
								<label>
									Profile image
									<select name="avatar">
										<option value="">None</option>
										{Object.keys(colors).map((key) => (
											<option
												key={key}
												selected={key === me.avatar}
												value={key}
											>
												{key}
											</option>
										))}
									</select>
								</label>
								<p>Teammates can see your name, image and introduction.</p>
							</>
						) : (
							<>
								<label>
									Email address
									<input
										name="email"
										type="email"
										required
										maxlength={254}
										placeholder="name@example.com"
										autofocus
									/>
								</label>
								<label>
									Role
									<select disabled>
										<option>Member</option>
									</select>
								</label>
								{mails && <MailChoice {...mails} />}
								<p>
									The code works for {lifetime(invitationLife)}. Change roles
									after joining.
								</p>
							</>
						)}
					</div>
					<div class="line dialog-actions">
						<button type="button" {...close}>
							Cancel
						</button>
						<button type="submit" class="primary" name="action" value={kind}>
							{profile ? "Save changes" : "Send invitation"}
						</button>
					</div>
				</form>
			</dialog>
		</>
	);
}
function person(me: Identity) {
	return {
		id: me.id,
		name: me.name,
		image: me.avatar
			? "/account?image=" + encodeURIComponent(me.id)
			: undefined,
	};
}
/** The sign-in form on its own, for a member connecting an MCP client. */
export function connectionSignIn(props: {
	methods: SignInMethods;
	client: string;
	action: string;
	sent: boolean;
	/** Ask for the code only. */
	entering: boolean;
	message?: string;
	email?: string;
}) {
	const { methods, action, sent } = props;
	const entering = props.entering && methods.code;
	const site = "/account?back=" + encodeURIComponent(action);
	return page(
		<div class="tp account" data-screen="signin">
			<header>
				<span class="line">
					<StudioMark />
					zudo-team-posts
				</span>
			</header>
			<main>
				{props.message && (
					<p id="feedback" role="alert" tabindex={-1} autofocus>
						{props.message}
					</p>
				)}
				<h1>Sign in</h1>
				<p>Sign in to review access for {props.client}.</p>
				<div class="sign-in">
					{entering && (
						<>
							<CodeForm action={action} sent={sent} />
							<p class="hint">
								<a href={action}>Back to sign-in</a>
							</p>
						</>
					)}
					{!entering && methods.password && (
						<PasswordForm action={action} email={props.email} />
					)}
					{!entering && methods.password && methods.code && (
						<p class="or">or</p>
					)}
					{!entering && methods.code && (
						<>
							<EmailCodeForm action={action} secondary={methods.password} />
							<details class="have-code">
								<summary>I have a code</summary>
								<CodeForm action={action} />
							</details>
						</>
					)}
					{(methods.google || methods.password) && (
						<p class="hint">
							{!methods.google
								? "Forgot your password?"
								: methods.password
									? "To use Google, or if you forgot your password,"
									: "To use Google,"}{" "}
							<a href={site}>
								{methods.google ? "sign in on the site" : "Open the site"}
							</a>
							. It asks for its shared password first.
						</p>
					)}
				</div>
			</main>
		</div>,
		{ title: "Sign in" },
	);
}
function Messages({
	methods,
	googleError,
	feedback,
}: Pick<AccountProps, "methods" | "googleError" | "feedback">) {
	return (
		<>
			{googleError && (
				<p role="alert">
					Google sign-in was not completed. Choose the Google account with your
					team email address.
					{(methods?.password || methods?.code) &&
						" If that does not work, sign in another way and connect Google under “Your account”."}
				</p>
			)}
			{feedback && (
				<p id="feedback" role="alert" tabindex={-1} autofocus>
					{feedback.message}{" "}
					<a
						href={
							feedback.target === "#members"
								? (["stale", "suppressed", "delivery", "rejected"].includes(
										feedback.code,
									)
										? invitationPath
										: "/account") + "#members"
								: feedback.target
						}
					>
						Review form
					</a>
				</p>
			)}
		</>
	);
}
function SiteAccess() {
	return (
		<form class="fields" method="post" action="/__site-gate/logout">
			<h2>Site access</h2>
			<p>Lock this browser to require the shared site password again.</p>
			<button type="submit">Lock site</button>
		</form>
	);
}
/** The General section of Your account, for the member frame. */
export function accountSettings(
	{
		members,
		people = [],
		roleChanged,
		reopened,
		leaving,
		revoked,
		invitationAccepted,
		invitationCancelled,
		invitations,
		mails,
		times,
		methods,
		hasPassword,
		sessions,
		setup,
		google,
		googleError,
		siteGate,
		feedback,
		back,
		already,
		profile,
	}: OwnAccountProps,
	me: Identity,
) {
	return (
		<div class="personal account">
			<Messages
				methods={methods}
				googleError={googleError}
				feedback={feedback}
			/>
			{already && (
				<p id="feedback" role="alert" tabindex={-1} autofocus>
					You are already signed in as {me.name}.{" "}
					<a href={back}>Go on to the page you wanted</a>, or sign out to sign
					in as somebody else.
				</p>
			)}
			{reopened && (
				<output class="done-note">The team is open again.</output>
			)}
			{roleChanged && me.role !== "admin" && (
				<output class="done-note">{roleChanged}</output>
			)}
			<output id="signed-in" class="done-note" hidden>
				You are already signed in as {me.name}. To use that link for somebody
				else, sign out and open it again.
			</output>
			<div class="prefs-heading">
				<h1>Your account</h1>
				<form method="post" action="/account">
					<button type="submit" class="outlined" name="action" value="logout">
						Sign out
					</button>
				</form>
			</div>
			<nav class="pref-tabs" aria-label="Sections of your account">
				<a href="/account" aria-current="page">
					<Icon name="settings" />
					General
				</a>
				<a href="/?view=settings&section=editor">
					<Icon name="code" />
					Editor
				</a>
			</nav>
			<section
				tabindex={-1}
				id="profile"
				class="box setting-row"
				aria-label="Your profile"
			>
				<Portrait person={person(me)} />
				<div class="identity">
					<strong>{me.name}</strong>
					<em>
						{me.introduction || "Add a short introduction for your team."}
					</em>
				</div>
				{editor("profile", { ...me, ...profile })}
			</section>
			<SignInRows
				google={google}
				password={methods?.password ? !!hasPassword : undefined}
				sessions={sessions}
				setup={!!setup}
			/>
			<ThemeSettings value={me.theme} />
			<section hidden aria-label="Editor preferences" class="box">
				<label class="setting-row">
					<span>
						<strong>Vim mode</strong>
						<em id="vim-status">
							On this device, use i to insert, Esc for normal mode and :w to
							save. More options are under Editor.
						</em>
					</span>
					<input
						type="checkbox"
						aria-label="Vim mode"
						data-vim-member={me.id}
					/>
				</label>
			</section>
			<script defer integrity={preferenceHash} src={paths.preference} />
			<section class="box" aria-label="Connected apps">
				<div class="setting-row">
					<div>
						<strong>Connected apps</strong>
						<em>Apps and AI agents that act for you.</em>
					</div>
					<a class="outlined" href="/connections">
						Manage connected apps
					</a>
				</div>
			</section>
			{me.role === "admin" && (
				<section tabindex={-1} id="members">
					<div class="section-heading">
						<h2>Manage members</h2>
						<a class="outlined" href="/?view=team">
							<Icon name="settings" />
							Team settings
						</a>
						{editor("invite", me, mails)}
					</div>
					<nav class="pref-tabs" aria-label="Manage members">
						<a
							href="/account#members"
							aria-current={invitations || revoked ? undefined : "page"}
						>
							<Icon name="users" />
							Members
						</a>
						<a
							href={invitationPath + "#members"}
							aria-current={invitations ? "page" : undefined}
						>
							<Icon name="mail" />
							Invitations
						</a>
						<a
							href={revokedPath + "#members"}
							aria-current={revoked ? "page" : undefined}
						>
							<Icon name="lock" />
							Revoked
						</a>
					</nav>
					{roleChanged && <output class="done-note">{roleChanged}</output>}
					{invitationCancelled && (
						<output>Invitation cancelled. The code no longer works.</output>
					)}
					{invitationAccepted && (
						<output>
							The mail service accepted the invitation for delivery.
						</output>
					)}
					{invitations ? (
						<InvitationList {...invitations} mails={mails} times={times} />
					) : revoked ? (
						<RevokedList rows={revoked} times={times} />
					) : members.length === 0 ? (
						<p>Open Members to refresh the roster.</p>
					) : (
						<MemberList people={people} me={me.id} />
					)}
				</section>
			)}
			{me.role === "admin" && <HandOver people={people} me={me.id} />}
			{siteGate && <SiteAccess />}
			{leaving && <DeleteAccount facts={leaving} people={people} me={me.id} />}
		</div>
	);
}
const signInStep = ({ sent, feedback, step }: AccountProps) =>
	sent || feedback?.code === "code"
		? "enter"
		: step === "code"
			? "request"
			: undefined;
/** What the browser calls the account page. */
export function accountTitle(props: AccountProps) {
	const { viewer, step, sent, invitations, revoked } = props;
	if (step === "reset") return passwordHeading;
	if (!viewer) return signInHeading(signInStep(props), sent);
	return invitations
		? "Invitations"
		: revoked
			? "Revoked members"
			: "Your account";
}
// Signed in, this plain frame only stands in when the member frame is unavailable.
function account(props: OwnAccountProps) {
	const {
		viewer: me,
		methods = { google: !!props.google, password: false, code: true },
		step,
		back,
		sent,
		googleError,
		siteGate,
		feedback,
	} = props;
	return (
		<div
			class="tp account"
			data-screen={me && step !== "reset" ? "personal" : "signin"}
		>
			<header>
				<a href="/">
					<StudioMark />
					zudo-team-posts
				</a>
			</header>
			<main>
				{me && step !== "reset" ? (
					accountSettings(props, me)
				) : (
					<>
						<Messages
							methods={methods}
							googleError={googleError}
							feedback={feedback}
						/>
						{step === "reset" ? (
							<ResetPassword
								back={back}
								sent={sent}
								coded={sent || !!feedback}
								signedIn={!!me}
							/>
						) : (
							<SignIn
								methods={methods}
								back={back}
								sent={sent}
								step={signInStep(props)}
								email={props.email}
							/>
						)}
						{siteGate && <SiteAccess />}
					</>
				)}
			</main>
		</div>
	);
}
export const teamViews: TeamViews = {
	home: ({ viewer, accountHref }) => home(viewer.name, accountHref),
	account,
};
