import { desc, eq, like, sql } from "drizzle-orm";
import type { AppDatabase } from "@/database/client";
import { users } from "@/database/schema/core";
import { pendingRep, repHistory } from "@/database/schema/reputation";

export interface PendingRepRow {
	id: string;
	giverId: string;
	receiverId: string;
	originalMessageId: string;
	originalChannelId: string;
	createdAt: Date;
}

export class ReputationRepository {
	constructor(private readonly db: AppDatabase) {}

	/** History + counter in one transaction: both succeed or neither does. */
	async addReputation(
		receiverId: string,
		giverId: string,
		points: number,
		reason: string,
	): Promise<number> {
		return this.db.transaction(async (tx) => {
			await tx.insert(repHistory).values({ issuedBy: giverId, userId: receiverId, reason, points });
			const [row] = await tx
				.insert(users)
				.values({ userId: receiverId, rep: points })
				.onConflictDoUpdate({ target: users.userId, set: { rep: sql`${users.rep} + ${points}` } })
				.returning({ rep: users.rep });
			return row?.rep ?? 0;
		});
	}

	async removeReputation(
		receiverId: string,
		giverId: string,
		points: number,
		reason: string,
	): Promise<number> {
		return this.addReputation(receiverId, giverId, -Math.abs(points), reason);
	}

	async getReputation(userId: string): Promise<number> {
		const [row] = await this.db
			.select({ rep: users.rep })
			.from(users)
			.where(eq(users.userId, userId))
			.limit(1);
		return row?.rep ?? 0;
	}

	async createPending(data: Omit<PendingRepRow, "createdAt">): Promise<void> {
		await this.db.insert(pendingRep).values(data).onConflictDoNothing();
	}

	async findPendingById(id: string): Promise<PendingRepRow | null> {
		const [row] = await this.db.select().from(pendingRep).where(eq(pendingRep.id, id)).limit(1);
		return row ?? null;
	}

	async findPendingByMessageId(messageId: string): Promise<PendingRepRow[]> {
		return (await this.db
			.select()
			.from(pendingRep)
			.where(like(pendingRep.id, `${messageId}-%`))) as PendingRepRow[];
	}

	async deletePendingById(id: string): Promise<void> {
		await this.db.delete(pendingRep).where(eq(pendingRep.id, id));
	}

	async deletePendingByMessageId(messageId: string): Promise<void> {
		await this.db.delete(pendingRep).where(like(pendingRep.id, `${messageId}-%`));
	}

	async findHistory(
		userId: string,
		limit = 50,
	): Promise<Array<{ points: number; reason: string; createdAt: Date }>> {
		return this.db
			.select({
				points: repHistory.points,
				reason: repHistory.reason,
				createdAt: repHistory.createdAt,
			})
			.from(repHistory)
			.where(eq(repHistory.userId, userId))
			.orderBy(desc(repHistory.createdAt))
			.limit(limit);
	}
}
