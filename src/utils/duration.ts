const UNITS: Record<string, number> = {
	s: 1,
	m: 60,
	h: 3600,
	d: 86400,
	w: 604800,
	mo: 2_592_000,
	month: 2_592_000,
	y: 31_536_000,
	year: 31_536_000,
};

const MAX_SECONDS = 10 * 365 * 24 * 60 * 60;

export function parseDurationToSeconds(duration: string): number | null {
	const match = /^(\d{1,7})(s|m|h|d|w|mo|month|y|year)$/i.exec(duration.trim());
	if (!match?.[1] || !match[2]) return null;
	const value = Number.parseInt(match[1], 10);
	const multiplier = UNITS[match[2].toLowerCase()];
	if (!multiplier || !Number.isSafeInteger(value)) return null;
	const seconds = value * multiplier;
	return seconds > MAX_SECONDS ? null : seconds;
}

export function formatDuration(seconds: number): string {
	if (seconds < 60) return `${seconds}s`;
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
	if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
	if (seconds < 2_592_000) return `${Math.floor(seconds / 86400)}d`;
	if (seconds < 31_536_000) return `${Math.floor(seconds / 2_592_000)}mo`;
	return `${Math.floor(seconds / 31_536_000)}y`;
}

export function formatDurationForModEmbed(seconds: number): string {
	const mins = Math.floor(seconds / 60);
	const hrs = Math.floor(mins / 60);
	const remainMins = mins % 60;
	return hrs > 0 ? `${hrs}h ${remainMins}m` : `${remainMins}m`;
}
