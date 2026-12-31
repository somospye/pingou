/**
 * Fechas en la zona horaria del bot. Los modelos restan horas mal, así que
 * "mañana a las 9" o "el viernes a las 18" se calculan aquí.
 */

interface ZonedParts {
	y: number;
	m: number;
	d: number;
	h: number;
	min: number;
	/** 0 = domingo. */
	weekday: number;
}

function zonedParts(date: Date, timeZone: string): ZonedParts {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-US", {
			timeZone,
			year: "numeric",
			month: "numeric",
			day: "numeric",
			hour: "numeric",
			minute: "numeric",
			weekday: "short",
			hourCycle: "h23",
		})
			.formatToParts(date)
			.map((part) => [part.type, part.value]),
	);
	const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
		parts.weekday ?? "",
	);
	return {
		y: Number(parts.year),
		m: Number(parts.month),
		d: Number(parts.day),
		h: Number(parts.hour),
		min: Number(parts.minute),
		weekday,
	};
}

/** Fecha y hora local de la zona → timestamp. */
function zonedToTimestamp(
	timeZone: string,
	y: number,
	m: number,
	d: number,
	h: number,
	min: number,
): number {
	const guess = Date.UTC(y, m - 1, d, h, min);
	const local = zonedParts(new Date(guess), timeZone);
	const asUtc = Date.UTC(local.y, local.m - 1, local.d, local.h, local.min);
	return guess - (asUtc - guess);
}

const WEEKDAYS = [
	"domingo",
	"lunes",
	"martes",
	"miércoles",
	"jueves",
	"viernes",
	"sábado",
];

/**
 * "mañana" + "09:00" → timestamp. Sin hora, las 9:00. Un día de la semana es
 * el próximo (nunca hoy). "a las 9" sin día y ya pasada: mañana.
 */
export function dueFromDayHour(
	day: string,
	hour: string,
	now: number,
	timeZone: string,
): number | "error" {
	const today = zonedParts(new Date(now), timeZone);
	const hm = (hour || "09:00").match(/^(\d{1,2})(?::(\d{2}))?$/);
	if (!hm) return "error";
	const h = Number(hm[1]);
	const min = Number(hm[2] ?? 0);
	if (h > 23 || min > 59) return "error";
	const d = day.toLowerCase().trim();
	const date = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	if (date) {
		return zonedToTimestamp(
			timeZone,
			Number(date[1]),
			Number(date[2]),
			Number(date[3]),
			h,
			min,
		);
	}
	const weekday = WEEKDAYS.findIndex((name) =>
		d
			.replace("miercoles", "miércoles")
			.replace("sabado", "sábado")
			.includes(name),
	);
	let offsetDays: number;
	if (!d || d === "hoy") offsetDays = 0;
	else if (d.startsWith("pasado")) offsetDays = 2;
	else if (d.startsWith("mañana") || d.startsWith("manana")) offsetDays = 1;
	else if (weekday >= 0) offsetDays = (weekday - today.weekday + 7) % 7 || 7;
	else return "error";
	let due = zonedToTimestamp(
		timeZone,
		today.y,
		today.m,
		today.d + offsetDays,
		h,
		min,
	);
	if (due <= now && !d) due += 86_400_000;
	return due;
}

/**
 * Saca el día y la hora de frases como "mañana a las 9 de la mañana" o "el
 * viernes a las 6 de la tarde". Si habla de un plazo ("en 2 horas") o no trae
 * ni día ni hora, devuelve null y se usan los minutos que dio el modelo.
 */
export function whenFromText(
	text: string,
	now: number,
	timeZone: string,
): number | null {
	let t = text.toLowerCase();
	if (
		/\b(en|dentro de) (\d+|un|una|media|dos|tres|cinco|diez|quince|veinte|treinta) (min|hora|rato)/.test(
			t,
		)
	)
		return null;
	const pm = /(de|en|por) la (tarde|noche)|\d ?pm\b/.test(t);
	t = t.replace(/(de|en|por) la mañana/g, " ");
	const hm = t.match(
		/\ba las (\d{1,2})(?:[:.](\d{2}))?|\b(\d{1,2}):(\d{2})\b|\b(\d{1,2}) ?(am|pm)\b|\ba la (una)\b/,
	);
	let hour = "";
	if (hm) {
		let h = hm[7] ? 1 : Number(hm[1] ?? hm[3] ?? hm[5]);
		const min = Number(hm[2] ?? hm[4] ?? 0);
		if (pm && h < 12) h += 12;
		hour = `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
	}
	const day = /pasado mañana/.test(t)
		? "pasado"
		: /\bmañana\b/.test(t)
			? "mañana"
			: (t.match(
					/\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\b/,
				)?.[1] ?? (/\bhoy\b/.test(t) ? "hoy" : ""));
	if (!hour && !day) return null;
	const due = dueFromDayHour(day, hour, now, timeZone);
	return due === "error" ? null : due;
}

export function formatTime(at: number, timeZone: string): string {
	return new Date(at).toLocaleTimeString("es", {
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
		timeZone,
	});
}

export function shortDate(at: number, timeZone: string): string {
	return new Date(at).toLocaleDateString("es", {
		timeZone,
		day: "numeric",
		month: "numeric",
		year: "2-digit",
	});
}
