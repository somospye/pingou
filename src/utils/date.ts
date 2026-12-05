import type { Period } from "@/core/types";

/**
 * Weekly is a rolling 7×24h window; monthly is the same calendar day of the
 * previous month, clamped to the last valid day (Mar 31 -> Feb 28/29).
 * "all" is the epoch.
 */
export function getPeriodStart(period: Period, now = new Date()): Date {
	if (period === "weekly") return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
	if (period === "monthly") {
		const year = now.getUTCFullYear();
		const month = now.getUTCMonth();
		const targetMonth = month - 1;
		const targetYear = targetMonth < 0 ? year - 1 : year;
		const normalizedMonth = (targetMonth + 12) % 12;
		const lastDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
		const day = Math.min(now.getUTCDate(), lastDay);
		return new Date(
			Date.UTC(
				targetYear,
				normalizedMonth,
				day,
				now.getUTCHours(),
				now.getUTCMinutes(),
				now.getUTCSeconds(),
				now.getUTCMilliseconds(),
			),
		);
	}
	return new Date(0);
}
