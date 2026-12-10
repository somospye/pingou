import { and, arrayContains, desc, eq, lt, not, sql } from "drizzle-orm";
import type { AppDatabase } from "@/database/client";
import {
	adPosts,
	bumps,
	censorWords,
	deletedForumPosts,
	pendingPostMoves,
	starboardPosts,
	suggestions,
} from "@/database/schema/community";

export interface AdPostRow {
	id: number;
	userId: string;
	channelId: string;
	contentHash: string;
	/** Hashes con clave de cada palabra, separados por espacios; nunca el texto. */
	wordHashes: string;
	createdAt: Date;
}

export interface LastBump {
	userId: string;
	bumps: number;
	updatedAt: Date;
	remainingSeconds: number;
}

export interface PendingMoveRow {
	threadId: string;
	targetForumId: string;
	reason: string;
	initiatorId: string;
	voterIds: string[];
	createdAt: Date;
}

export interface SuggestionRow {
	messageId: string;
	channelId: string;
	userId: string;
	content: string;
	createdAt: Date;
}

export class CommunityRepository {
	constructor(private readonly db: AppDatabase) {}

	// -- advertising ---------------------------------------------------------

	async createAdPost(data: {
		userId: string;
		channelId: string;
		contentHash: string;
		wordHashes: string;
	}): Promise<void> {
		await this.db.insert(adPosts).values(data);
	}

	async findRecentAdPosts(userId: string, channelId: string, since: Date): Promise<AdPostRow[]> {
		return (await this.db
			.select()
			.from(adPosts)
			.where(
				and(
					eq(adPosts.userId, userId),
					eq(adPosts.channelId, channelId),
					sql`${adPosts.createdAt} >= ${since}`,
				),
			)
			.orderBy(desc(adPosts.createdAt))) as AdPostRow[];
	}

	async deleteOldAdPosts(cutoff: Date): Promise<void> {
		await this.db.delete(adPosts).where(lt(adPosts.createdAt, cutoff));
	}

	// -- bumps ---------------------------------------------------------------

	async upsertBump(userId: string): Promise<void> {
		await this.db
			.insert(bumps)
			.values({ userId })
			.onConflictDoUpdate({
				target: bumps.userId,
				set: { bumps: sql`${bumps.bumps} + 1`, updatedAt: sql`now()` },
			});
	}

	async findLastBump(userId?: string): Promise<LastBump | null> {
		const remaining = sql<number>`GREATEST(EXTRACT(EPOCH FROM (${bumps.updatedAt} + interval '2 hours' - now())), 0)`;
		const query = this.db
			.select({
				userId: bumps.userId,
				bumps: bumps.bumps,
				updatedAt: bumps.updatedAt,
				remainingSeconds: remaining,
			})
			.from(bumps);
		const rows = userId
			? await query.where(eq(bumps.userId, userId)).limit(1)
			: await query.orderBy(desc(bumps.updatedAt)).limit(1);
		const row = rows[0];
		return row ? { ...row, remainingSeconds: Number(row.remainingSeconds) } : null;
	}

	// -- forum moves ---------------------------------------------------------

	async createPendingMove(data: {
		threadId: string;
		targetForumId: string;
		reason: string;
		initiatorId: string;
	}): Promise<void> {
		await this.db
			.insert(pendingPostMoves)
			.values({ ...data, voterIds: [] })
			.onConflictDoNothing();
	}

	async findPendingMove(threadId: string): Promise<PendingMoveRow | null> {
		const [row] = await this.db
			.select()
			.from(pendingPostMoves)
			.where(eq(pendingPostMoves.threadId, threadId))
			.limit(1);
		return row ?? null;
	}

	async addMoveVoter(threadId: string, voterId: string): Promise<PendingMoveRow | null> {
		const [row] = await this.db
			.update(pendingPostMoves)
			.set({ voterIds: sql`array_append(${pendingPostMoves.voterIds}, ${voterId})` })
			.where(
				and(
					eq(pendingPostMoves.threadId, threadId),
					not(arrayContains(pendingPostMoves.voterIds, [voterId])),
				),
			)
			.returning();
		return row ?? null;
	}

	async deletePendingMove(threadId: string): Promise<PendingMoveRow[]> {
		return (await this.db
			.delete(pendingPostMoves)
			.where(eq(pendingPostMoves.threadId, threadId))
			.returning()) as PendingMoveRow[];
	}

	async deleteOldMoves(cutoff: Date): Promise<void> {
		await this.db.delete(pendingPostMoves).where(lt(pendingPostMoves.createdAt, cutoff));
	}

	// -- forum deletions -----------------------------------------------------

	async recordDeletedForumPost(data: {
		threadId: string;
		forumId: string;
		authorId: string | null;
		title: string;
	}): Promise<void> {
		await this.db.insert(deletedForumPosts).values(data);
	}

	// -- censor --------------------------------------------------------------

	async listCensorWords(): Promise<string[]> {
		const rows = await this.db.select({ word: censorWords.word }).from(censorWords);
		return rows.map((row) => row.word);
	}

	async addCensorWord(word: string): Promise<boolean> {
		const [row] = await this.db
			.insert(censorWords)
			.values({ word })
			.onConflictDoNothing()
			.returning({ word: censorWords.word });
		return Boolean(row);
	}

	async importCensorWords(words: readonly string[]): Promise<void> {
		if (words.length === 0) return;
		await this.db
			.insert(censorWords)
			.values(words.map((word) => ({ word })))
			.onConflictDoNothing();
	}

	// -- starboard -----------------------------------------------------------

	async getStarboard(originalMessageId: string): Promise<string | null> {
		const [row] = await this.db
			.select({ starboardMessageId: starboardPosts.starboardMessageId })
			.from(starboardPosts)
			.where(eq(starboardPosts.originalMessageId, originalMessageId))
			.limit(1);
		return row?.starboardMessageId ?? null;
	}

	async setStarboard(
		originalMessageId: string,
		starboardMessageId: string,
		channelId: string,
	): Promise<void> {
		await this.db
			.insert(starboardPosts)
			.values({ originalMessageId, starboardMessageId, channelId })
			.onConflictDoUpdate({
				target: starboardPosts.originalMessageId,
				set: { starboardMessageId, channelId },
			});
	}

	async deleteStarboard(originalMessageId: string): Promise<void> {
		await this.db
			.delete(starboardPosts)
			.where(eq(starboardPosts.originalMessageId, originalMessageId));
	}

	// -- suggestions ---------------------------------------------------------

	async createSuggestion(data: {
		messageId: string;
		channelId: string;
		userId: string;
		content: string;
	}): Promise<void> {
		await this.db.insert(suggestions).values(data).onConflictDoNothing();
	}

	/** Sugerencias del usuario, de la más nueva a la más vieja. */
	async findSuggestionsByUser(userId: string, limit: number): Promise<SuggestionRow[]> {
		return this.db
			.select()
			.from(suggestions)
			.where(eq(suggestions.userId, userId))
			.orderBy(desc(suggestions.createdAt))
			.limit(limit);
	}

	async findSuggestion(messageId: string): Promise<SuggestionRow | null> {
		const [row] = await this.db
			.select()
			.from(suggestions)
			.where(eq(suggestions.messageId, messageId))
			.limit(1);
		return row ?? null;
	}

	async deleteSuggestion(messageId: string): Promise<void> {
		await this.db.delete(suggestions).where(eq(suggestions.messageId, messageId));
	}
}
