import { CONFIG } from "@/config";
import type { Logger } from "@/core/logger";
import type { DiscordApi } from "@/core/ports";
import { type ReportInput, reportEmbed } from "@/discord/embeds";

export class ReportService {
	constructor(
		private readonly discord: DiscordApi,
		private readonly logger: Logger,
	) {}

	async sendReport(data: ReportInput): Promise<void> {
		await this.discord.sendMessage(CONFIG.CHANNELS.REPORTS, { embeds: [reportEmbed(data)] });
		this.logger.info({ reportedUserId: data.reportedUserId }, "report sent");
	}
}
