import { page } from "./account.js";
import type { Bindings, Identity } from "./auth.js";
import { StudioMark } from "./studio.js";
import { channels, notificationPreview, type Policy } from "./notifications.js";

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
const reject = (status: number) =>
	new Response(
		page(
			<div class="tp account">
				<main>
					<h1>Settings unchanged</h1>
					<p role="alert">
						{status === 409
							? "Settings changed. Reload before saving."
							: "Check the channel, filters and disclosure acknowledgment."}
					</p>
					<a href="/?view=slack">Reload settings</a>
				</main>
			</div>,
		),
		{ status, headers: { "Content-Type": "text/html; charset=utf-8" } },
	);
export async function notificationSettings(
	request: Request,
	env: Bindings,
	me: Identity,
	team: boolean,
) {
	const db = env.DB;
	const current =
		(await db
			.prepare("SELECT * FROM tp_notification_policy WHERE singleton=1")
			.first<Policy>()) ?? initial;
	let draft = current;
	const local = new URL(env.BETTER_AUTH_URL).hostname === "127.0.0.1";
	if (request.method === "POST") {
		if (team) return reject(405);
		if (!local) return reject(403);
		if (
			request.headers.get("content-type")?.split(";")[0] !==
			"application/x-www-form-urlencoded"
		)
			return reject(415);
		if (Number(request.headers.get("content-length")) > 1024)
			return reject(413);
		const raw = await request.text();
		if (raw.length > 1024) return reject(413);
		const form = new URLSearchParams(raw);
		for (const key of form.keys())
			if (
				![
					"version",
					"action",
					"authors",
					"destination",
					"excerpt",
					"ack",
				].includes(key) ||
				form.getAll(key).length !== 1
			)
				return reject(400);
		if (form.get("version") !== String(current.version)) return reject(409);
		const action = form.get("action");
		if (action === "disable") draft = { ...initial, version: current.version };
		else {
			const destination = form.get("destination") ?? "",
				filter = form.get("authors") ?? "",
				size = form.get("excerpt");
			if (
				!channels.has(destination) ||
				!Object.hasOwn(authors, filter) ||
				(size !== "80" && size !== "180")
			)
				return reject(400);
			if (
				action !== "preview" &&
				(action !== "enable" || form.get("ack") !== "yes")
			)
				return reject(400);
			draft = {
				version: current.version,
				destination,
				authors: filter as Policy["authors"],
				excerpt: size === "80" ? 80 : 180,
				enabled: 1,
			};
		}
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
						"SELECT revision,status,attempts FROM tp_outbox ORDER BY revision DESC LIMIT 20",
					)
					.all<{ revision: number; status: string; attempts: number }>()
			).results;
	const state = current.enabled ? "Simulation enabled" : "Off";
	const [title, byline, excerpt] = notificationPreview(
		{
			name: "Yuki Mori",
			agent: "Notebook",
			client: draft.authors === "human" ? "" : "fixture",
			title: "Studio journal · 制作日誌",
			summary:
				"新しいデザインを公開しました。🌱 Our team shared the first edition of the studio journal. Sign in for the complete story.",
			body: "",
		},
		draft.excerpt,
	).split("\n");
	const content = (
		<div class="tp account notifications">
			<header>
				<a class="line" href="/">
					<StudioMark /> Team Posts
				</a>
			</header>
			<main>
				<a href={team ? "/account" : "/?view=team"}>
					‹ {team ? "Account" : "Team settings"}
				</a>
				{team ? (
					<>
						<h1>Team settings</h1>
						<div class="box">
							<a class="line" href="/account#members">
								Manage members
							</a>
							<a class="line" href="/?view=slack">
								<SlackMark /> Slack notifications{" "}
								<span class="push">{state}</span>
							</a>
						</div>
					</>
				) : (
					<>
						<h1>
							<SlackMark /> Slack notifications
						</h1>
						<p>
							<strong>Local simulation only.</strong> No messages go to Slack.
						</p>
						<p>
							Only the first publication qualifies. Drafts and updates trigger
							no notification.
						</p>
						{local ? (
							<form action="/?view=slack" method="post">
								<div class="controls">
									<input
										type="hidden"
										name="version"
										value={String(current.version)}
									/>
									<div class="box">
										<div class="line">
											<strong>Notify Slack</strong>
											<span>{state}</span>
										</div>
										<label class="line">
											Private channel
											<select class="push" name="destination">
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
											<select class="push" name="authors">
												{Object.entries(authors).map(([id, label]) => (
													<option
														key={id}
														value={id}
														selected={draft.authors === id}
													>
														{label}
													</option>
												))}
											</select>
										</label>
										<label class="line">
											Excerpt
											<select class="push" name="excerpt">
												{[80, 180].map((size) => (
													<option
														key={size}
														value={String(size)}
														selected={draft.excerpt === size}
													>
														{size} characters
													</option>
												))}
											</select>
										</label>
									</div>
									<button type="submit" name="action" value="preview">
										Refresh preview
									</button>
									<section>
										<p id="warning">
											In a live channel, everyone can read the excerpt even
											without a Team Posts account. Disabling or changing
											settings cancels pending summaries.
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
										<p>
											<button
												type="submit"
												class="primary"
												name="action"
												value="enable"
											>
												{current.enabled
													? "Save simulation"
													: "Enable simulation"}
											</button>{" "}
											{!!current.enabled && (
												<button type="submit" name="action" value="disable">
													Disable
												</button>
											)}
										</p>
									</section>
								</div>
								<div class="samples">
									<section class="box">
										<h2 class="line">
											<SlackMark /> Message preview{" "}
											<small class="push">SAMPLE</small>
										</h2>
										<strong>{channels.get(draft.destination)}</strong>
										<div class="line">
											<StudioMark />
											<strong>Team Posts</strong> APP
										</div>
										<p>{byline} published a post</p>
										<strong>{title}</strong>
										<p>{excerpt}</p>
										<a href="/?view=feed">Open team feed</a> · Sign-in required
									</section>
									<section>
										<h2>Simulation history</h2>
										{history.length ? (
											<ol>
												{history.map((row) => (
													<li key={row.revision}>
														Revision {row.revision} · {row.status} · Attempts{" "}
														{row.attempts}
													</li>
												))}
											</ol>
										) : (
											<p>No first publications queued yet.</p>
										)}
									</section>
								</div>
							</form>
						) : (
							<p>
								Simulation controls are available only on the local test host.
							</p>
						)}
					</>
				)}
			</main>
		</div>
	);
	return new Response(page(content), {
		headers: { "Content-Type": "text/html; charset=utf-8" },
	});
}
