import type { Identity } from "./auth.js";
import { type Client, descriptions, permissions } from "./registry.js";
import { BackLink, type Frame } from "./shell.js";
import type { Times } from "./time.js";

export interface ListedConnection {
	id: string;
	client: Client["id"];
	resource: string;
	scopes: string;
	expires: number;
	last_used: number | null;
	/** Allowed, but the app has not come back for its access yet. */
	pending: number;
}
const path = "/connections";
const lastUsed = ({ last_used, pending }: ListedConnection, times: Times) =>
	pending ? (
		"Waiting for the app to connect"
	) : (
		<>Last used: {last_used ? times.ago(Math.floor(last_used / 1000)) : "never"}</>
	);
const expires = (c: ListedConnection, times: Times) =>
	times.ago(Math.floor(c.expires / 1000));
const channel = (c: ListedConnection) =>
	c.resource.endsWith("/api/mcp") ? "MCP" : "REST";

function Heading({ title, back }: { title: string; back?: boolean }) {
	return (
		<>
			<BackLink
				href={back ? path : "/account"}
				label={back ? "Connected apps" : "Your account"}
			/>
			<h1>{title}</h1>
		</>
	);
}

export function connectionList(
	frame: Frame,
	me: Identity,
	times: Times,
	connections: ListedConnection[],
	{ focus, revoked }: { focus?: string | null; revoked?: string },
) {
	return frame(
		<div class="personal account">
			{revoked !== undefined && (
				<output id="feedback" tabindex={-1} autofocus>
					Access revoked for {revoked}.
				</output>
			)}
			<Heading title="Connected apps" />
			<p>Signed in as {me.name}</p>
			<p>
				Each connection gives one app access on your behalf. Manage a connection
				to review or revoke its permissions.
			</p>
			<section class="box" aria-label="Connected apps">
				{connections.map((c) => {
					const access = c.scopes.split(" ").join(", ");
					return (
						<div class="setting-row">
							<div>
								<strong>
									{c.client} · {channel(c)}
								</strong>
								<em>
									{access} · via {me.name}
								</em>
								<em>{lastUsed(c, times)}</em>
								<em>Expires: {expires(c, times)}</em>
							</div>
							<a
								class="outlined"
								href={path + "?manage=" + encodeURIComponent(c.id)}
								aria-label={`Manage ${c.client} ${channel(c)} · ${access}`}
								autofocus={focus === c.id}
							>
								Manage
							</a>
						</div>
					);
				})}
				{!connections.length && <p>No active connections.</p>}
			</section>
		</div>,
		{ title: "Connected apps" },
	);
}

export function connectionDetails(
	frame: Frame,
	times: Times,
	c: ListedConnection,
) {
	const granted = c.scopes.split(" ");
	return frame(
		<div class="personal account">
			<Heading title="Manage connection" back />
			<section class="box">
				<h2 tabindex={-1} autofocus>
					{c.client}
				</h2>
				<p>{c.resource}</p>
				<ul>
					{permissions
						.filter((p) => granted.includes(p))
						.map((p) => (
							<li>{descriptions[p]}</li>
						))}
				</ul>
				<p>
					{lastUsed(c, times)}
					<br />
					Expires: {expires(c, times)}
				</p>
				<p id="consequence">
					Revoking access stops this connection immediately. Existing articles
					stay in the team. To reconnect, you’ll need to approve access again.
				</p>
				<form method="post" class="line">
					<a
						class="outlined"
						href={path + "?focus=" + encodeURIComponent(c.id)}
					>
						Cancel
					</a>
					<button
						type="submit"
						class="primary"
						name="confirm"
						value={c.id}
						aria-describedby="consequence"
					>
						Confirm revocation
					</button>
				</form>
			</section>
		</div>,
		{ title: "Manage connection" },
	);
}
