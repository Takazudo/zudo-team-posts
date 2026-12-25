import { createServer, request } from "node:http";

/** The same site behind a slow line. As on Cloudflare, a request ends when its page is closed. */
export async function slowLine(site) {
	const server = createServer(async (incoming, response) => {
		const body = Buffer.concat(await Array.fromAsync(incoming));
		if (incoming.method === "POST") await new Promise((done) => setTimeout(done, 300));
		if (response.destroyed) return;
		const headers = { ...incoming.headers, host: site.host };
		if (headers.origin) headers.origin = site.origin;
		request(site.origin + incoming.url, { method: incoming.method, headers }, (answer) => {
			response.writeHead(answer.statusCode, answer.headers);
			answer.pipe(response);
		}).end(body);
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	server.unref();
	return `http://127.0.0.1:${server.address().port}/`;
}
