import type { Bindings } from "./auth.js";
import { Icon } from "./icons.js";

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
function control(row: Invitation, action: "cancel" | "resend") {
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
			<dialog id={id} aria-labelledby={id + "-title"}>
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
								: "A new member code will replace any previous invitation and expire in 15 minutes."}
						</p>
					</div>
					<div class="line dialog-actions">
						<button type="button" {...close} autofocus>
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
export function InvitationList({ rows, status, more, page }: InvitationPage) {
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
								<p>
									{row.handoff === "accepted"
										? "Provider accepted"
										: row.handoff === "failed"
											? "Mail handoff failed"
											: "Mail handoff unconfirmed"}
								</p>
								{!!row.retry && row.status !== "accepted" && (
									<p>Can resend at {time(row.issued + 60)}</p>
								)}
							</div>
							<div class="inv-state">
								<span class={"inv-status " + row.status}>
									<Icon name={row.status} />
									{labels[row.status]}
								</span>
								<p>
									{row.status === "pending" ? "Expires " : "At "}
									{time(row.changed)}
								</p>
							</div>
							<div class="inv-actions">
								{!row.retry &&
									row.status !== "accepted" &&
									control(row, "resend")}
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
				Times are UTC. Codes expire after 15 minutes. Accepted means the person
				joined. Mail provider acceptance does not confirm receipt. Only the
				latest invitation per address from the past 30 days is shown.
			</p>
		</div>
	);
}
