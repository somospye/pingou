import { CONFIG } from "@/config";
import type { Logger } from "@/core/logger";
import type { DiscordApi } from "@/core/ports";
import { voiceRestrictDMEmbed, voiceUnrestrictDMEmbed } from "@/discord/embeds";
import type { ScheduleRow } from "@/repositories/schedulerRepository";
import { parseJobPayload } from "@/utils/jobPayload";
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
		const guildId = parseJobPayload(job.payload).guildId;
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
}
