import type { Block } from "./content.js";
export function inlineCode(text: string) {
	return text
		.split(/(`[^`]+`)/)
		.map((part, index) =>
			index % 2 ? <code>{part.slice(1, -1)}</code> : part,
		);
}
export function block(
	b: Block,
	image = (id: string) => "/?view=media&id=" + encodeURIComponent(id),
) {
	switch (b.kind) {
		case "heading": {
			const Heading = (["h1", "h2", "h3", "h4", "h5", "h6"] as const)[
				b.depth - 1
			];
			return (
				<Heading data-section="" tabindex={-1} id={b.id}>
					{inlineCode(b.text)}
				</Heading>
			);
		}
		case "paragraph":
			return <p>{b.text}</p>;
		case "code":
			return (
				<pre>
					<code>{b.text}</code>
				</pre>
			);
		case "image":
			return <img src={image(b.target)} alt={b.text} width="100%" />;
		case "link":
			return (
				<p>
					<a rel="noreferrer" href={b.target}>
						{b.text}
					</a>
				</p>
			);
		case "asset":
			return (
				<p>
					<a href={image(b.target)}>Attachment · {b.text}</a>
				</p>
			);
		case "table":
			return (
				<table>
					<thead>
						<tr>
							{b.rows[0].map((cell) => (
								<th>{cell}</th>
							))}
						</tr>
					</thead>
					<tbody>
						{b.rows.slice(1).map((row) => (
							<tr>
								{row.map((cell) => (
									<td>{cell}</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			);
		case "tab":
			return (
				<section
					data-tab={b.group}
					data-selected={String(b.selected)}
					data-key={b.value}
					data-group={b.groupId}
				>
					<strong>{b.label}</strong>
					<p>{inlineCode(b.text)}</p>
				</section>
			);
		case "details":
			return (
				<details>
					<summary>{b.label}</summary>
					<p>{b.text}</p>
				</details>
			);
		default:
			return (
				<blockquote>
					<strong>{b.label}</strong>
					<p>{b.text}</p>
				</blockquote>
			);
	}
}
