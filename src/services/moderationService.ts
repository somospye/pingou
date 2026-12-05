import { CONFIG } from "@/config";
import type { Clock } from "@/core/clock";
import type { Logger } from "@/core/logger";
import type { DiscordApi, MemberInfo } from "@/core/ports";
import type { ModActionType, Period } from "@/core/types";
import { modActionEmbed } from "@/discord/embeds";
import type {
	ModActionInput,
	ModActionRow,
	ModerationRepository,
} from "@/repositories/moderationRepository";
import type { ScheduleRow } from "@/repositories/schedulerRepository";
import { getPeriodStart } from "@/utils/date";
import { type TargetValidation, tierWeight, validateTarget } from "@/utils/moderation";
import type { SchedulerService } from "./schedulerService";

export interface ModerationAudit {
	caseId: number;
	type: ModActionType;
	targetUserId: string;
	targetTag: string;
	moderatorId: string;
	moderatorTag: string;
	reason: string;
	duration?: number;
	extra?: string;
	targetAvatar?: string;
}

export class ModerationService {
	constructor(
		private readonly repo: ModerationRepository,
		private readonly discord: DiscordApi,
		private readonly clock: Clock,
		private readonly logger: Logger,
		private readonly scheduler: SchedulerService,
	) {
		this.scheduler.register("mute_expire", (job) => this.handleVoiceMuteExpire(job));
		this.scheduler.register("restrict_expire", (job) => this.handleRestrictExpire(job));
	}

	tier(roleIds: readonly string[]): "helper" | "mod" | "admin" | null {
		if (roleIds.includes(CONFIG.ROLES.ADMIN)) return "admin";
		if (roleIds.includes(CONFIG.ROLES.MODERATOR)) return "mod";
		if (roleIds.includes(CONFIG.ROLES.HELPER)) return "helper";
		return null;
	}

	weight(roleIds: readonly string[]): number {
		return tierWeight(roleIds);
	}

	async checkLimit(
		moderatorId: string,
		roleIds: readonly string[],
		actionType: ModActionType,
	): Promise<{ allowed: boolean; remaining?: number; limit?: number }> {
		const tier = this.tier(roleIds);
		if (!tier) return { allowed: false };
		const limit = CONFIG.ROLE_LIMITS[tier][actionType];
		if (limit === -1) return { allowed: true };
		if (limit === 0) return { allowed: false, remaining: 0, limit: 0 };
		const usage = await this.repo.getUsage(moderatorId, actionType);
		const current = usage?.usageCount ?? 0;
		if (current >= limit) return { allowed: false, remaining: 0, limit };
		return { allowed: true, remaining: limit - current, limit };
	}

	async logAction(data: ModActionInput): Promise<ModActionRow> {
		return this.repo.createWithUsage(data);
	}

	async sendAuditLog(data: ModerationAudit): Promise<void> {
		if (!CONFIG.CHANNELS.MOD_LOG) return;
		try {
			await this.discord.sendMessage(CONFIG.CHANNELS.MOD_LOG, {
				embeds: [modActionEmbed(data)],
			});
		} catch (error) {
			this.logger.error({ error }, "failed to send moderation audit log");
		}
	}

	async getUserCases(targetUserId: string, guildId: string): Promise<ModActionRow[]> {
		return this.repo.findByTargetUser(targetUserId, guildId);
	}

	async getUserWarns(targetUserId: string, guildId: string): Promise<ModActionRow[]> {
		const sixMonthsAgo = this.clock.now();
		sixMonthsAgo.setUTCMonth(sixMonthsAgo.getUTCMonth() - 6);
		const warns = await this.repo.findByTargetUserAndType(targetUserId, guildId, "warn");
		return warns.filter((warn) => warn.createdAt >= sixMonthsAgo);
	}

	async getStats(
		guildId: string,
		period: Period,
	): Promise<Array<{ type: ModActionType; total: number }>> {
		return this.repo.getStatsByPeriod(guildId, getPeriodStart(period, this.clock.now()));
	}

	async getTopModerators(
		guildId: string,
		period: Period,
		limit = 10,
	): Promise<Awaited<ReturnType<ModerationRepository["getTopModerators"]>>> {
		return this.repo.getTopModerators(guildId, getPeriodStart(period, this.clock.now()), limit);
	}

	async scheduleVoiceMuteExpiry(userId: string, guildId: string, seconds: number): Promise<void> {
		await this.scheduler.schedule("mute_expire", userId, seconds * 1000, { guildId });
	}

	async scheduleRestrictExpiry(
		userId: string,
		guildId: string,
		roleId: string,
		seconds: number,
	): Promise<void> {
		await this.scheduler.schedule("restrict_expire", userId, seconds * 1000, { guildId, roleId });
	}

	private async handleVoiceMuteExpire(job: ScheduleRow): Promise<void> {
		const payload = this.parsePayload(job.payload);
		if (!payload?.guildId) return;
		await this.discord
			.setVoiceMute(payload.guildId, job.userId, false, "Mute expirado")
			.catch((error) => this.logger.error({ error }, "failed to lift voice mute"));
	}

	private async handleRestrictExpire(job: ScheduleRow): Promise<void> {
		const payload = this.parsePayload(job.payload);
		if (!payload?.guildId || !payload.roleId) return;
		await this.discord
			.removeRole(payload.guildId, job.userId, payload.roleId)
			.catch((error) => this.logger.error({ error }, "failed to remove restriction role"));
	}

	private parsePayload(raw: string | null): { guildId?: string; roleId?: string } | null {
		if (!raw) return null;
		try {
			const parsed: unknown = JSON.parse(raw);
			if (typeof parsed !== "object" || parsed === null) return null;
			const value = parsed as { guildId?: unknown; roleId?: unknown };
			return {
				guildId: typeof value.guildId === "string" ? value.guildId : undefined,
				roleId: typeof value.roleId === "string" ? value.roleId : undefined,
			};
		} catch {
			return null;
		}
	}

	async cleanup(): Promise<void> {
		await this.repo.cleanupExpiredLimits(this.clock.now());
	}

	validateTarget(input: {
		targetUserId: string;
		authorId: string;
		targetMember: MemberInfo | null;
		requireMember: boolean;
		moderatorRoles: readonly string[];
		selfActionMessage: string;
	}): TargetValidation {
		return validateTarget(input);
	}
}
