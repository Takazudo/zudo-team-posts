import {
	gitRouteSource,
	protocolSource,
	routeSource,
} from "../packages/zudo-team-posts/dist/routes.js";
import { writeFileSync, readFileSync } from "node:fs";
for (const [page, route] of [
	["index", "home"],
	["ready", "ready"],
	["account", "account"],
]) {
	const file = "examples/local/pages/" + page + ".tsx";
	if (process.argv.includes("--create"))
		writeFileSync(file, routeSource(route), { flag: "wx" });
	else if (readFileSync(file, "utf8") !== routeSource(route))
		throw Error("Review changes to " + file);
}
for (const [file, source] of [
	["pages/git.tsx", gitRouteSource],
	["protocol.tsx", protocolSource],
])
	if (process.argv.includes("--create"))
		writeFileSync("examples/local/" + file, source, { flag: "wx" });
	else if (readFileSync("examples/local/" + file, "utf8") !== source)
		throw Error("Review examples/local/" + file + " before upgrading");
