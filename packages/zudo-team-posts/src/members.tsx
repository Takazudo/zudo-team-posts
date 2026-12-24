import type { MemberRow } from "./account.js";
import {
	HandOverButton,
	nobody,
	type RosterRow,
	stuck,
} from "./administration.js";
import type { Times } from "./time.js";

export const revokedPath = "/account?section=revoked";
export type RevokedRow = Omit<MemberRow, "role"> & { revoked: number | null };

type Change = "admin" | "member" | "revoked" | "restore";
const invitations =
	"Invitations they sent stop working until another administrator resends them.";
const changes: Record<
	Change,
	{ label: string; title: string; effects: string[]; keep: string }
> = {
	admin: {
		label: "Make admin",
		title: "Make administrator",
		effects: [
			"Administrators can invite and remove members, change roles and decide whether visitors can read the posts.",
			"You stay an administrator too.",
		],
		keep: "Cancel",
	},
	member: {
		label: "Make member",
		title: "Remove admin rights",
		effects: [
			"They can no longer manage members or team settings.",
			invitations,
			"Their posts, drafts and connected apps stay.",
		],
		keep: "Keep admin rights",
	},
	revoked: {
		label: "Revoke access",
		title: "Revoke access",
		effects: [
			"They are signed out everywhere and can’t sign in again. Their connected apps and AI agents stop working.",
			"Their posts, drafts and comments stay. You can restore access later under Revoked.",
		],
		keep: "Keep access",
	},
	restore: {
		label: "Restore access",
		title: "Restore access",
		effects: [
			"They return as a member, without admin rights, and sign in again with this address.",
			"Their posts and drafts are as they left them. Apps and AI agents have to be connected again.",
		],
		keep: "Cancel",
	},
};
/** A button that asks in a dialog before it changes what someone may do. */
function Confirm({
	member,
	change,
}: {
	member: Pick<MemberRow, "id" | "name" | "email"> & { role?: string };
	change: Change;
}) {
	const { label, title, effects, keep } = changes[change];
	const id = change + "-" + member.id;
	const close = { "data-invoke": id, "data-operation": "close" };
	return (
		<>
			<button
				type="button"
				aria-label={label + " for " + member.name}
				aria-haspopup="dialog"
				aria-controls={id}
				data-invoke={id}
				data-operation="show-modal"
			>
				{label}
			</button>
			<dialog id={id} aria-labelledby={id + "-title"}>
				<form method="post" action="/account">
					<input type="hidden" name="id" value={member.id} />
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
						<div>
							<strong>{member.name}</strong>
							<em>{member.email}</em>
						</div>
						{effects.map((effect) => (
							<p>{effect}</p>
						))}
						{change === "revoked" && member.role === "admin" && (
							<p>{invitations}</p>
						)}
					</div>
					<div class="line dialog-actions">
						<button type="button" {...close} autofocus>
							{keep}
						</button>
						<button class="primary" type="submit" name="action" value={change}>
							{title}
						</button>
					</div>
				</form>
			</dialog>
		</>
	);
}
export function MemberList({
	people,
	me,
}: {
	people: readonly RosterRow[];
	me: string;
}) {
	const party = { people, me };
	return (
		<div class="box">
			{people.map((m) => (
				<div class="line member-row" key={m.id}>
					<div class="identity">
						<strong>
							{m.name}
							{m.id === me && <span class="you"> (you)</span>}{" "}
							<span class="role-tag" data-role={m.role}>
								{m.role === "admin" ? "Admin" : "Member"}
							</span>
						</strong>
						<em>
							{m.email}
							{m.id === me && stuck(party) && <> · {nobody}</>}
						</em>
					</div>
					{m.id === me ? (
						<HandOverButton {...party} />
					) : (
						<>
							<Confirm
								member={m}
								change={m.role === "admin" ? "member" : "admin"}
							/>
							<Confirm member={m} change="revoked" />
						</>
					)}
				</div>
			))}
		</div>
	);
}
export function RevokedList({
	rows,
	times,
}: {
	rows: readonly RevokedRow[];
	times: Times;
}) {
	return rows.length ? (
		<div class="box">
			{rows.map((row) => (
				<div class="line member-row" key={row.id}>
					<div class="identity">
						<strong>{row.name}</strong>
						<em>
							{row.email}
							{row.revoked !== null && <> · Revoked {times.ago(row.revoked)}</>}
						</em>
					</div>
					<Confirm member={row} change="restore" />
				</div>
			))}
		</div>
	) : (
		<div class="box inv-empty">
			<h3>Nobody’s access is revoked</h3>
			<p>People whose access you revoke are listed here, so you can restore it.</p>
		</div>
	);
}
