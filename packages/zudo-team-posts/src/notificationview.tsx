import { aiIdentity, changeIdentity } from "./aiidentity.js";
import { Administration, HandOver, roster } from "./administration.js";
import { type Bindings, type Identity, sameOrigin } from "./auth.js";
import { formFields } from "./body.js";
import { CopiesBox, copies, copyAgain } from "./copies.js";
import { CloseTeam, DeleteTeam, holdings, siteName } from "./closing.js";
import { Icon } from "./icons.js";
import { channels, notificationPreview, type Policy } from "./notifications.js";
import { BackLink, type PendingFrame, problemPage } from "./shell.js";
import { StudioMark } from "./studio.js";
import { readerTimes } from "./time.js";

function SlackMark() {
	return (
		<svg aria-hidden="true" width="20" height="20" viewBox="0 0 32 32">
			{["#36c5f0", "#2eb67d", "#ecb22e", "#e01e5a"].map((fill, i) => (
				<g key={fill} fill={fill} transform={`rotate(${90 * i} 16 16)`}>
					<path d="M15 4a3.5 3.5 0 1 0-3.5 3.5H15Z" />
					<rect x="0" y="9" width="15" height="6.8" rx="3.4" />
				</g>
			))}
		</svg>
	);
}
const initial: Policy = {
	version: 0,
	enabled: 0,
	destination: "fixture-news",
	authors: "all",
	excerpt: 180,
};
const authors = {
	all: "People and AI agents",
	human: "People only",
	agent: "AI agents only",
};
function historyStatus(value: string) {
	return /^(?:pending|sending|unknown|suppressed|rejected|exhausted|simulated:\d{1,12}\.\d{6})$/.test(
		value,
	)
		? value
		: "unknown";
}
export async function notificationSettings(
	request: Request,
	env: Bindings,
	me: Identity,
	team: boolean,
	shell: PendingFrame,
) {
	const reject = (status: number, message?: string) =>
		problemPage(
			shell,
			status,
			"Settings unchanged",
			status === 409
				? "Settings changed. Reload before saving."
				: (message ??
						(team
							? "Reload Team settings and try again."
							: "Check the channel, filters and disclosure acknowledgment.")),
			{ href: team ? "/?view=team" : "/?view=slack", label: "Reload settings" },
		);
	if (me.role !== "admin") return reject(403);
	const db = env.DB;
	const current =
		(await db
			.prepare("SELECT * FROM tp_notification_policy WHERE singleton=1")
			.first<Policy>()) ?? initial;
	let draft = current;
	const local = new URL(env.BETTER_AUTH_URL).hostname === "127.0.0.1";
	// Nothing is delivered yet, so only the local test host has this page.
	if (!team && !local)
		return problemPage(shell, 404, "Not found", "This page doesn’t exist.", {
			href: "/?view=team",
			label: "Team settings",
		});
	if (request.method === "POST") {
		if (
			request.headers.get("content-type")?.split(";")[0] !==
			"application/x-www-form-urlencoded"
		)
			return reject(415);
		if (team) {
			if (!sameOrigin(request, env)) return reject(403);
			const form = await formFields(request, 1024);
			if (!form) return reject(413);
			if (form.get("action") === "identity") {
				const status = await changeIdentity(db, me.id, form);
				if (status !== 303) return reject(status);
				return new Response(null, {
					status,
					headers: { Location: "/?view=team#ai-identity" },
				});
			}
			if (form.size !== 1 || form.get("action") !== "copy") return reject(400);
			await copyAgain(env);
			return new Response(null, {
				status: 303,
				headers: { Location: "/?view=team#copies" },
			});
		}
		const form = await formFields(request, 1024);
		if (!form) return reject(413);
		for (const key of form.keys())
			if (
				![
					"version",
					"action",
					"authors",
					"destination",
					"excerpt",
					"ack",
					"enabled",
				].includes(key) ||
				form.getAll(key).length !== 1
			)
				return reject(400);
		if (form.get("version") !== String(current.version)) return reject(409);
		const intent = form.get("action");
		if (form.has("enabled") && form.get("enabled") !== "yes")
			return reject(400);
		const action =
			intent === "save" ? (form.has("enabled") ? "enable" : "disable") : intent;
		if (action !== "disable" && action !== "enable" && action !== "preview")
			return reject(400);
		const destination = form.get("destination") ?? "",
			filter = form.get("authors") ?? "",
			size = form.get("excerpt");
		if (
			!channels.has(destination) ||
			!Object.hasOwn(authors, filter) ||
			(size !== "80" && size !== "180")
		)
			return reject(400);
		if (action === "enable" && form.get("ack") !== "yes")
			return reject(
				400,
				"Acknowledge who can read the excerpt before enabling the simulation.",
			);
		draft = {
			version: current.version,
			destination,
			authors: filter as Policy["authors"],
			excerpt: size === "80" ? 80 : 180,
			enabled:
				action === "enable" || (action === "preview" && form.has("enabled"))
					? 1
					: 0,
		};
		if (action !== "preview") {
			const update = await db
				.prepare(`INSERT INTO tp_notification_policy(singleton,destination,version,enabled,authors,excerpt)
 SELECT 1,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM tp_members WHERE id=? AND role='admin')
 AND coalesce((SELECT version FROM tp_notification_policy WHERE singleton=1),0)=?
 ON CONFLICT(singleton) DO UPDATE SET destination=excluded.destination,version=excluded.version,
 enabled=excluded.enabled,authors=excluded.authors,excerpt=excluded.excerpt`)
				.bind(
					draft.destination,
					current.version + 1,
					draft.enabled,
					draft.authors,
					draft.excerpt,
					me.id,
					current.version,
				)
				.run();
			if (!update.meta.changes) return reject(409);
			return new Response(null, {
				status: 303,
				headers: { Location: "/?view=slack" },
			});
		}
	} else if (request.method !== "GET") return reject(405);
	const history = team
		? []
		: (
				await db
					.prepare(
						`SELECT revision,attempts,destination,retry_at,
 CASE WHEN status='pending' AND (policy_version<>? OR destination<>? OR ?=0)
 THEN 'suppressed' ELSE status END AS status
 FROM tp_outbox ORDER BY revision DESC LIMIT 20`,
					)
					.bind(current.version, current.destination, current.enabled)
					.all<{
						destination: string;
						retry_at: number | null;
						revision: number;
						status: string;
						attempts: number;
					}>()
			).results;
	const identity = await aiIdentity(db);
	const state = current.enabled ? "Simulation enabled" : "Off";
	const [title, byline, excerpt] = notificationPreview(
		{
			name: "Yuki Mori",
			agent: identity.enabled ? "Notebook" : null,
			client: draft.authors === "human" ? "" : "fixture",
			title: "Studio journal · 制作日誌",
			summary:
				"新しいデザインを公開しました。🌱 Our team shared the first edition of the studio journal. Sign in for the complete story.",
			body: "",
		},
		draft.excerpt,
	).split("\n");
	if (team) {
		const [people, numbers, status] = await Promise.all([
			roster(env),
			holdings(env),
			copies(env),
		]);
		return shell(
			<>
				<div class="notifications team-settings">
					<h1>Team settings</h1>
					<p>zudo-team-posts · One team</p>
					<section class="box">
						<div class="line">
							<div>
								<strong>Members</strong>
								<em>Manage team members and invitations.</em>
							</div>
							<a class="push" href="/account#members">
								<Icon name="users" /> Members
							</a>
						</div>
						{local && (
							<div class="line">
								<div>
									<strong>
										<SlackMark /> Slack notifications
									</strong>
									<em>Share a summary when a new post goes live.</em>
								</div>
								<a
									class="push"
									aria-label={
										current.enabled
											? "Simulation enabled, Slack notifications"
											: "Configure Slack notifications"
									}
									href="/?view=slack"
								>
									{current.enabled ? "Simulation enabled" : "Configure"}{" "}
									<Icon name="chevron-right" />
								</a>
							</div>
						)}
						<div class="line">
							<div>
								<strong>Public reading</strong>
								<em>Let anyone read every published post.</em>
							</div>
							<a class="push" href="/?view=public">
								Manage public reading <Icon name="chevron-right" />
							</a>
						</div>
						<div class="line">
							<div>
								<strong>Sign-in</strong>
								<em>
									Choose how members sign in: Google, password or email code.
								</em>
							</div>
							<a class="push" href="/?view=sign-in">
								Manage sign-in <Icon name="chevron-right" />
							</a>
						</div>
					</section>
					<h2>Connected apps</h2>
					<section class="box">
						<form class="line" id="ai-identity" method="post">
							<div>
								<strong id="identity-label">Show AI names and icons</strong>
								<em id="identity-detail">
									Show AI names and icons on team posts. Public readers and
									connected apps see names only. The member and AI credit stay
									visible either way.
								</em>
							</div>
							<input type="hidden" name="action" value="identity" />
							<input
								type="hidden"
								name="generation"
								value={identity.generation}
							/>
							<button
								type="submit"
								role="switch"
								aria-labelledby="identity-label"
								aria-describedby="identity-detail"
								aria-checked={identity.enabled ? "true" : "false"}
								class="push"
								name="enabled"
								value={identity.enabled ? "0" : "1"}
							>
								{identity.enabled ? "On" : "Off"}
							</button>
						</form>
						<div class="line">
							<div>
								<strong>
									<Icon name="bot" /> Your connected apps
								</strong>
								<em>
									Review or revoke the apps that act for you. Each member
									manages their own.
								</em>
							</div>
							<a class="push" href="/connections">
								Manage your apps <Icon name="chevron-right" />
							</a>
						</div>
					</section>
					<CopiesBox
						status={status}
						ready={!!env.ARTIFACTS && !!env.ARTIFACTS_NAMESPACE}
					/>
					<Administration people={people} me={me.id} />
					<DeleteTeam />
				</div>
				<div class="account">
					<HandOver people={people} me={me.id} />
					<CloseTeam numbers={numbers} site={siteName(env)} />
				</div>
			</>,
			{ title: "Team settings" },
		);
	}
	return shell(
		<div class="notifications">
			<BackLink href="/?view=team" label="Team settings" />
			<h1>Slack notifications</h1>
			<p>Send a short summary when a post is first published.</p>
			<form action="/?view=slack" method="post">
					<div class="controls">
						<input
							type="hidden"
							name="version"
							value={String(current.version)}
						/>
						<div class="box">
							<label class="line">
								<span>
									<strong>Notify Slack</strong>
									<em>New posts only. Edits and drafts stay quiet.</em>
								</span>
								<input
									class="notify-switch"
									type="checkbox"
									aria-label="Notify Slack"
									name="enabled"
									value="yes"
									checked={!!draft.enabled}
								/>
							</label>
							<label class="line">
								Private channel
								<select name="destination">
									{Array.from(channels, ([id, label]) => (
										<option
											key={id}
											value={id}
											selected={draft.destination === id}
										>
											{label}
										</option>
									))}
								</select>
							</label>
							<label class="line">
								Include
								<select name="authors">
									{Object.entries(authors).map(([id, label]) => (
										<option key={id} value={id} selected={draft.authors === id}>
											{label}
										</option>
									))}
								</select>
							</label>
							<label class="line">
								Summary length
								<select name="excerpt">
									{[80, 180].map((size) => (
										<option
											key={size}
											value={String(size)}
											selected={draft.excerpt === size}
										>
											Up to {size} characters
										</option>
									))}
								</select>
							</label>
							<em>Use the author’s summary, or an excerpt if it’s blank.</em>
						</div>
						<section class="notice">
							<strong>Local simulation only. No messages go to Slack.</strong>
							<p id="warning">
								Everyone in a live channel could read the excerpt without a
								zudo-team-posts account. Changing settings cancels pending summaries.
							</p>
							<label>
								<input
									type="checkbox"
									name="ack"
									value="yes"
									aria-describedby="warning"
								/>{" "}
								I understand who could see the excerpt.
							</label>
						</section>
						<div class="line">
							<small>
								<output>{state}</output>
							</small>
							<button type="submit" name="action" value="preview">
								Refresh preview
							</button>
							<button type="submit" class="primary" name="action" value="save">
								Save settings
							</button>
						</div>
					</div>
					<div class="samples">
						<section class="box">
							<h2 class="line">
								<SlackMark /> Message preview <small>SAMPLE</small>
							</h2>
							<strong>{channels.get(draft.destination)}</strong>
							<div class="message">
								<StudioMark />
								<div>
									<strong>zudo-team-posts</strong> <small>APP</small>
									<p>{byline} published a post</p>
									<strong>{title}</strong>
									<p>{excerpt}</p>
									<a href="/?view=feed">Open team feed</a>
								</div>
							</div>
							<em>
								<Icon name="lock" /> Everyone in the channel can read this
								summary. Sign in to open the post.
							</em>
						</section>
						<section class="box">
							<h2>Simulated deliveries</h2>
							{history.length ? (
								history.map((row) => (
									<div class="delivery" key={row.revision}>
										<strong>
											{channels.get(row.destination) ?? "Removed destination"}
										</strong>
										<p>
											Revision {row.revision} · {historyStatus(row.status)} ·
											Attempts {row.attempts}
										</p>
										{row.status === "pending" && row.retry_at !== null && (
											<em>
												Next retry ·{" "}
												{readerTimes(request).stamp(row.retry_at)}
											</em>
										)}
										{historyStatus(row.status) === "unknown" && (
											<em>Reconcile before retrying.</em>
										)}
									</div>
								))
							) : (
								<p>
									No first publications queued yet. Enable the simulation, then
									publish a test post.
								</p>
							)}
						</section>
					</div>
				</form>
		</div>,
		{ title: "Slack notifications" },
	);
}
