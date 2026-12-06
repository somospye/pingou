export interface JobPayload {
	guildId?: string;
	roleId?: string;
}

/** Scheduler payloads are JSON strings; malformed rows are treated as empty. */
export function parseJobPayload(raw: string | null): JobPayload {
	if (!raw) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) return {};
		const value = parsed as { guildId?: unknown; roleId?: unknown };
		return {
			guildId: typeof value.guildId === "string" ? value.guildId : undefined,
			roleId: typeof value.roleId === "string" ? value.roleId : undefined,
		};
	} catch {
		return {};
	}
}
