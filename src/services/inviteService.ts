import type { Logger } from "@/core/logger";
import type { DiscordApi, InviteInfo } from "@/core/ports";
import type { InviteRepository } from "@/repositories/inviteRepository";

export class InviteService {
	private readonly cache = new Map<string, Map<string, number>>();

	constructor(
		private readonly repo: InviteRepository,
		private readonly discord: DiscordApi,
		private readonly logger: Logger,
	) {}

	async initGuild(guildId: string): Promise<void> {
		const invites = await this.discord.listInvites(guildId).catch(() => []);
		const guildCache = new Map<string, number>();
		for (const invite of invites) {
			guildCache.set(invite.code, invite.uses);
			if (invite.inviterId) {
				await this.repo
					.upsertInvite(invite.code, invite.inviterId, guildId, invite.uses)
					.catch((error) => this.logger.warn({ error }, "failed to upsert invite"));
			}
		}
		this.cache.set(guildId, guildCache);
	}

	async detectUsedInvite(guildId: string): Promise<InviteInfo | null> {
		const current = await this.discord.listInvites(guildId).catch(() => []);
		const cached = this.cache.get(guildId);
		if (!cached) {
			await this.initGuild(guildId);
			return null;
		}

		const used = current.find((invite) => invite.uses > (cached.get(invite.code) ?? 0)) ?? null;
		if (used) {
			await this.repo
				.incrementUses(used.code)
				.catch((error) => this.logger.warn({ error }, "failed to increment invite uses"));
		}

		const updated = new Map<string, number>();
		for (const invite of current) updated.set(invite.code, invite.uses);
		this.cache.set(guildId, updated);
		return used;
	}

	async trackCreated(code: string, inviterId: string, guildId: string): Promise<void> {
		this.cache.get(guildId)?.set(code, 0);
		await this.repo
			.upsertInvite(code, inviterId, guildId, 0)
			.catch((error) => this.logger.warn({ error }, "failed to track invite"));
	}

	cacheRemove(code: string, guildId: string): void {
		this.cache.get(guildId)?.delete(code);
	}
}
