// Pages show every time in the reader's zone. Mails, the tools for AI apps, Git
// copies and the last day of a deleted team stay in UTC, and say so.

/** Runs in the head of every page, so that the next page knows the zone. */
export const zoneCode: string = String.raw`try {
		const zone = "tp-zone=" + Intl.DateTimeFormat().resolvedOptions().timeZone;
		if (!document.cookie.split("; ").includes(zone))
			document.cookie = zone + "; Path=/; Max-Age=31536000; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "");
	} catch {}`;

/** Nothing for a zone that does not exist: a cookie can hold anything. */
function calendar(timeZone?: string) {
	try {
		return timeZone
			? new Intl.DateTimeFormat("en-US", {
					weekday: "short",
					month: "short",
					day: "numeric",
					year: "numeric",
					hour: "2-digit",
					minute: "2-digit",
					second: "2-digit",
					hourCycle: "h23",
					timeZoneName: "short",
					timeZone,
				})
			: undefined;
	} catch {
		return undefined;
	}
}

/** The zone that the browser reported, else the one of its address, else UTC. */
function readerCalendar(request: Request) {
	const reported = /(?:^|;\s*)tp-zone=([^;]+)/.exec(
		request.headers.get("Cookie") ?? "",
	)?.[1];
	// Cloudflare adds where a request comes from.
	const { cf } = request as Request & { cf?: { timezone?: string } };
	return (
		calendar(reported) ??
		calendar(cf?.timezone) ??
		(calendar("UTC") as Intl.DateTimeFormat)
	);
}

const dayLength = 86_400_000;
export type Times = ReturnType<typeof readerTimes>;
/** Writes times, given in seconds, for whoever sent this request. */
export function readerTimes(request: Request) {
	const format = readerCalendar(request);
	const zone = format.resolvedOptions().timeZone;
	// UTC may only be the last resort, so the reader has to know.
	const utc = zone === "UTC" ? " UTC" : "";
	const read = (at: number) => {
		const date = new Date(at * 1000);
		const { weekday, month, day, year, hour, minute, second, timeZoneName } =
			Object.fromEntries(
				format.formatToParts(date).map(({ type, value }) => [type, value]),
			) as Record<Intl.DateTimeFormatPartTypes, string>;
		const clock = `${hour}:${minute}`;
		return {
			iso: date.toISOString(),
			full: `${weekday}, ${month} ${day}, ${year}, ${clock}:${second} ${timeZoneName}`,
			day: `${month} ${day}`,
			year,
			clock,
			// Counts days of the calendar, because summer time makes one of them
			// 23 and one 25 hours long.
			number:
				Date.parse(
					`${weekday}, ${day.padStart(2, "0")} ${month} ${year} 00:00:00 GMT`,
				) / dayLength,
		};
	};
	type Reading = ReturnType<typeof read>;
	const now = Math.floor(Date.now() / 1000);
	const today = read(now);
	const time = ({ iso, full }: Reading, text: string) => (
		<time datetime={iso} title={full}>
			{text}
		</time>
	);
	const date = ({ day, year }: Reading) =>
		year === today.year ? day : `${day}, ${year}`;
	/** "5m ago", "in 5m", "Mar 14" or "Mar 14, 2024". */
	const ago = (at: number, before = "") => {
		const minutes = Math.trunc((now - at) / 60),
			size = Math.abs(minutes),
			reading = read(at);
		const near = size < 60 ? size + "m" : Math.floor(size / 60) + "h";
		return time(
			reading,
			before +
				(minutes === 0
					? "Just now"
					: size >= 1440
						? date(reading)
						: minutes < 0
							? "in " + near
							: near + " ago"),
		);
	};
	return {
		zone,
		utc,
		ago,
		/** The same, after somebody's name. */
		timestamp: (at: number) => ago(at, "·\u00a0 "),
		/** "Today", "Yesterday", "Mar 14" or "Mar 14, 2024". */
		day(at: number) {
			const reading = read(at),
				past = today.number - reading.number;
			return past === 0 ? "Today" : past === 1 ? "Yesterday" : date(reading);
		},
		/** "21:00". */
		clock(at: number) {
			const reading = read(at);
			return time(reading, reading.clock);
		},
		/** "Mar 14, 2025, 21:00". */
		stamp(at: number) {
			const { day, year, clock } = read(at);
			return `${day}, ${year}, ${clock}${utc}`;
		},
		/** "21:00" today, "2025-03-14 21:00" before that. */
		sent(at: number) {
			const reading = read(at),
				{ number, clock } = reading;
			const day = new Date(number * dayLength).toISOString().slice(0, 10);
			return time(reading, number === today.number ? clock : `${day} ${clock}`);
		},
	};
}
