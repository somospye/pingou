import { CONFIG } from "@/config";
import type { Clock } from "@/core/clock";
import type { Logger } from "@/core/logger";
import type { DiscordApi } from "@/core/ports";
import { CUSTOM_IDS } from "@/discord/customIds";
import { successEmbed } from "@/discord/embeds";
import type { CommunityRepository } from "@/repositories/communityRepository";
import type { ScheduleRow } from "@/repositories/schedulerRepository";
import type { SchedulerService } from "./schedulerService";

const COOLDOWN_MS = 2 * 60 * 60 * 1000;

export class BumpService {
	private cachedRoleId: string | null = null;

	constructor(
		private readonly repo: CommunityRepository,
		private readonly scheduler: SchedulerService,
		private readonly discord: DiscordApi,
		private readonly clock: Clock,
		private readonly logger: Logger,
	) {
		this.scheduler.register("bump_reminder", (job) => this.remind(job));
	}

	async addBump(userId: string): Promise<void> {
		await this.repo.upsertBump(userId);
	}

	async getLastBump(
		userId?: string,
	): Promise<Awaited<ReturnType<CommunityRepository["findLastBump"]>>> {
		return this.repo.findLastBump(userId);
	}

	async scheduleReminder(userId: string): Promise<void> {
		await this.scheduler.schedule("bump_reminder", userId, COOLDOWN_MS);
	}

	async ensureBumpRole(): Promise<string | null> {
		if (this.cachedRoleId) return this.cachedRoleId;
		const roles = await this.discord.listRoles(CONFIG.GUILD_ID).catch(() => []);
		const existing = roles.find((role) => role.id === CONFIG.ROLES.BUMP);
		if (existing) {
			this.cachedRoleId = existing.id;
			return existing.id;
		}
		const created = await this.discord
			.createRole(CONFIG.GUILD_ID, "Recuerdame bumpear", "Rol para recordatorios de bump")
			.catch((error) => {
				this.logger.error({ error }, "failed to create bump role");
				return null;
			});
		this.cachedRoleId = created?.id ?? null;
		return this.cachedRoleId;
	}

	/** Handles the Disboard success message. */
	async handleBump(message: {
		embeds: ReadonlyArray<{ description?: string | null }>;
		channelId: string;
		interactionMetadata?: { user?: { id?: string } } | null;
	}): Promise<void> {
		const isSuccess = message.embeds.some((embed) => embed.description?.includes("Bump done!"));
		if (!isSuccess) return;
		const userId = message.interactionMetadata?.user?.id;
		if (!userId) return;

		await this.addBump(userId);
		await this.scheduleReminder(userId);
		await this.discord
			.sendMessage(message.channelId, {
				content: "",
				components: [
					{
						type: 1,
						components: [
							{
								type: 2,
								style: 1,
								custom_id: CUSTOM_IDS.bumpToggle,
								label: "Recuérdame bumpear",
							},
						],
					},
				],
			})
			.catch((error) => this.logger.error({ error }, "failed to send bump button"));
	}

	private async remind(_job: ScheduleRow): Promise<void> {
		if (!CONFIG.CHANNELS.BUMP) return;
		const roleId = await this.ensureBumpRole().catch(() => null);
		await this.discord
			.sendMessage(CONFIG.CHANNELS.BUMP, {
				content: roleId ? `<@&${roleId}>` : "",
				embeds: [
					successEmbed("¡Ya se puede volver a bumpear!", "Usá `/bump` para ganar pyecoins."),
				],
				allowed_mentions: roleId ? { roles: [roleId] } : { parse: [] },
			})
			.catch((error) => this.logger.error({ error }, "failed to send bump reminder"));
	}

	/** Exposed for tests. */
	now(): Date {
		return this.clock.now();
	}
}
