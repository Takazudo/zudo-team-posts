import { renderToString } from "@takazudo/zfb/zudo-react/server";
import type { Identity } from "./auth.js";
export type MemberRow = Pick<Identity, "id" | "role" | "name"> & {
	email: string;
};
export const colors = { pine: "#155c54", blue: "#3564a6", plum: "#883f80" };
export function page(content: Parameters<typeof renderToString>[0]) {
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Team Posts</title><link rel="stylesheet" href="/team.css"></head><body>${renderToString(content)}</body></html>`;
}
export function home(name: string) {
	return page(
		<main class="flex">
			<p>Team Posts</p>
			<h1>Welcome, {name}</h1>
			<nav aria-label="Team">
				<a href="/account">Your account</a>
			</nav>
		</main>,
	);
}
export const errors = {
	code: "That code is invalid or expired. Request a new sign-in code or ask your administrator to resend the invitation.",
	lastAdmin:
		"Keep at least one administrator. Make another member an administrator before changing this role or revoking access.",
	changed:
		"Membership has changed. Review the current list before trying again.",
	profile:
		"Enter a display name of 1–80 characters and an introduction of up to 400 characters. Choose a listed image.",
	invite: "Enter a valid email address of up to 254 characters.",
	suppressed:
		"No new invitation was submitted. Check the address and member list. If you just tried, wait one minute before retrying.",
	delivery:
		"The invitation could not be confirmed. Wait one minute and try again.",
};
export type AccountError = keyof typeof errors;
export type AccountSubmission =
	| { action: "request"; email: string; back?: string }
	| { action: "verify"; code: string; back?: string }
	| {
			action: "profile";
			name: string;
			intro: string;
			avatar: keyof typeof colors | "";
	  }
	| { action: "invite"; email: string }
	| { action: "admin" | "member" | "revoked"; id: string }
	| { action: "logout" };
export interface AccountProps {
	viewer: Readonly<Identity> | null;
	members: readonly Readonly<MemberRow>[];
	back: string;
	sent: boolean;
	invitationAccepted?: boolean;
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
export function account({
	viewer: me,
	members,
	back,
	sent,
	invitationAccepted,
	feedback,
}: AccountProps) {
	return (
		<main class="flex">
			<p>Team Posts</p>
			{feedback && (
				<p id="feedback" role="alert" tabindex={-1} autofocus>
					{feedback.message} <a href={feedback.target}>Review form</a>
				</p>
			)}
			{me ? (
				<section>
					<h1 id="profile">Your profile</h1>
					<a href="/">Home</a>
					{me.avatar && (
						<img
							width="48"
							height="48"
							alt="Profile"
							src={"/account?image=" + me.id}
						/>
					)}
					<form method="post" action="/account">
						<p>
							<label>
								Display name{" "}
								<input name="name" required maxlength={80} value={me.name} />
							</label>
						</p>
						<p>
							<label>
								Introduction{" "}
								<textarea name="intro" maxlength={400}>
									{me.introduction}
								</textarea>
							</label>
						</p>
						<p>
							<label>
								Profile image{" "}
								<select name="avatar">
									<option value="">None</option>
									{Object.keys(colors).map((key) => (
										<option key={key} selected={key === me.avatar} value={key}>
											{key}
										</option>
									))}
								</select>
							</label>
						</p>
						<button type="submit" name="action" value="profile">
							Save profile
						</button>
					</form>
					{me.role === "admin" && (
						<section>
							<h2 id="members">Manage members</h2>
							{invitationAccepted && (
								<output>
									The mail service accepted the invitation for delivery.
								</output>
							)}
							<form method="post" action="/account">
								<p>
									<label>
										Email <input name="email" required type="email" />
									</label>
								</p>
								<button type="submit" name="action" value="invite">
									Invite member
								</button>
							</form>
							{members.map((m) => (
								<form key={m.id} method="post" action="/account">
									<p>
										{m.name} · {m.email} · {m.role}
									</p>
									<input type="hidden" name="id" value={m.id} />
									<button
										type="submit"
										name="action"
										value={m.role === "admin" ? "member" : "admin"}
									>
										{m.role === "admin" ? "Make member" : "Make admin"}
									</button>{" "}
									<button type="submit" name="action" value="revoked">
										Revoke access
									</button>
								</form>
							))}
						</section>
					)}
					<hr />
					<form method="post" action="/account">
						<button type="submit" name="action" value="logout">
							Sign out
						</button>
					</form>
				</section>
			) : (
				<section>
					<h1>Sign in</h1>
					{sent && <p>If eligible, check your email for a code.</p>}
					<form method="post" action="/account">
						<input type="hidden" name="back" value={back} />
						<p>
							<label>
								Email <input type="email" name="email" required />
							</label>
						</p>
						<button type="submit" name="action" value="request">
							Send code
						</button>
					</form>
					<h2>Use a code</h2>
					<form method="post" action="/account">
						<input type="hidden" name="back" value={back} />
						<p>
							<label>
								Sign-in or invitation code{" "}
								<input
									id="code"
									name="code"
									required
									autocomplete="one-time-code"
								/>
							</label>
						</p>
						<button type="submit" name="action" value="verify">
							Continue
						</button>
					</form>
				</section>
			)}
		</main>
	);
}
