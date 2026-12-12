/**
 * Ratos de ausente, como alguien que se va a comer o a hacer otra cosa. Cada
 * día tiene 4 o 5 pausas de 15 a 50 minutos a horas distintas, como mucho una
 * de madrugada. Salen de la fecha, así que un reinicio no las cambia.
 *
 * Mientras está ausente no se mete solo. Si le hablan, responde igual.
 */

export interface Break {
	start: number;
	end: number;
}

// Números pseudoaleatorios repetibles a partir de una semilla
function seeded(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state * 1664525 + 1013904223) >>> 0;
		return state / 2 ** 32;
	};
}

/** Pausas del día, en minutos desde la medianoche (hora del bot). */
export function breaksFor(date: Date, timeZone: string): Break[] {
	const day = date.toLocaleDateString("en-CA", { timeZone });
	const random = seeded(Number(day.replaceAll("-", "")));
	const total = 4 + Math.floor(random() * 2);
	const breaks: Break[] = [];
	let nightUsed = false;
	for (let tries = 0; breaks.length < total && tries < 50; tries++) {
		const start = Math.floor(random() * 24 * 60);
		const length = 15 + Math.floor(random() * 36);
		const isNight = start >= 2 * 60 && start < 7 * 60;
		if (isNight && nightUsed) continue;
		const overlaps = breaks.some((b) => start < b.end + 60 && start + length > b.start - 60);
		if (overlaps) continue;
		if (isNight) nightUsed = true;
		breaks.push({ start, end: start + length });
	}
	return breaks.sort((a, b) => a.start - b.start);
}

function minutesOfDay(date: Date, timeZone: string): number {
	const [h = "0", m = "0"] = date
		.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false })
		.split(":");
	return Number(h) * 60 + Number(m);
}

export function isAway(date: Date, timeZone: string, enabled: boolean): boolean {
	if (!enabled) return false;
	const now = minutesOfDay(date, timeZone);
	return breaksFor(date, timeZone).some((b) => now >= b.start && now < b.end);
}

export function describeBreaks(date: Date, timeZone: string): string {
	const fmt = (minutes: number) =>
		`${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
	return breaksFor(date, timeZone)
		.map((b) => `${fmt(b.start)}-${fmt(b.end)}`)
		.join(", ");
}
