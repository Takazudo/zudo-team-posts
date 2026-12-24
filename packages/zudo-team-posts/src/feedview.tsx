// Feed and article pieces shared by the member reader and the guest reader,
// so public pages keep the members' look.
import { Elements } from "./blocks.js";
import type { Heading } from "./content.js";
import { Icon } from "./icons.js";
import { FeedToolbar, type Person, Portrait, StudioMark } from "./studio.js";
import { outlineText } from "./view.js";
import { navigationHash, paths } from "./writerbundle.js";

type Children = Parameters<typeof FeedToolbar>[0]["children"];
type Outline = Heading[];
/**
 * Head markup that lets the navigation bundle swap reader pages in place.
 * The first paint waits for the reader script, which applies what the device
 * stores; browsers without this link type may paint the defaults first.
 */
export const transitions =
	'<link rel="expect" href="#reader:script" blocking="render">' +
	'<meta name="zfb-view-transitions-enabled" content="true"><meta name="zfb-view-transitions-fallback" content="swap"><script src="' +
	paths.navigation.replace("&", "&amp;") +
	'" integrity="' +
	navigationHash +
	'" defer data-zfb-transition-persist="tp-navigation"></script>';
/** A time in short form, such as "5m ago", "in 5m" or "Mar 14". */
export function day(recorded: number, before = "") {
	const date = new Date(recorded * 1000);
	const minutes = Math.trunc((Date.now() - date.getTime()) / 60000);
	const size = Math.abs(minutes);
	const near = size < 60 ? size + "m" : Math.floor(size / 60) + "h";
	const label =
		minutes === 0
			? "Just now"
			: size < 1440
				? minutes < 0
					? "in " + near
					: near + " ago"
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
			{before + label}
		</time>
	);
}
export const timestamp = (recorded: number) => day(recorded, "·\u00a0 ");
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
				<h1>zudo-team-posts</h1>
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
/** Address parameters that choose the posts of a feed. */
export const feedQuery = "kind sort q topic cursor";
/** The same feed without its search. */
export function clearSearch(action: string, params: URLSearchParams) {
	const rest = new URLSearchParams(params);
	for (const name of ["q", "cursor", "layout"]) rest.delete(name);
	return action + (rest.size ? "?" + rest : "");
}
/** The sort and layout controls of a list of posts. */
function ListControls({
	action,
	params,
	stars = true,
}: {
	action: string;
	params: URLSearchParams;
	stars?: boolean;
}) {
	const sort = params.get("sort");
	return (
		<>
			<form class="push sort" action={action}>
				{Array.from(params)
					.filter(([k]) =>
						["view", "id", "kind", "topic", "q", "as"].includes(k),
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
			{/* The device keeps this choice, so the reader script shows the control. */}
			<fieldset class="seg" aria-label="Feed layout" hidden data-layouts="">
				{(["cards", "blog", "list"] as const).map((mode) => (
					<button
						type="button"
						aria-pressed={mode === "blog"}
						value={mode}
						aria-label={
							mode === "cards" ? "Cards" : mode === "blog" ? "Blog" : "Compact"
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
		</>
	);
}
export function FeedControls({
	action,
	params,
	title,
	clear,
	stars = true,
}: {
	action: string;
	params: URLSearchParams;
	title: string;
	/** Set on search results: where the visitor leaves them. */
	clear?: string;
	stars?: boolean;
}) {
	return (
		<FeedToolbar title={title} main={!!clear}>
			{clear && (
				<a class="clear-search" href={clear}>
					Clear search
				</a>
			)}
			<ListControls action={action} params={params} stars={stars} />
		</FeedToolbar>
	);
}
/** The heading of the Starred page. Without `total` it has no controls. */
export function StarredHeading({
	params,
	total,
}: {
	params: URLSearchParams;
	total?: number;
}) {
	return (
		<div class="page-head">
			<span class="tile" aria-hidden="true">
				<Icon name="star" />
			</span>
			<div class="words">
				<h1>
					Starred{!!total && <> <small>{total}</small></>}
				</h1>
				<p>Posts you want to find again. Only you see this list.</p>
			</div>
			{!!total && (
				<div class="line toolbar">
					<ListControls action="/" params={params} />
				</div>
			)}
		</div>
	);
}
/** What the Starred page says before the first star. */
export function StarredEmpty() {
	return (
		<div class="starred-empty">
			<div class="sample" aria-hidden="true">
				<i />
				<i />
				<i />
				<span>
					<Icon name="star" /> 1
				</span>
			</div>
			<h2>No starred posts yet</h2>
			<p>Press the star on a post to keep it here. Only you see this list.</p>
			<a class="outlined" href="/?view=feed">
				Open the team feed
			</a>
		</div>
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
				.filter(([k]) => ["view", "id", "topic", "q", "sort"].includes(k))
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
			<Elements of={outlineText(h.children)} />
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
