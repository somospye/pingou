import type { Logger } from "@/core/logger";
import type { DiscordApi } from "@/core/ports";
import type { ScheduleRow } from "@/repositories/schedulerRepository";
import type { SchedulerService } from "./schedulerService";

interface TempRolePayload {
	guildId?: string;
	roleId?: string;
}

/** Removes temporary roles (reaction roles, punishments) with a persisted job. */
export class TempRoleService {
	constructor(
		private readonly scheduler: SchedulerService,
		private readonly discord: DiscordApi,
		private readonly logger: Logger,
	) {
		this.scheduler.register("temp_role_remove", (job) => this.handle(job));
	}

	async schedule(userId: string, guildId: string, roleId: string, delayMs: number): Promise<void> {
		await this.scheduler.schedule("temp_role_remove", userId, delayMs, { guildId, roleId });
	}

	private async handle(job: ScheduleRow): Promise<void> {
		const payload = this.parse(job.payload);
		if (!payload.guildId || !payload.roleId) {
			this.logger.warn({ jobId: job.id }, "temp role job without payload");
			return;
		}
		await this.discord
			.removeRole(payload.guildId, job.userId, payload.roleId)
			.catch((error) => this.logger.error({ error }, "failed to remove temp role"));
	}

	private parse(raw: string | null): TempRolePayload {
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
}
