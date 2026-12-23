export function TeamPanel({ name }: { name: string }) {
	return (
		<main class="flex">
			<p>zudo-team-posts</p>
			<h1>Welcome, {name}</h1>
			<details>
				<summary>Session details</summary>
				<p>Private team · Local preview</p>
			</details>
		</main>
	);
}
export * from "./studio.js";
export * from "./appearance.js";
