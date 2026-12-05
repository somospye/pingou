import { and, count, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { ModActionType } from "@/core/types";
import type { AppDatabase } from "@/database/client";
import { modActions, modUsageLimits } from "@/database/schema/moderation";

export interface ModActionInput {
	type: ModActionType;
	targetUserId: string;
	moderatorId: string;
	guildId: string;
	reason: string;
	duration?: number;
	extra?: string;
}

export interface ModActionRow {
	id: number;
	type: ModActionType;
	targetUserId: string;
	moderatorId: string;
	guildId: string;
	reason: string;
	duration: number | null;
	extra: string | null;
	createdAt: Date;
}

export class ModerationRepository {
	constructor(private readonly db: AppDatabase) {}

	async create(data: ModActionInput): Promise<ModActionRow> {
		const [row] = await this.db.insert(modActions).values(data).returning();
		if (!row) throw new Error("Failed to insert mod action");
		return row as ModActionRow;
	}

	/** Records the case and consumes one daily usage slot in one transaction. */
	async createWithUsage(data: ModActionInput): Promise<ModActionRow> {
		return this.db.transaction(async (tx) => {
			const [row] = await tx.insert(modActions).values(data).returning();
			if (!row) throw new Error("Failed to insert mod action");
			const id = `${data.moderatorId}:${data.type}`;
			const now = new Date();
			const resetsAt = new Date(now);
			resetsAt.setUTCHours(23, 59, 59, 999);
			await tx
				.insert(modUsageLimits)
				.values({
					id,
					moderatorId: data.moderatorId,
					actionType: data.type,
					usageCount: 1,
					resetsAt,
				})
				.onConflictDoUpdate({
					target: modUsageLimits.id,
					set: {
						usageCount: sql`CASE WHEN ${modUsageLimits.resetsAt} <= now() THEN 1 ELSE ${modUsageLimits.usageCount} + 1 END`,
						resetsAt: sql`CASE WHEN ${modUsageLimits.resetsAt} <= now() THEN ${resetsAt} ELSE ${modUsageLimits.resetsAt} END`,
					},
				});
			return row as ModActionRow;
		});
	}

	async findByTargetUser(targetUserId: string, guildId: string): Promise<ModActionRow[]> {
		return (await this.db
			.select()
			.from(modActions)
			.where(and(eq(modActions.targetUserId, targetUserId), eq(modActions.guildId, guildId)))
			.orderBy(desc(modActions.createdAt))) as ModActionRow[];
	}

	async findByTargetUserAndType(
		targetUserId: string,
		guildId: string,
		type: ModActionType,
	): Promise<ModActionRow[]> {
		return (await this.db
			.select()
			.from(modActions)
			.where(
				and(
					eq(modActions.targetUserId, targetUserId),
					eq(modActions.guildId, guildId),
					eq(modActions.type, type),
				),
			)
			.orderBy(desc(modActions.createdAt))) as ModActionRow[];
	}

	async getUsage(
		moderatorId: string,
		actionType: ModActionType,
	): Promise<{ usageCount: number; resetsAt: Date } | null> {
		const id = `${moderatorId}:${actionType}`;
		const [row] = await this.db
			.select()
			.from(modUsageLimits)
			.where(eq(modUsageLimits.id, id))
			.limit(1);
		if (!row) return null;
		if (row.resetsAt.getTime() <= Date.now()) {
			await this.db.delete(modUsageLimits).where(eq(modUsageLimits.id, id));
			return null;
		}
		return row;
	}

	async incrementUsage(moderatorId: string, actionType: ModActionType): Promise<number> {
		const id = `${moderatorId}:${actionType}`;
		const now = new Date();
		const resetsAt = new Date(now);
		resetsAt.setUTCHours(23, 59, 59, 999);
		const [row] = await this.db
			.insert(modUsageLimits)
			.values({ id, moderatorId, actionType, usageCount: 1, resetsAt })
			.onConflictDoUpdate({
				target: modUsageLimits.id,
				set: {
					usageCount: sql`CASE WHEN ${modUsageLimits.resetsAt} <= now() THEN 1 ELSE ${modUsageLimits.usageCount} + 1 END`,
					resetsAt: sql`CASE WHEN ${modUsageLimits.resetsAt} <= now() THEN ${resetsAt} ELSE ${modUsageLimits.resetsAt} END`,
				},
			})
			.returning({ usageCount: modUsageLimits.usageCount });
		return row?.usageCount ?? 1;
	}

	async cleanupExpiredLimits(now: Date): Promise<void> {
		await this.db.delete(modUsageLimits).where(lt(modUsageLimits.resetsAt, now));
	}

	async getStatsByPeriod(
		guildId: string,
		since: Date,
	): Promise<Array<{ type: ModActionType; total: number }>> {
		const rows = await this.db
			.select({ type: modActions.type, total: count(modActions.id) })
			.from(modActions)
			.where(and(eq(modActions.guildId, guildId), gte(modActions.createdAt, since)))
			.groupBy(modActions.type)
			.orderBy(desc(count(modActions.id)));
		return rows as Array<{ type: ModActionType; total: number }>;
	}

	async getTopModerators(
		guildId: string,
		since: Date,
		limit = 10,
	): Promise<
		Array<{
			moderatorId: string;
			total: number;
			bans: number;
			kicks: number;
			mutes: number;
			warns: number;
			restricts: number;
		}>
	> {
		return this.db
			.select({
				moderatorId: modActions.moderatorId,
				total: count(modActions.id),
				bans: sql<number>`cast(sum(case when ${modActions.type} = 'ban' then 1 else 0 end) as int)`,
				kicks: sql<number>`cast(sum(case when ${modActions.type} = 'kick' then 1 else 0 end) as int)`,
				mutes: sql<number>`cast(sum(case when ${modActions.type} = 'mute' then 1 else 0 end) as int)`,
				warns: sql<number>`cast(sum(case when ${modActions.type} = 'warn' then 1 else 0 end) as int)`,
				restricts: sql<number>`cast(sum(case when ${modActions.type} = 'restrict' then 1 else 0 end) as int)`,
			})
			.from(modActions)
			.where(and(eq(modActions.guildId, guildId), gte(modActions.createdAt, since)))
			.groupBy(modActions.moderatorId)
			.orderBy(desc(count(modActions.id)))
			.limit(limit);
	}
}
