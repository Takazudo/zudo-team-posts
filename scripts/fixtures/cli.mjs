// Local fixture commands. Separate from scripts/local.mjs so the fixture
// modules can import it without a top-level-await cycle.
// serve [--google]: seed, quick sign-in helper, Slack sink, optional Google.
import { rmSync } from "node:fs";
import { worker } from "../local.mjs";
import { agentClients, complete, studioPals } from "./studio-pals.mjs";
import { quickSignIn } from "./quick-signin.mjs";
import { googleSimulation } from "./google.mjs";
import { drainSlack, formatSlack } from "./slack.mjs";

const google = process.argv.includes("--google")
	? googleSimulation()
	: undefined;
if (process.argv[2] === "reset") {
	// Starting it refuses while another preview still uses the state.
	await (await worker(true)).dispose();
	rmSync(".local/state", { recursive: true, force: true });
}
const mf = await worker(true, undefined, agentClients, google);
let timer;
try {
	const db = await mf.getD1Database("DB");
	switch (process.argv[2]) {
		case "reset":
			await studioPals(mf);
			console.log("Local state reset to the Studio pals fixture");
			break;
		case "serve": {
			console.log(
				(await studioPals(mf))
					? "Seeded the Studio pals fixture"
					: (await complete(db))
						? "Fixture already present"
						: "This database has a team of its own or an unfinished fixture. For a fresh fixture, stop and run pnpm db:reset:local",
			);
			const slack = [];
			const deliver = async () => {
				for (const delivery of await drainSlack(mf)) {
					slack.push(delivery);
					console.log(formatSlack(delivery));
				}
			};
			await deliver();
			timer = setInterval(() => deliver().catch(console.error), 2000);
			console.log("Quick sign-in", await quickSignIn(mf, { google, slack }));
			if (google) console.log("Google sign-in simulated on the helper page");
			console.log("Local preview", String(await mf.ready));
			await new Promise((resolve) => process.once("SIGINT", resolve));
			break;
		}
		default:
			throw Error("Expected reset or serve");
	}
} finally {
	clearInterval(timer);
	mf.quickSignIn?.close();
	await mf.dispose();
}
