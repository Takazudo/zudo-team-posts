import type { Identity } from "./auth.js";
import { Icon } from "./icons.js";
import { type Client, descriptions, permissions } from "./registry.js";
import type { Frame } from "./shell.js";

export interface ListedConnection {
	id: string;
	client: Client["id"];
	resource: string;
	scopes: string;
	expires: number;
	last_used: number | null;
}
const path = "/connections";
const when = (time: number) =>
	new Date(time).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const channel = (c: ListedConnection) =>
	c.resource.endsWith("/api/mcp") ? "MCP" : "REST";

function Heading({ title, back }: { title: string; back?: boolean }) {
	return (
		<>
			<a class="back-link" href={back ? path : "/account"}>
				<Icon name="chevron-left" />
				{back ? "Connections" : "Personal settings"}
			</a>
			<h1>{title}</h1>
		</>
	);
}

export function connectionList(
	frame: Frame,
	me: Identity,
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
			<Heading title="Connections" />
			<p>Signed in as {me.name}</p>
			<p>
				Each connection gives one app access on your behalf. Manage a connection
				to review or revoke its permissions.
			</p>
			<section class="box" aria-label="Connected agents">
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
								<em>Last used: {c.last_used ? when(c.last_used) : "never"}</em>
								<em>Expires: {when(c.expires)}</em>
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
	);
}

export function connectionDetails(frame: Frame, c: ListedConnection) {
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
					Last used: {c.last_used ? when(c.last_used) : "never"}
					<br />
					Expires: {when(c.expires)}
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
	);
}
