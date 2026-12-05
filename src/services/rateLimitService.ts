import type { Clock } from "@/core/clock";
import type { Logger } from "@/core/logger";
import type { CooldownRepository } from "@/repositories/cooldownRepository";

export class RateLimitService {
	constructor(
		private readonly repo: CooldownRepository,
		private readonly clock: Clock,
	) {}

	async getCooldown(userId: string, key: string): Promise<{ expiresAt: Date } | null> {
		return this.repo.find(userId, key, this.clock.now());
	}

	async setCooldown(userId: string, key: string, seconds: number): Promise<void> {
		await this.repo.set(userId, key, new Date(this.clock.now().getTime() + seconds * 1000));
	}

	async claim(
		userId: string,
		key: string,
		maxSlots: number,
		windowSeconds: number,
	): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
		const now = this.clock.now();
		return this.repo.claimSlot(
			userId,
			key,
			maxSlots,
			new Date(now.getTime() + windowSeconds * 1000),
			now,
		);
	}

	async cleanup(logger?: Logger): Promise<void> {
		const now = this.clock.now();
		await this.repo.deleteExpired(now);
		await this.repo.deleteExpiredSlots(now);
		logger?.debug("cooldowns cleaned");
	}
}
