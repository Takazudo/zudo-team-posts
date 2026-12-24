import type { Bindings } from "./auth.js";
import { Icon } from "./icons.js";
import { invitationLife, lifetime, type MailLanguage } from "./mail.js";
import { type InvitationMails, MailChoice, MailView } from "./mailview.js";

const labels = {
	pending: "Pending",
	accepted: "Accepted",
	expired: "Expired",
	cancelled: "Cancelled",
};
type Status = keyof typeof labels;
interface Invitation {
	id: string;
	email: string;
	issuerName: string | null;
	issued: number;
	status: Status;
	changed: number;
	handoff: "unknown" | "failed" | "accepted";
	retry: number;
	pending: number;
	/** False once the sender is no longer an administrator; the code is then refused. */
	usable: number;
	/** The email as it was sent, with dots for the code. Older rows have none. */
	language: MailLanguage | null;
	subject: string | null;
	text: string | null;
}
const limit = 20;
export async function invitations(db: Bindings["DB"], url: URL, admin: string) {
	const requested = url.searchParams.get("status") ?? "";
	const status = Object.hasOwn(labels, requested) ? requested : "all";
	const raw = url.searchParams.get("page") ?? "";
	const page = /^[1-9]\d{0,4}$/.test(raw) ? Number(raw) : 1;
	const { results } = await db
		.prepare(`WITH recent AS (
 SELECT i.id,i.email,u.name AS issuerName,i.issued,i.handoff,i.issued+60>unixepoch() AS retry,
 EXISTS(SELECT 1 FROM tp_members WHERE id=i.issuer AND role='admin') AS usable,
 i.language,i.mail_subject AS subject,i.mail_text AS text,
 coalesce(i.accepted,i.cancelled,i.expires) AS changed,
 CASE WHEN i.accepted IS NOT NULL THEN 'accepted' WHEN i.cancelled IS NOT NULL THEN 'cancelled'
 WHEN i.expires<=unixepoch() THEN 'expired' ELSE 'pending' END AS status
 FROM tp_invitations i LEFT JOIN user u ON i.issuer=u.id
 WHERE i.issued>unixepoch()-2592000 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?1 AND role='admin'))
 SELECT *, (SELECT count(*) FROM recent WHERE status='pending') AS pending FROM recent
 WHERE ?2='all' OR status=?2 ORDER BY issued DESC,id LIMIT ?3 OFFSET ?4`)
		.bind(admin, status, limit + 1, (page - 1) * limit)
		.all<Invitation>();
	return {
		status,
		page,
		more: results.length > limit,
		rows: results.slice(0, limit),
	};
}
export type InvitationPage = Awaited<ReturnType<typeof invitations>>;
function time(seconds: number) {
	const date = new Date(seconds * 1000);
	const iso = date.toISOString();
	const today = iso.slice(0, 10) === new Date().toISOString().slice(0, 10);
	return (
		<time datetime={iso} title={date.toUTCString()}>
			{iso.slice(today ? 11 : 0, 16).replace("T", " ")}
		</time>
	);
}
function handoff(row: Invitation) {
	return row.handoff === "accepted"
		? "Provider accepted"
		: row.handoff === "failed"
			? "Mail handoff failed"
			: "Mail handoff unconfirmed";
}
const outcome = {
	accepted:
		"The mail provider accepted this email. That does not confirm that it arrived.",
	failed: "The mail service rejected this email, so it was not sent.",
	unknown: "The mail service did not confirm this email. It may have arrived.",
};
function sent(row: Invitation, siteGate?: boolean) {
	const { language, subject, text } = row;
	if (!language || !subject || !text) return null;
	const id = "email-" + row.id;
	const close = { "data-invoke": id, "data-operation": "close" };
	return (
		<>
			<button
				type="button"
				aria-label={"View email to " + row.email}
				aria-haspopup="dialog"
				aria-controls={id}
				data-invoke={id}
				data-operation="show-modal"
			>
				View email
			</button>
			<dialog id={id} class="mail-dialog" aria-labelledby={id + "-title"}>
				<div class="line">
					<h2 id={id + "-title"}>Invitation email</h2>
					<button
						type="button"
						class="push dismiss"
						aria-label="Close"
						{...close}
					>
						×
					</button>
				</div>
				<div class="fields">
					<p>
						To <strong>{row.email}</strong> · {time(row.issued)} UTC
					</p>
					<p>{outcome[row.handoff]}</p>
					<MailView
						mail={{ subject, text }}
						language={language}
						source={row.id}
						title={"Email to " + row.email}
						siteGate={siteGate}
					/>
					<p>The dots stand for the one-time code, which is not stored.</p>
				</div>
				<div class="line dialog-actions">
					<button type="button" {...close}>
						Close
					</button>
				</div>
			</dialog>
		</>
	);
}
function control(
	row: Invitation,
	action: "cancel" | "resend",
	mails?: InvitationMails,
) {
	const cancel = action === "cancel";
	const title = cancel
		? "Cancel invitation"
		: row.status === "pending"
			? "Resend invitation"
			: "Invite again";
	const id = action + "-" + row.id;
	const close = { "data-invoke": id, "data-operation": "close" };
	return (
		<>
			<button
				type="button"
				aria-label={title + " for " + row.email}
				aria-haspopup="dialog"
				aria-controls={id}
				data-invoke={id}
				data-operation="show-modal"
			>
				{cancel ? "Cancel" : row.status === "pending" ? "Resend" : title}
			</button>
			<dialog
				id={id}
				class={mails && "mail-dialog"}
				aria-labelledby={id + "-title"}
			>
				<form method="post" action="/account">
					<input type="hidden" name="id" value={row.id} />
					<input type="hidden" name="expected" value={row.status} />
					<div class="line">
						<h2 id={id + "-title"}>{title}?</h2>
						<button
							type="button"
							class="push dismiss"
							aria-label="Close"
							{...close}
						>
							×
						</button>
					</div>
					<div class="fields">
						<strong>{row.email}</strong>
						<p>
							{cancel
								? "This code will stop working immediately."
								: "A new code will replace the previous one and work for " +
									lifetime(invitationLife) +
									"."}
						</p>
						{mails && (
							<MailChoice
								{...mails}
								language={row.language ?? mails.language}
							/>
						)}
					</div>
					<div class="line dialog-actions">
						<button type="button" {...close} autofocus={!mails}>
							{cancel ? "Keep invitation" : "Cancel"}
						</button>
						<button class="primary" type="submit" name="action" value={action}>
							{title}
						</button>
					</div>
				</form>
			</dialog>
		</>
	);
}
export const invitationPath = "/account?section=invitations";
export function InvitationList({
	rows,
	status,
	more,
	page,
	mails,
}: InvitationPage & { mails?: InvitationMails }) {
	const link = (n: number) =>
		invitationPath + "&status=" + status + "&page=" + n + "#members";
	const count = rows[0]?.pending;
	return (
		<div id="invitations">
			<div class="inv-tools">
				<h3>
					{count === undefined
						? "Invitations"
						: count === 1
							? "1 pending invitation"
							: (count || "No") + " pending invitations"}
				</h3>
				<form method="get" action="/account#members" class="line">
					<input type="hidden" name="section" value="invitations" />
					<select name="status" aria-label="Invitation status">
						{Object.entries({ all: "All statuses", ...labels }).map(
							([key, text]) => (
								<option key={key} value={key} selected={status === key}>
									{text}
								</option>
							),
						)}
					</select>

					<button type="submit">Filter</button>
				</form>
			</div>
			{rows.length ? (
				<ul class="box" aria-label="Invitations">
					{rows.map((row) => (
						<li key={row.id} class="inv-item">
							<div>
								<b>{row.email}</b>
								<p>
									{row.issuerName ?? "Administrator"} · {time(row.issued)}
								</p>
								<p>{handoff(row)}</p>
								{!!row.retry && row.status !== "accepted" && (
									<p>Can resend at {time(row.issued + 60)}</p>
								)}
							</div>
							<div class="inv-state">
								<span class={"inv-status " + row.status}>
									<Icon name={row.status} />
									{labels[row.status]}
								</span>
								{row.status === "pending" && !row.usable ? (
									<p>
										Does not work: the sender is no longer an administrator.
										Resend it.
									</p>
								) : (
									<p>
										{row.status === "pending" ? "Expires " : "At "}
										{time(row.changed)}
									</p>
								)}
							</div>
							<div class="inv-actions">
								{sent(row, mails?.siteGate)}
								{!row.retry &&
									row.status !== "accepted" &&
									control(row, "resend", mails)}
								{row.status === "pending" && control(row, "cancel")}
							</div>
						</li>
					))}
				</ul>
			) : (
				<div class="box inv-empty">
					<h3>
						{status === "all" && page === 1
							? "No invitations yet"
							: "No matching invitations"}
					</h3>
					<p>
						{status === "all" && page === 1
							? "Invite someone by email. They’ll join as a member after using their code."
							: "Choose another status or return to the first page."}
					</p>
				</div>
			)}
			{(page > 1 || more) && (
				<div class="line">
					{page > 1 && <a href={link(1)}>First</a>}
					{page > 1 && <a href={link(page - 1)}>Previous</a>}
					{more && <a href={link(page + 1)}>Next</a>}
				</div>
			)}
			<p class="inv-note">
				Times are UTC. A code works for {lifetime(invitationLife)}. Accepted
				means the person joined. Mail provider acceptance does not confirm
				receipt. Only the latest invitation per address from the past 30 days is
				shown.
			</p>
		</div>
	);
}
