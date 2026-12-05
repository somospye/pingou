import { CONFIG } from "@/config";
import type { Logger } from "@/core/logger";
import type { DiscordApi } from "@/core/ports";
import { voiceRestrictDMEmbed, voiceUnrestrictDMEmbed } from "@/discord/embeds";
import type { ScheduleRow } from "@/repositories/schedulerRepository";
import type { SchedulerService } from "./schedulerService";

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

export class VoiceRestrictService {
	constructor(
		private readonly scheduler: SchedulerService,
		private readonly discord: DiscordApi,
		private readonly logger: Logger,
	) {
		this.scheduler.register("voice_unrestrict", (job) => this.handle(job));
	}

	async apply(userId: string, guildId: string, delayMs = SIX_HOURS_MS): Promise<void> {
		await this.discord.addRole(guildId, userId, CONFIG.RESTRICTIONS.VOZ).catch((error) => {
			this.logger.warn({ error }, "failed to add voice restriction role");
		});
		if (CONFIG.ROLES.NOVATO) {
			await this.discord.addRole(guildId, userId, CONFIG.ROLES.NOVATO).catch(() => {});
		}

		await this.scheduler.schedule("voice_unrestrict", userId, delayMs, { guildId });

		const guildName = await this.discord.fetchGuildName(guildId).catch(() => "el servidor");
		await this.discord
			.sendDM(userId, { embeds: [voiceRestrictDMEmbed(guildName)] })
			.catch(() => {});
	}

	private async handle(job: ScheduleRow): Promise<void> {
		const guildId = this.parseGuildId(job.payload);
		if (!guildId) {
			this.logger.warn({ jobId: job.id }, "voice restriction job without guildId");
			return;
		}
		await this.discord.removeRole(guildId, job.userId, CONFIG.RESTRICTIONS.VOZ).catch(() => {});
		const guildName = await this.discord.fetchGuildName(guildId).catch(() => "el servidor");
		await this.discord
			.sendDM(job.userId, { embeds: [voiceUnrestrictDMEmbed(guildName)] })
			.catch(() => {});
	}

	private parseGuildId(payload: string | null): string | null {
		if (!payload) return null;
		try {
			const parsed: unknown = JSON.parse(payload);
			if (typeof parsed === "object" && parsed !== null && "guildId" in parsed) {
				const value = (parsed as { guildId?: unknown }).guildId;
				return typeof value === "string" ? value : null;
			}
		} catch {
			return null;
		}
		return null;
	}

	/** Voice restrictions are persisted as scheduler jobs, so no recovery is needed. */
	async recoverOnStartup(): Promise<void> {
		this.logger.debug("voice restrictions recovered by scheduler");
	}
}
