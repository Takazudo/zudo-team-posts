import {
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
if (process.argv.includes("--create"))
	writeFileSync("examples/local/protocol.tsx", protocolSource, { flag: "wx" });
else if (readFileSync("examples/local/protocol.tsx", "utf8") !== protocolSource)
	throw Error("Review examples/local/protocol.tsx before upgrading");
