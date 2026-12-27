// Read-only model. The protected workflow alone can advance an active publication.
export const required = ["foundation", "initializer", "pair"];
export function nextAction(round) {
	const {
		target,
		authorized,
		base,
		head,
		evidence,
		merged,
		accepted,
		rehearsed,
		packages,
		run,
	} = round;
	if (target !== "main" || authorized !== true || !round.ship) return "skip";
	if (
		!head ||
		!base ||
		!round.frozen ||
		round.approval?.approved !== true ||
		round.approval.base !== base ||
		round.approval.head !== head ||
		evidence?.base !== base ||
		evidence.head !== head ||
		!required.every((name) => evidence.checks?.[name] === "success")
	)
		return "review";
	if (!merged) return "merge";
	if (!accepted || accepted !== round.main || !round.pushPassed) return "hold";
	if (
		packages?.length !== 2 ||
		packages.some((p) => !["absent", "verified"].includes(p))
	)
		return "hold";
	if (packages.every((p) => p === "verified"))
		return round.synced ? "done" : "sync";
	if (run === "active")
		return packages[0] === "verified"
			? "observe initializer"
			: "observe runtime";
	if (run || packages.includes("verified")) return "hold";
	if (rehearsed !== accepted) return "rehearse";
	return round.confirmation?.accepted === accepted &&
		round.confirmation.base === base &&
		round.confirmation.head === head &&
		round.confirmation.confirmed === true
		? "dispatch pair"
		: "confirm";
}
