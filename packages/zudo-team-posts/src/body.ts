/**
 * The body of a request, or null when it has more than `limit` bytes. A sender
 * can leave the length out, so only counting tells.
 */
export async function payload(request: Request, limit: number) {
	const parts: BlobPart[] = [];
	const reader = request.body?.getReader();
	while (reader) {
		const { value, done } = await reader.read();
		if (done) break;
		limit -= value.length;
		if (limit < 0) {
			await reader.cancel();
			return null;
		}
		parts.push(value);
	}
	return new Blob(parts);
}

/** The fields of a form, or null when it is too long. */
export async function formFields(request: Request, limit: number) {
	const body = await payload(request, limit);
	return body && new URLSearchParams(await body.text());
}
