import { CONFIG } from "@/config";
import type { Logger } from "@/core/logger";
import type { DiscordApi } from "@/core/ports";
import type { JobRepository, PendingJobRow } from "@/repositories/jobRepository";
import type { UsersRepository } from "@/repositories/usersRepository";

export class JobService {
	constructor(
		private readonly repo: JobRepository,
		private readonly users: UsersRepository,
		private readonly discord: DiscordApi,
		private readonly logger: Logger,
	) {}

	async createPending(data: Omit<PendingJobRow, "createdAt">): Promise<void> {
		await this.repo.createPending(data);
	}

	async getPending(id: string): Promise<PendingJobRow | null> {
		return this.repo.findPending(id);
	}

	async deletePending(id: string): Promise<void> {
		await this.repo.deletePending(id);
	}

	/** Grants the priority recruiter role once the user reaches the threshold. */
	async checkAndAssignPriorityRole(guildId: string, userId: string): Promise<boolean> {
		const points = await this.users.getRepEmpleos(userId);
		if (points < CONFIG.REPUTATION_FOR_PRIORITY) return false;
		try {
			const member = await this.discord.fetchMember(guildId, userId);
			if (!member || member.roles.includes(CONFIG.ROLES.PRIORITY_RECRUITER)) return false;
			await this.discord.addRole(guildId, userId, CONFIG.ROLES.PRIORITY_RECRUITER);
			return true;
		} catch (error) {
			this.logger.error({ error }, "failed to assign priority recruiter role");
			return false;
		}
	}

	async addJobReputation(userId: string, points = 1): Promise<number> {
		return this.users.incrementRepEmpleos(userId, points);
	}
}
