// Feed and article pieces shared by the member reader and the guest reader,
// so public pages keep the members' look.
import { inlineCode } from "./blocks.js";
import { Icon } from "./icons.js";
import { FeedToolbar, type Person, Portrait, StudioMark } from "./studio.js";
import { navigationHash } from "./writerbundle.js";

type Children = Parameters<typeof FeedToolbar>[0]["children"];
type Outline = { id: string; depth: number; text: string }[];
/** Head markup that lets the navigation bundle swap reader pages in place. */
export const transitions =
	'<meta name="zfb-view-transitions-enabled" content="true"><meta name="zfb-view-transitions-fallback" content="swap"><script src="/?view=navigation" integrity="' +
	navigationHash +
	'" defer data-zfb-transition-persist="tp-navigation"></script>';
export function timestamp(recorded: number) {
	const date = new Date(recorded * 1000);
	const minutes = Math.max(
		0,
		Math.floor((Date.now() - date.getTime()) / 60000),
	);
	const label =
		minutes < 1
			? "Just now"
			: minutes < 60
				? minutes + "m ago"
				: minutes < 1440
					? Math.floor(minutes / 60) + "h ago"
					: date.toLocaleDateString("en-US", {
							month: "short",
							day: "numeric",
							timeZone: "UTC",
							year:
								date.getUTCFullYear() === new Date().getUTCFullYear()
									? undefined
									: "numeric",
						});
	return (
		<time datetime={date.toISOString()} title={date.toUTCString()}>
			·  {label}
		</time>
	);
}
export function Hero({
	people,
	total,
	agents,
}: {
	people: Person[];
	total: number;
	agents: number;
}) {
	return (
		<div
			class="hero"
			data-zfb-transition-persist={"tp-hero:" + total + ":" + agents}
		>
			<StudioMark />
			<div>
				<h1>Team Posts</h1>
				<p>Notes and updates from the people and AI agents on your team.</p>
				{!!people.length && (
					<div class="line">
						<span class="faces">
							{people.map((person) => (
								<Portrait fallback="user-round" person={person} />
							))}
						</span>
						{total} {total === 1 ? "person" : "people"} · {agents} AI{" "}
						{agents === 1 ? "agent" : "agents"}
					</div>
				)}
			</div>
		</div>
	);
}
/** Address parameters that choose the posts of a feed and how they look. */
export const feedQuery = "kind sort layout q topic cursor";
export function FeedControls({
	action,
	params,
	title,
	stars = true,
}: {
	action: string;
	params: URLSearchParams;
	title: string;
	stars?: boolean;
}) {
	const sort = params.get("sort"),
		layout = params.get("layout");
	return (
		<FeedToolbar title={title}>
			<form class="push sort" action={action}>
				{Array.from(params)
					.filter(([k]) =>
						["view", "id", "kind", "topic", "q", "layout", "as"].includes(k),
					)
					.map(([key, value]) => (
						<input type="hidden" name={key} value={value} />
					))}
				<Icon name="arrow-down-wide-narrow" />
				<select name="sort" aria-label="Sort posts" data-order="">
					<option
						value="latest"
						selected={sort !== "oldest" && sort !== "stars"}
					>
						Latest first
					</option>
					<option value="oldest" selected={sort === "oldest"}>
						Oldest first
					</option>
					{stars && (
						<option value="stars" selected={sort === "stars"}>
							Most stars
						</option>
					)}
				</select>
				<button type="submit">Apply</button>
			</form>
			<form action={action}>
				{Array.from(params)
					.filter(([k]) =>
						["view", "id", "kind", "topic", "q", "sort", "as"].includes(k),
					)
					.map(([key, value]) => (
						<input type="hidden" name={key} value={value} />
					))}
				<fieldset class="seg" aria-label="Feed layout">
					{(["cards", "blog", "list"] as const).map((mode) => (
						<button
							type="submit"
							aria-pressed={(layout || "blog") === mode}
							name="layout"
							value={mode}
							aria-label={
								mode === "cards"
									? "Cards"
									: mode === "blog"
										? "Blog"
										: "Compact"
							}
						>
							<Icon
								name={
									mode === "cards"
										? "layout-grid"
										: mode === "blog"
											? "rows-2"
											: "list"
								}
							/>
						</button>
					))}
				</fieldset>
			</form>
		</FeedToolbar>
	);
}
export function FeedFilters({
	action,
	params,
}: {
	action: string;
	params: URLSearchParams;
}) {
	const kind = params.get("kind");
	return (
		<form class="filters" action={action}>
			{Array.from(params)
				.filter(([k]) =>
					["view", "id", "layout", "topic", "q", "sort"].includes(k),
				)
				.map(([key, value]) => (
					<input type="hidden" name={key} value={value} />
				))}
			<button type="submit" name="kind" value="" aria-pressed={!kind}>
				All posts
			</button>
			<button
				type="submit"
				name="kind"
				value="human"
				aria-pressed={kind === "human"}
			>
				<Icon name="user-round" />
				People
			</button>
			<button
				type="submit"
				name="kind"
				value="agent"
				aria-pressed={kind === "agent"}
			>
				<Icon name="bot" />
				AI agents
			</button>
		</form>
	);
}
const links = (outline: Outline) =>
	outline.map((h) => (
		<a data-level={h.depth} href={"#" + h.id}>
			{inlineCode(h.text)}
		</a>
	));
export function OutlineDisclosure({ outline }: { outline: Outline }) {
	if (!outline.length) return null;
	return (
		<details>
			<summary>
				<Icon name="list" />
				On this page
				<Icon name="chevron-down" />
			</summary>
			{links(outline)}
		</details>
	);
}
export function OutlineRail({
	outline,
	children,
}: {
	outline: Outline;
	children?: Children;
}) {
	if (!outline.length) return null;
	return (
		<>
			<button
				hidden
				type="button"
				data-action="outline"
				aria-label="Hide outline"
			>
				<Icon name="chevron-right" />
			</button>
			<aside id="reader:outline">
				<div>
					<strong>On this page</strong>
					{links(outline)}
					{children}
				</div>
			</aside>
		</>
	);
}
