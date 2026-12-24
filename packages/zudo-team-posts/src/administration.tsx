import type { Bindings, Identity } from "./auth.js";
import { Portrait } from "./studio.js";

/** Everyone with access, for administrators. */
export type RosterRow = Pick<Identity, "id" | "name" | "role" | "avatar"> & {
	email: string;
};
export const roster = (env: Bindings) =>
	env.DB.prepare(
		"SELECT id,role,name,email,avatar FROM tp_members JOIN user USING(id) WHERE role!='revoked' ORDER BY name,id",
	)
		.all<RosterRow>()
		.then(({ results }) => results);
export const administrators = (env: Bindings) =>
	env.DB.prepare(
		"SELECT name FROM tp_members JOIN user USING(id) WHERE role='admin' ORDER BY name,id",
	)
		.all<{ name: string }>()
		.then(({ results }) => results.map(({ name }) => name));

/** "A", "A and B" or "A, B and C". */
export const listed = (names: readonly string[]) =>
	names.length < 2
		? (names[0] ?? "")
		: names.slice(0, -1).join(", ") + " and " + names.at(-1);
/** "A is now the administrator" or "A and B are the administrators". */
const administer = (names: readonly string[], now = "") =>
	listed(names) +
	(names.length === 1
		? ` is ${now}the administrator`
		: ` are ${now}the administrators`);

export function opener(id: string) {
	return {
		type: "button" as const,
		"aria-haspopup": "dialog" as const,
		"aria-controls": id,
		"data-invoke": id,
		"data-operation": "show-modal",
	};
}
export function closer(id: string) {
	return {
		type: "button" as const,
		"data-invoke": id,
		"data-operation": "close",
	};
}
export function DialogHeading({ id, title }: { id: string; title: string }) {
	return (
		<div class="line">
			<h2 id={id + "-title"}>{title}</h2>
			<button class="push dismiss" aria-label="Close" {...closer(id)}>
				×
			</button>
		</div>
	);
}

type Party = { people: readonly RosterRow[]; me: string };
const handover = "transfer-dialog";
const stepping = "stepdown-dialog";
export const nobody =
	"Invite someone first, so that you can hand over the admin role.";
const others = ({ people, me }: Party) => people.filter(({ id }) => id !== me);
/** Whether nobody else is an administrator. */
export const alone = (party: Party) =>
	!others(party).some(({ role }) => role === "admin");
/** Whether the only administrator has nobody to hand over to. */
export const stuck = (party: Party) => alone(party) && !others(party).length;

/** Opens the dialog of `HandOver`, which must be on the same page. */
export function HandOverButton({
	outlined,
	...party
}: Party & { outlined?: boolean }) {
	const only = alone(party);
	return (
		<button
			class={outlined ? "outlined" : undefined}
			disabled={stuck(party)}
			{...opener(only ? handover : stepping)}
		>
			{only ? "Transfer admin" : "Step down as admin"}
		</button>
	);
}
/** The dialog in which an administrator gives up the role. */
export function HandOver(party: Party) {
	if (stuck(party)) return null;
	const only = alone(party);
	const id = only ? handover : stepping;
	const rest = others(party);
	const admins = rest.filter(({ role }) => role === "admin");
	return (
		<dialog id={id} class="ask" aria-labelledby={id + "-title"}>
			<form method="post" action="/account">
				<DialogHeading
					id={id}
					title={only ? "Transfer admin" : "Step down as admin?"}
				/>
				<div class="fields">
					{only ? (
						<>
							<fieldset>
								<legend>Who takes over?</legend>
								{rest.map((person, i) => (
									<label class="pick" key={person.id}>
										<input
											type="radio"
											name="id"
											value={person.id}
											required
											checked={i === 0}
											autofocus={i === 0}
										/>
										<Portrait
											fallback="user-round"
											person={{
												id: person.id,
												name: person.name,
												image: person.avatar
													? "/account?image=" + encodeURIComponent(person.id)
													: undefined,
											}}
										/>
										<span>
											<strong>{person.name}</strong>
											<em>{person.email}</em>
										</span>
									</label>
								))}
							</fieldset>
							<p>
								They become the administrator and you become a member, both at
								once. Only they can give the role back.
							</p>
							<p>
								Invitations you sent stop working until they resend them.
							</p>
						</>
					) : (
						<>
							<input type="hidden" name="id" value={party.me} />
							<p>
								You become a member and can no longer manage members or team
								settings.
							</p>
							<p>
								{listed(admins.map(({ name }) => name))}{" "}
								{admins.length === 1
									? "stays administrator"
									: "stay administrators"}
								. Invitations you sent stop working until an administrator
								resends them.
							</p>
						</>
					)}
				</div>
				<div class="line dialog-actions">
					<button {...closer(id)} autofocus={!only}>
						{only ? "Cancel" : "Stay administrator"}
					</button>
					<button
						class="primary"
						type="submit"
						name="action"
						value={only ? "transfer" : "member"}
					>
						{only ? "Transfer admin" : "Step down"}
					</button>
				</div>
			</form>
		</dialog>
	);
}
/** The "Administration" section of Team settings. */
export function Administration(party: Party) {
	const names = party.people
		.filter(({ role }) => role === "admin")
		.map(({ name }) => name);
	return (
		<>
			<h2>Administration</h2>
			<section class="box">
				<div class="line">
					<div>
						<strong>Administrators</strong>
						<em>
							{names.length === 1
								? names[0] + " is the only administrator."
								: listed(names) + "."}{" "}
							An administrator manages members and team settings.
							{stuck(party) && " " + nobody}
						</em>
					</div>
					<HandOverButton {...party} outlined />
				</div>
			</section>
		</>
	);
}
/** What the page says after a role changed. */
export function roleNotice(
	me: Pick<Identity, "id" | "role">,
	changed: string | null,
	people: readonly RosterRow[],
	admins: readonly string[],
) {
	if (changed === me.id && me.role === "member" && admins.length)
		return administer(admins, "now ") + ". You are a member.";
	const person = people.find(({ id }) => id === changed);
	return person && person.id !== me.id
		? `${person.name} is now ${person.role === "admin" ? "an administrator" : "a member"}.`
		: undefined;
}
