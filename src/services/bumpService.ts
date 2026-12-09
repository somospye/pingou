import { CONFIG } from "@/config";
import type { Logger } from "@/core/logger";
import type { DiscordApi } from "@/core/ports";
import { COLORS, card } from "@/discord/cards";
import { bumpRow } from "@/discord/components";
import type { CommunityRepository, LastBump } from "@/repositories/communityRepository";
import type { SchedulerService } from "./schedulerService";

const COOLDOWN_MS = 2 * 60 * 60 * 1000;

export class BumpService {
	private cachedRoleId: string | null = null;

	constructor(
		private readonly repo: CommunityRepository,
		private readonly scheduler: SchedulerService,
		private readonly discord: DiscordApi,
		private readonly logger: Logger,
	) {
		this.scheduler.register("bump_reminder", () => this.remind());
	}

	async addBump(userId: string): Promise<void> {
		await this.repo.upsertBump(userId);
	}

	async getLastBump(userId?: string): Promise<LastBump | null> {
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
			.sendMessage(message.channelId, { components: [bumpRow()] })
			.catch((error) => this.logger.error({ error }, "failed to send bump button"));
	}

	private async remind(): Promise<void> {
		if (!CONFIG.CHANNELS.BUMP) return;
		const roleId = await this.ensureBumpRole().catch(() => null);
		await this.discord
			.sendMessage(CONFIG.CHANNELS.BUMP, {
				...card({
					color: COLORS.green,
					icon: "bump",
					title: "¡Ya se puede volver a bumpear!",
					body: [roleId ? `<@&${roleId}>` : null, "Usa `/bump` para ganar pyecoins."],
				}),
				allowed_mentions: roleId ? { roles: [roleId] } : { parse: [] },
			})
			.catch((error) => this.logger.error({ error }, "failed to send bump reminder"));
	}
}
