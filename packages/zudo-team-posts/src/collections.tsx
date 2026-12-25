import { closer, DialogHeading, opener } from "./administration.js";
import type { page } from "./account.js";

/**
 * What the owner of a collection does with it on its page. `children` come first
 * in the row of buttons.
 */
export function CollectionTools({
	id,
	name,
	shared,
	children,
}: {
	id: string;
	name: string;
	shared: boolean;
	children: Parameters<typeof page>[0];
}) {
	const renaming = "rename-" + id,
		deleting = "delete-" + id;
	return (
		<div class="account collection-tools">
			{children}
			<button {...opener(renaming)}>Rename</button>
			<dialog id={renaming} class="ask" aria-labelledby={renaming + "-title"}>
				<form method="post" data-stay="">
					<DialogHeading id={renaming} title="Rename this collection" />
					<input type="hidden" name="id" value={id} />
					<div class="fields">
						<label>
							Collection name
							<input name="name" value={name} required maxlength={80} autofocus />
						</label>
					</div>
					<div class="line dialog-actions">
						<button {...closer(renaming)}>Cancel</button>
						<button class="primary" type="submit" name="action" value="rename">
							Rename
						</button>
					</div>
				</form>
			</dialog>
			<button class="danger-button" {...opener(deleting)}>
				Delete
			</button>
			<dialog id={deleting} class="ask" aria-labelledby={deleting + "-title"}>
				<form method="post">
					<DialogHeading id={deleting} title="Delete this collection?" />
					<input type="hidden" name="id" value={id} />
					<div class="fields">
						<strong>{name}</strong>
						<p>
							{shared
								? "It goes for everybody, but the posts in it stay."
								: "The posts in it stay."}{" "}
							This can’t be undone.
						</p>
					</div>
					<div class="line dialog-actions">
						<button {...closer(deleting)} autofocus>
							Keep collection
						</button>
						<button
							class="danger-fill"
							type="submit"
							name="action"
							value="delete-collection"
						>
							Delete collection
						</button>
					</div>
				</form>
			</dialog>
		</div>
	);
}
