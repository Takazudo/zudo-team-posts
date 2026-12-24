import {
	InvitationList,
	invitationPath,
	type InvitationPage,
} from "./invitations.js";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { preferenceHash } from "./writerbundle.js";
import { StudioMark, Portrait } from "./studio.js";
import { Icon } from "./icons.js";
import type { Identity } from "./auth.js";
import { invitationLife, lifetime, type MailLanguage } from "./mail.js";
import { type InvitationMails, MailChoice } from "./mailview.js";
import { ThemeSettings } from "./theme.js";
export type MemberRow = Pick<Identity, "id" | "role" | "name"> & {
	email: string;
};
export const colors = { pine: "#155c54", blue: "#3564a6", plum: "#883f80" };
export const brandHead =
	'<link rel="icon" href="/favicon.svg" type="image/svg+xml">' +
	'<meta property="og:site_name" content="zudo-team-posts">' +
	'<meta property="og:image" content="/img/social-card.png">' +
	'<meta property="og:image:width" content="1200">' +
	'<meta property="og:image:height" content="630">' +
	'<meta name="twitter:card" content="summary_large_image">' +
	'<meta name="twitter:image" content="/img/social-card.png">';
export function page(content: Parameters<typeof renderToString>[0]) {
	// ZFB 9.1 lacks the native dialog invoker attributes. Translate only fixed button markers.
	const markup = renderToString(content).replace(
		/(<button [^>]*?)data-invoke="(profile-dialog|invite-dialog|(?:cancel|resend|email)-[a-f0-9]{32})" data-operation="(show-modal|close)"/g,
		'$1commandfor="$2" command="$3"',
	);
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>zudo-team-posts</title>${brandHead}<link rel="stylesheet" href="/team.css"></head><body>${markup}</body></html>`;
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
	lastAdmin:
		"Keep at least one administrator. Make another member an administrator before changing this role or revoking access.",
	changed:
		"Membership has changed. Review the current list before trying again.",
	profile:
		"Enter a display name of 1–80 characters and an introduction of up to 400 characters. Choose a listed image.",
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
export type AccountSubmission =
	| { action: "google" | "connect-google"; back?: string }
	| { action: "request"; email: string; back?: string }
	| { action: "verify"; code: string; back?: string }
	| {
			action: "profile";
			name: string;
			intro: string;
			avatar: keyof typeof colors | "";
	  }
	| { action: "cancel"; id: string; expected: string }
	| { action: "resend"; id: string; expected: string; language?: MailLanguage }
	| { action: "invite"; email: string; language?: MailLanguage }
	| { action: "admin" | "member" | "revoked"; id: string }
	| { action: "logout" };
export interface AccountProps {
	viewer: Readonly<Identity> | null;
	members: readonly Readonly<MemberRow>[];
	back: string;
	sent: boolean;
	invitationAccepted?: boolean;
	invitationCancelled?: boolean;
	invitations?: InvitationPage;
	/** For administrators: the invitation email in each language, as it would be sent now. */
	mails?: InvitationMails;
	google?: "available" | "connected";
	googleError?: boolean;
	/** True when the shared site password gate is active. */
	siteGate?: boolean;
	feedback: {
		code: AccountError;
		message: string;
		target: "#code" | "#profile" | "#members";
	} | null;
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
 * cannot use the code up. The response policy pins exactly these bytes.
 */
export const codeScript: string = String.raw`(() => {
	const fill = () => {
		if (!location.hash.startsWith("#code=")) return;
		const code = location.hash.slice(6);
		history.replaceState(history.state, "", location.pathname + location.search);
		const field = document.getElementById("code");
		if (!field || !/^[a-f0-9]{32}$/.test(code)) return;
		field.value = code;
		field.form.querySelector('[value="verify"]')?.focus();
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
function CodeForms(props: { action: string; back?: string; sent: boolean }) {
	const back = props.back !== undefined && (
		<input type="hidden" name="back" value={props.back} />
	);
	return (
		<>
			{props.sent && <p>If eligible, check your email for a code.</p>}
			<form class="fields" method="post" action={props.action}>
				{back}
				<label>
					Email
					<input type="email" name="email" required maxlength={254} />
				</label>
				<button type="submit" name="action" value="request">
					Send code
				</button>
			</form>
			<h2>Use a code</h2>
			<form class="fields" method="post" action={props.action}>
				{back}
				<label>
					{props.back === undefined
						? "Sign-in code"
						: "Sign-in or invitation code"}
					<input id="code" name="code" required autocomplete="one-time-code" />
				</label>
				<button type="submit" class="primary" name="action" value="verify">
					Continue
				</button>
			</form>
		</>
	);
}
/** The sign-in form on its own, for a member connecting an MCP client. */
export function connectionSignIn(props: {
	client: string;
	action: string;
	sent: boolean;
	message?: string;
}) {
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
				<CodeForms action={props.action} sent={props.sent} />
			</main>
		</div>,
	);
}
function Messages({
	googleError,
	feedback,
}: Pick<AccountProps, "googleError" | "feedback">) {
	return (
		<>
			{googleError && (
				<p role="alert">
					Google sign-in was not completed. Use your email code and check your
					Google connection in Personal settings.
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
/** The General section of Personal settings, for the member frame. */
export function accountSettings(
	{
		members,
		invitationAccepted,
		invitationCancelled,
		invitations,
		mails,
		google,
		googleError,
		siteGate,
		feedback,
	}: AccountProps,
	me: Identity,
) {
	return (
		<div class="personal account">
			<Messages googleError={googleError} feedback={feedback} />
			<div class="prefs-heading">
				<h1>Personal settings</h1>
				<form method="post" action="/account">
					<button type="submit" class="outlined" name="action" value="logout">
						Sign out
					</button>
				</form>
			</div>
			<nav class="pref-tabs" aria-label="Personal settings sections">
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
				{editor("profile", me)}
			</section>
			<ThemeSettings value={me.theme} />
			<section hidden aria-label="Editor preferences" class="box">
				<label class="setting-row">
					<span>
						<strong>Vim mode</strong>
						<em id="vim-status">
							On this device, use i to insert, Esc for normal mode and :w to
							save a checkpoint. More options are under Editor.
						</em>
					</span>
					<input
						type="checkbox"
						aria-label="Vim mode"
						data-vim-member={me.id}
					/>
				</label>
			</section>
			<script
				defer
				integrity={preferenceHash}
				src="/?view=write&action=preference"
			/>
			<section class="box" aria-label="Connections">
				<div class="setting-row">
					<div>
						<strong>Connected apps</strong>
						<em>Apps and AI agents that act for you.</em>
					</div>
					<a class="outlined" href="/connections">
						Manage connected apps
					</a>
				</div>
				{google === "connected" ? (
					<div class="setting-row">
						<div>
							<strong>Google</strong>
							<em>Google sign-in connected</em>
						</div>
					</div>
				) : (
					google && (
						<form class="setting-row" method="post" action="/account">
							<div>
								<strong>Google</strong>
								<em>Choose the Google account matching your team email.</em>
							</div>
							<button
								type="submit"
								class="outlined"
								name="action"
								value="connect-google"
							>
								Connect Google
							</button>
						</form>
					)
				)}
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
							aria-current={invitations ? undefined : "page"}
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
					</nav>
					{invitationCancelled && (
						<output>Invitation cancelled. The code no longer works.</output>
					)}
					{invitationAccepted && (
						<output>
							The mail service accepted the invitation for delivery.
						</output>
					)}
					{invitations ? (
						<InvitationList {...invitations} mails={mails} />
					) : members.length === 0 ? (
						<p>Open Members to refresh the roster.</p>
					) : (
						<div class="box">
							{members.map((m) => (
								<form class="line" key={m.id} method="post" action="/account">
									<div class="identity">
										<strong>
											{m.name} · {m.role}
										</strong>
										<em>{m.email}</em>
									</div>
									<input type="hidden" name="id" value={m.id} />
									<button
										type="submit"
										name="action"
										value={m.role === "admin" ? "member" : "admin"}
									>
										{m.role === "admin" ? "Make member" : "Make admin"}
									</button>
									<button type="submit" name="action" value="revoked">
										Revoke access
									</button>
								</form>
							))}
						</div>
					)}
				</section>
			)}
			{siteGate && <SiteAccess />}
		</div>
	);
}
// Signed in, this plain frame only stands in when the member frame is unavailable.
function account(props: AccountProps) {
	const {
		viewer: me,
		back,
		sent,
		google,
		googleError,
		siteGate,
		feedback,
	} = props;
	return (
		<div class="tp account" data-screen={me ? "personal" : "signin"}>
			<header>
				<a href="/">
					<StudioMark />
					zudo-team-posts
				</a>
			</header>
			<main>
				{me ? (
					accountSettings(props, me)
				) : (
					<>
						<Messages googleError={googleError} feedback={feedback} />
						<h1>Sign in</h1>
						{google && (
							<form class="fields" method="post" action="/account">
								<input type="hidden" name="back" value={back} />
								<button type="submit" name="action" value="google">
									Sign in with Google
								</button>
								<p>
									First time? Use your email code, then connect Google in
									Personal settings.
								</p>
							</form>
						)}
						<CodeForms action="/account" back={back} sent={sent} />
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
