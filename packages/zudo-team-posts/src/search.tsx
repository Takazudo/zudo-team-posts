// The search panel that opens under the header, for members and guests, and the
// server-rendered results it loads.
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { Icon } from "./icons.js";
import { flatten } from "./inbox.js";
import { fold, searchWords, type Topics } from "./query.js";
import type { Times } from "./time.js";
import { paths, searchHash } from "./writerbundle.js";

const mostTopics = 8;

export type Found = {
	id: string;
	title: string;
	summary: string;
	topic: string;
	recorded: number;
	body: string;
};

/** Start and end of every match, merged where they touch. */
function matches(text: string, words: string[]) {
	const plain = fold(text);
	const found: [number, number][] = [];
	for (const word of words)
		for (
			let at = plain.indexOf(word);
			at >= 0;
			at = plain.indexOf(word, at + word.length)
		)
			found.push([at, at + word.length]);
	found.sort((a, b) => a[0] - b[0]);
	const merged: [number, number][] = [];
	for (const [start, end] of found) {
		const last = merged.at(-1);
		if (last && start <= last[1]) last[1] = Math.max(last[1], end);
		else merged.push([start, end]);
	}
	return merged;
}

function Marked({ text, words }: { text: string; words: string[] }) {
	let from = 0;
	const parts = matches(text, words).flatMap(([start, end]) => {
		const before = text.slice(from, start);
		from = end;
		return [before, <mark>{text.slice(start, end)}</mark>];
	});
	return (
		<bdi>
			{parts}
			{text.slice(from)}
		</bdi>
	);
}

const around = 1000;
/** Drops the notation of a piece of an article's body. */
const plainText = (body: string) =>
	flatten(
		body
			.replace(/^(?:[ \t]*(?:```|~~~|:::).*|[ \t:|-]+)$/gm, "")
			.replace(/<\/?[A-Z][^>]*>/g, " ")
			.replace(/^[ \t]*(?:>[ \t]?|[-*+][ \t]+|\d+\.[ \t]+)/gm, "")
			.replace(/\*+|~~/g, "")
			.replace(/\|/g, " "),
	);

/** Body text around the first match, when title and summary show none. */
export function excerpt(post: Found, words: string[]) {
	if (
		!words.length ||
		matches(post.title + "\n" + post.summary, words).length
	)
		return "";
	const body = fold(post.body);
	let from = 0;
	// A match may lie in notation that is dropped, such as a link's address.
	// Only a piece around each is cleaned: a body can have 100,000 characters.
	for (let tries = 0; tries < 4; tries++) {
		const found = words
			.map((word) => body.indexOf(word, from))
			.filter((at) => at >= 0);
		if (!found.length) return "";
		const at = Math.min(...found);
		const begin = Math.max(0, at - around);
		from = at + around;
		const text = plainText(post.body.slice(begin, from));
		const first = matches(text, words)[0];
		if (!first) continue;
		const start = Math.max(0, first[0] - 50);
		const end = Math.min(text.length, Math.max(first[1], start + 170));
		return (
			(begin || start ? "…" : "") +
			text
				.slice(start, end)
				// A cut can fall inside a surrogate pair.
				.replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "")
				.trim() +
			(from < body.length || end < text.length ? "…" : "")
		);
	}
	return "";
}

type Node = ReturnType<typeof Icon>;
/** The fragment the panel loads. It holds no address, id or email of a member. */
export function searchResults<Post extends Found>({
	items,
	next,
	topics,
	query,
	topic,
	href,
	credit,
	counts,
	times,
}: {
	items: Post[];
	next: string | null;
	topics: Topics;
	query: string;
	topic: string;
	href: (id: string) => string;
	credit: (post: Post) => Node;
	counts?: (post: Post) => Node;
	times: Times;
}) {
	const words = searchWords(query).flat();
	const total = topics.reduce(
		(sum, item) => sum + (!topic || item.topic === topic ? item.n : 0),
		0,
	);
	const listed = topics
		.filter((item) => item.topic.trim())
		.filter((item, index) => index < mostTopics || item.topic === topic);
	if (topic && !listed.some((item) => item.topic === topic))
		listed.push({ topic, n: 0 });
	return new Response(
		renderToString(
			<div data-found={String(total)} data-next={next ?? ""}>
				<div data-topics="">
					<button type="button" value="" aria-pressed={!topic}>
						Any
					</button>
					{listed.map((item) => (
						<button
							type="button"
							value={item.topic}
							aria-pressed={item.topic === topic}
						>
							<bdi>{item.topic}</bdi> <small>{item.n}</small>
						</button>
					))}
				</div>
				<ol>
					{items.map((post) => {
						const quote = excerpt(post, words);
						return (
							<li>
								<div class="line">
									{credit(post)}
									{times.timestamp(post.recorded)}
								</div>
								<h3>
									<a href={href(post.id)}>
										<Marked text={post.title} words={words} />
									</a>
								</h3>
								{post.summary.trim() && (
									<p>
										<Marked text={post.summary} words={words} />
									</p>
								)}
								{quote && (
									<p class="excerpt">
										<Marked text={quote} words={words} />
									</p>
								)}
								<div class="line metrics">
									{post.topic.trim() && (
										<span class="topic">{post.topic}</span>
									)}
									{counts?.(post)}
								</div>
							</li>
						);
					})}
				</ol>
			</div>,
		),
		{ headers: { "Content-Type": "text/html; charset=utf-8" } },
	);
}

/** The header's search field. The search script opens the panel while typing. */
export function SearchField({
	action,
	view,
	query,
}: {
	action: string;
	view?: string;
	query: string;
}) {
	return (
		<>
			{view ? (
				<a
					class="mobile-search"
					href="/?view=search"
					aria-label="Search posts"
					data-search-open=""
				>
					<Icon name="search" />
				</a>
			) : (
				<button
					hidden
					type="button"
					class="mobile-search"
					aria-label="Search posts"
					data-search-open=""
				>
					<Icon name="search" />
				</button>
			)}
			<form action={action} data-search="">
				<Icon name="search" />
				{view && <input type="hidden" name="view" value={view} />}
				<input
					name="q"
					aria-label="Search posts"
					aria-keyshortcuts="/ Control+K Meta+K"
					placeholder="Search posts…"
					autocomplete="off"
					enterkeyhint="search"
					value={query}
				/>
			</form>
			<script
				src={paths.search}
				integrity={searchHash}
				defer
			/>
		</>
	);
}

/** Hidden until the search script opens it under the header. */
export function SearchPanel({
	source,
	stars,
}: {
	source: string;
	stars: boolean;
}) {
	return (
		<section
			hidden
			class="search-panel"
			aria-label="Search results"
			data-search-panel={source}
			data-layout="blog"
		>
			<div class="search-tools">
				<div class="line">
					<h2 data-heading="">Search posts</h2>
					<output data-total="" />
					<button
						type="button"
						class="push"
						data-close=""
						aria-label="Close search"
					>
						<Icon name="x" />
					</button>
				</div>
				<div class="line" data-filters="">
					<fieldset class="seg" aria-label="Author" data-kind="">
						<button type="button" value="" aria-pressed="true">
							All
						</button>
						<button type="button" value="human" aria-pressed="false">
							<Icon name="user-round" />
							People
						</button>
						<button type="button" value="agent" aria-pressed="false">
							<Icon name="bot" />
							AI agents
						</button>
					</fieldset>
					<fieldset class="search-topics" aria-label="Topic" data-topic="" />
					<div class="line push">
						<select aria-label="Sort results" data-order-hits="">
							<option value="">Latest</option>
							<option value="oldest">Oldest</option>
							{stars && <option value="stars">Most stars</option>}
						</select>
						<fieldset class="seg" aria-label="Results layout" data-arrange="">
							<button type="button" value="cards" aria-label="Cards">
								<Icon name="layout-grid" />
							</button>
							<button type="button" value="blog" aria-label="Blog">
								<Icon name="rows-2" />
							</button>
							<button type="button" value="list" aria-label="Compact">
								<Icon name="list" />
							</button>
						</fieldset>
					</div>
				</div>
			</div>
			<ol class="hits" data-hits="" />
			<output class="search-note" data-note="" hidden />
			<button type="button" class="outlined" data-more-hits="" hidden>
				Show more
			</button>
		</section>
	);
}
