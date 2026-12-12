import { CONFIG } from "@/config";
import type { Logger } from "@/core/logger";
import type { DiscordApi, MemberInfo } from "@/core/ports";
import { repLogCard, repRoleDownCard, repRoleUpCard } from "@/discord/cards";
import type {
	AddReputationOptions,
	ReputationRepository,
} from "@/repositories/reputationRepository";

export interface RepChangeResult {
	points: number;
	prevPoints: number;
	addedRoles: string[];
	removedRoles: string[];
}

export interface RepLogData {
	giverId: string;
	giverName: string;
	receiverId: string;
	receiverName: string;
	points: number;
	newRoles: string[];
	/** Puntos dados (negativo si se quitaron). Por defecto 1. */
	amount?: number;
	reason?: string;
}

type Tier = { minPoints: number; roleId: string };

export function resolveTier(points: number, tiers: readonly Tier[]): Tier | null {
	const sorted = [...tiers].sort((a, b) => a.minPoints - b.minPoints);
	let current: Tier | null = null;
	for (const tier of sorted) {
		if (points >= tier.minPoints) current = tier;
		else break;
	}
	return current;
}

export class ReputationService {
	constructor(
		private readonly repo: ReputationRepository,
		private readonly discord: DiscordApi,
		private readonly logger: Logger,
	) {}

	async addRep(
		guildId: string,
		receiverId: string,
		giverId: string,
		amount = 1,
		reason = "ayuda",
		options: AddReputationOptions = {},
	): Promise<RepChangeResult> {
		const prevPoints = await this.repo.getReputation(receiverId);
		const points = await this.repo.addReputation(receiverId, giverId, amount, reason, options);
		return this.syncRoles(guildId, receiverId, points, prevPoints);
	}

	async removeRep(
		guildId: string,
		receiverId: string,
		giverId: string,
		amount = 1,
		reason = "manual",
	): Promise<RepChangeResult> {
		const prevPoints = await this.repo.getReputation(receiverId);
		const points = await this.repo.removeReputation(receiverId, giverId, amount, reason);
		return this.syncRoles(guildId, receiverId, points, prevPoints);
	}

	private async syncRoles(
		guildId: string,
		receiverId: string,
		points: number,
		prevPoints: number,
	): Promise<RepChangeResult> {
		const member = await this.discord.fetchMember(guildId, receiverId).catch(() => null);
		if (!member) return { points, prevPoints, addedRoles: [], removedRoles: [] };
		const { added, removed } = await this.syncMemberTierRoles(guildId, member, points);
		return { points, prevPoints, addedRoles: added, removedRoles: removed };
	}

	private async syncMemberTierRoles(
		guildId: string,
		member: MemberInfo,
		points: number,
	): Promise<{ added: string[]; removed: string[] }> {
		const currentTier = resolveTier(points, CONFIG.REP_TIERS);
		const desired = currentTier?.roleId ?? null;
		const memberRoles = new Set(member.roles);
		const toAdd = desired && !memberRoles.has(desired) ? [desired] : [];
		const toRemove = CONFIG.REP_TIERS.map((tier) => tier.roleId).filter(
			(roleId) => roleId !== desired && memberRoles.has(roleId),
		);
		if (currentTier && CONFIG.ROLES.NOVATO && memberRoles.has(CONFIG.ROLES.NOVATO)) {
			toRemove.push(CONFIG.ROLES.NOVATO);
		}

		const results = await Promise.allSettled([
			...toRemove.map((roleId) => this.discord.removeRole(guildId, member.id, roleId)),
			...toAdd.map((roleId) => this.discord.addRole(guildId, member.id, roleId)),
		]);
		const failed = results.filter((result) => result.status === "rejected");
		if (failed.length > 0)
			this.logger.warn({ failed: failed.length }, "some reputation roles failed");
		return { added: toAdd, removed: toRemove };
	}

	async sendLogRep(data: RepLogData): Promise<void> {
		if (!CONFIG.CHANNELS.REP_LOG) {
			this.logger.info(
				{ giverId: data.giverId, receiverId: data.receiverId, points: data.points },
				"rep log channel not configured",
			);
			return;
		}
		try {
			await this.discord.sendMessage(CONFIG.CHANNELS.REP_LOG, { ...repLogCard(data) });
		} catch (error) {
			this.logger.error({ error }, "failed to send reputation log");
		}
	}

	async announceRoleUp(
		channelId: string,
		userId: string,
		roleNames: string[],
		points: number,
	): Promise<void> {
		await this.discord
			.sendMessage(channelId, { ...repRoleUpCard({ userId, roleNames, points }) })
			.catch((error) => this.logger.error({ error }, "failed to announce role up"));
	}

	async announceRoleDown(
		channelId: string,
		userId: string,
		roleNames: string[],
		points: number,
	): Promise<void> {
		await this.discord
			.sendMessage(channelId, { ...repRoleDownCard({ userId, roleNames, points }) })
			.catch((error) => this.logger.error({ error }, "failed to announce role down"));
	}
}
