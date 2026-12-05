import { CONFIG } from "@/config";
import type { Clock } from "@/core/clock";
import { redactSecrets } from "@/core/security/redact";
import type { AiSource, ChatTurn } from "@/core/types";
import type { AiRepository } from "@/repositories/aiRepository";

const DAY_MS = 24 * 60 * 60 * 1000;

export class AiMemoryService {
	constructor(
		private readonly repo: AiRepository,
		private readonly clock: Clock,
	) {}

	async getContext(userId: string, channelId: string | null): Promise<ChatTurn[]> {
		const since = new Date(this.clock.now().getTime() - CONFIG.AI.HISTORY.MAX_AGE_DAYS * DAY_MS);
		const rows = await this.repo.findRecent(
			userId,
			channelId,
			since,
			CONFIG.AI.HISTORY.MAX_MESSAGES,
		);
		return rows.map((row) => ({ role: row.role, content: row.content }));
	}

	async record(
		userId: string,
		channelId: string | null,
		guildId: string | null,
		question: string,
		answer: string,
	): Promise<void> {
		const safeQuestion = redactSecrets(question).text.slice(0, CONFIG.AI.HISTORY.MAX_STORED_CHARS);
		const safeAnswer = redactSecrets(answer).text.slice(0, CONFIG.AI.HISTORY.MAX_STORED_CHARS);
		await this.repo.addTurns(userId, channelId, guildId, [
			{ role: "user", content: safeQuestion },
			{ role: "assistant", content: safeAnswer },
		]);
	}

	async forget(userId: string): Promise<number> {
		return this.repo.deleteByUser(userId);
	}

	async cleanup(): Promise<void> {
		const now = this.clock.now();
		await this.repo.deleteOlderThan(
			new Date(now.getTime() - CONFIG.AI.HISTORY.MAX_AGE_DAYS * DAY_MS),
		);
		await this.repo.cleanup(now);
	}

	async saveRecentSources(userId: string, sources: readonly AiSource[]): Promise<void> {
		const expiresAt = new Date(this.clock.now().getTime() + CONFIG.AI.RECENT_SOURCES_TTL_MS);
		await this.repo.saveRecentSources(userId, sources, expiresAt);
	}

	async getRecentSources(userId: string): Promise<AiSource[]> {
		return this.repo.getRecentSources(userId, this.clock.now());
	}

	async saveSources(key: string, urls: readonly string[]): Promise<void> {
		const expiresAt = new Date(this.clock.now().getTime() + 60 * 60 * 1000);
		await this.repo.saveSources(key, urls, expiresAt);
	}

	async getSources(key: string): Promise<string[] | null> {
		return this.repo.getSources(key, this.clock.now());
	}

	async getSummary(conversationKey: string): Promise<string | null> {
		return this.repo.getSummary(conversationKey);
	}

	async saveSummary(conversationKey: string, summary: string): Promise<void> {
		await this.repo.upsertSummary(conversationKey, summary);
	}
}
