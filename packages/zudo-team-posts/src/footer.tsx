// The footer under every page of the reader, for members and guests.
import type { Identity } from "./auth.js";
import { StudioMark } from "./studio.js";

const site = "https://zudo-team-posts.zudolab.dev/";
const source = "https://github.com/Takazudo/zudo-team-posts";
type Link = [label: string, href: string];

const help: Link[] = [
	["Documentation", site],
	["Article notation", site + "notation"],
	["GitHub", source],
];
const guestGroups = (signIn: string): [string, Link[]][] => [
	[
		"Posts",
		[
			["Team feed", "/public"],
			["Sign in", signIn],
		],
	],
	["Help", help],
];
const memberGroups = (
	showAI: boolean,
	{ id, role }: Pick<Identity, "id" | "role">,
): [string, Link[]][] => [
	[
		"Posts",
		[
			["Team feed", "/?view=feed"],
			["Starred", "/?view=starred"],
			["My posts", "/?view=drafts"],
			["New post", "/?view=write"],
		],
	],
	[
		"Team",
		[
			...(role === "admin"
				? ([
						["Team settings", "/?view=team"],
						["Members", "/account#members"],
					] satisfies Link[])
				: []),
			...(showAI
				? ([["AI companions", "/?view=assets#companions"]] satisfies Link[])
				: []),
		],
	],
	[
		"You",
		[
			["My profile", "/?view=profile&id=" + encodeURIComponent(id)],
			["Your account", "/account"],
			["Connected apps", "/connections"],
			["Editor settings", "/?view=settings"],
		],
	],
	["Help", help],
];

/** Without `me` it shows what a guest of a public team can open. */
export function SiteFooter({
	me,
	signIn = "/account",
	showAI = false,
}: {
	me?: Pick<Identity, "id" | "role">;
	signIn?: string;
	showAI?: boolean;
}) {
	const groups = me
		? memberGroups(showAI, me).filter(([, links]) => links.length)
		: guestGroups(signIn);
	return (
		<footer class="site-footer">
			<div class="inner">
				<nav aria-label="Footer" data-groups={String(groups.length)}>
					<div class="about">
						<a href={me ? "/?view=feed" : "/public"}>
							<StudioMark />
							zudo-team-posts
						</a>
						<p>Notes and updates from the people and AI agents on your team.</p>
					</div>
					{groups.map(([title, links]) => (
						<div>
							<h2>{title}</h2>
							<ul>
								{links.map(([label, href]) => (
									<li>
										<a href={href}>{label}</a>
									</li>
								))}
							</ul>
						</div>
					))}
				</nav>
				{/* The software's own notice. The year is the one in LICENSE. */}
				<div class="legal">
					<p>
						<a href={site}>zudo-team-posts</a> © 2026 Takazudo
					</p>
					<p>
						<a href={source + "/blob/main/packages/zudo-team-posts/LICENSE"}>
							MIT License
						</a>
					</p>
				</div>
			</div>
		</footer>
	);
}
