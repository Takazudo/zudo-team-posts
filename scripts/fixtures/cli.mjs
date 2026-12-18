// Local fixture commands. Separate from scripts/local.mjs so the fixture
// modules can import it without a top-level-await cycle.
import { migrate, worker } from "../local.mjs";
import { agentClients, studioPals } from "./studio-pals.mjs";
import { quickSignIn } from "./quick-signin.mjs";

const mf = await worker(true, undefined, agentClients);
try {
	const db = await mf.getD1Database("DB");
	switch (process.argv[2]) {
		case "reset":
			await migrate(db, true);
			await migrate(db);
			await studioPals(mf);
			console.log("Local state reset to the Studio pals fixture");
			break;
		case "serve":
			console.log(
				(await studioPals(mf))
					? "Seeded the Studio pals fixture"
					: "Fixture already present",
			);
			console.log("Quick sign-in", await quickSignIn(mf));
			console.log("Local preview", String(await mf.ready));
			await new Promise((resolve) => process.once("SIGINT", resolve));
			break;
		default:
			throw Error("Expected reset or serve");
	}
} finally {
	mf.quickSignIn?.close();
	await mf.dispose();
}
