import { and, desc, eq, gt, lt } from "drizzle-orm";
import type { AiSource, ChatTurn } from "@/core/types";
import type { AppDatabase } from "@/database/client";
import {
	aiConversationSummaries,
	aiHistory,
	aiRecentSources,
	aiSources,
} from "@/database/schema/ai";

export interface AiTurnRow {
	role: ChatTurn["role"];
	content: string;
	createdAt: Date;
}

export class AiRepository {
	constructor(private readonly db: AppDatabase) {}

	async addTurns(
		userId: string,
		channelId: string | null,
		guildId: string | null,
		turns: readonly ChatTurn[],
	): Promise<void> {
		if (turns.length === 0) return;
		await this.db.insert(aiHistory).values(
			turns.map((turn) => ({
				userId,
				channelId,
				guildId,
				role: turn.role,
				content: turn.content,
			})),
		);
	}

	async findRecent(
		userId: string,
		channelId: string | null,
		since: Date,
		limit: number,
	): Promise<AiTurnRow[]> {
		const conditions = [eq(aiHistory.userId, userId), gt(aiHistory.createdAt, since)];
		if (channelId) conditions.push(eq(aiHistory.channelId, channelId));
		const rows = await this.db
			.select({ role: aiHistory.role, content: aiHistory.content, createdAt: aiHistory.createdAt })
			.from(aiHistory)
			.where(and(...conditions))
			.orderBy(desc(aiHistory.createdAt))
			.limit(limit);
		return rows.reverse();
	}

	async deleteByUser(userId: string): Promise<number> {
		const rows = await this.db
			.delete(aiHistory)
			.where(eq(aiHistory.userId, userId))
			.returning({ id: aiHistory.id });
		return rows.length;
	}

	async deleteOlderThan(date: Date): Promise<void> {
		await this.db.delete(aiHistory).where(lt(aiHistory.createdAt, date));
	}

	async getSummary(conversationKey: string): Promise<string | null> {
		const [row] = await this.db
			.select({ summary: aiConversationSummaries.summary })
			.from(aiConversationSummaries)
			.where(eq(aiConversationSummaries.conversationKey, conversationKey))
			.limit(1);
		return row?.summary ?? null;
	}

	async upsertSummary(conversationKey: string, summary: string): Promise<void> {
		await this.db
			.insert(aiConversationSummaries)
			.values({ conversationKey, summary })
			.onConflictDoUpdate({
				target: aiConversationSummaries.conversationKey,
				set: { summary, updatedAt: new Date() },
			});
	}

	async saveSources(key: string, urls: readonly string[], expiresAt: Date): Promise<void> {
		await this.db
			.insert(aiSources)
			.values({ key, urls: [...urls], expiresAt })
			.onConflictDoUpdate({ target: aiSources.key, set: { urls: [...urls], expiresAt } });
	}

	async getSources(key: string, now = new Date()): Promise<string[] | null> {
		const [row] = await this.db.select().from(aiSources).where(eq(aiSources.key, key)).limit(1);
		if (!row) return null;
		if (row.expiresAt.getTime() <= now.getTime()) {
			await this.db.delete(aiSources).where(eq(aiSources.key, key));
			return null;
		}
		return row.urls;
	}

	async saveRecentSources(
		userId: string,
		sources: readonly AiSource[],
		expiresAt: Date,
	): Promise<void> {
		await this.db
			.insert(aiRecentSources)
			.values({ userId, sources: [...sources], expiresAt })
			.onConflictDoUpdate({
				target: aiRecentSources.userId,
				set: { sources: [...sources], expiresAt },
			});
	}

	async getRecentSources(userId: string, now = new Date()): Promise<AiSource[]> {
		const [row] = await this.db
			.select()
			.from(aiRecentSources)
			.where(eq(aiRecentSources.userId, userId))
			.limit(1);
		if (!row) return [];
		if (row.expiresAt.getTime() <= now.getTime()) {
			await this.db.delete(aiRecentSources).where(eq(aiRecentSources.userId, userId));
			return [];
		}
		return row.sources;
	}

	async cleanup(now: Date): Promise<void> {
		await this.db.delete(aiSources).where(lt(aiSources.expiresAt, now));
		await this.db.delete(aiRecentSources).where(lt(aiRecentSources.expiresAt, now));
	}
}
