import { and, desc, eq, sql } from "drizzle-orm";
import type { AppDatabase } from "@/database/client";
import { inviteStats } from "@/database/schema/core";
import { inviteJoins, invites } from "@/database/schema/invites";

export interface InviteRow {
	code: string;
	inviterId: string;
	guildId: string;
	uses: number;
	createdAt: Date;
}

export interface InviteJoinRow {
	id: number;
	inviteCode: string;
	inviterId: string | null;
	userId: string;
	guildId: string;
	joinedAt: Date;
}

export class InviteRepository {
	constructor(private readonly db: AppDatabase) {}

	async upsertInvite(
		code: string,
		inviterId: string,
		guildId: string,
		uses: number,
	): Promise<void> {
		await this.db
			.insert(invites)
			.values({ code, inviterId, guildId, uses })
			.onConflictDoUpdate({ target: invites.code, set: { uses, inviterId, guildId } });
	}

	async incrementUses(code: string): Promise<void> {
		await this.db
			.update(invites)
			.set({ uses: sql`${invites.uses} + 1` })
			.where(eq(invites.code, code));
	}

	async findByInviter(inviterId: string, guildId: string): Promise<InviteRow[]> {
		return (await this.db
			.select()
			.from(invites)
			.where(and(eq(invites.inviterId, inviterId), eq(invites.guildId, guildId)))) as InviteRow[];
	}

	async logJoin(
		inviteCode: string,
		inviterId: string | null,
		userId: string,
		guildId: string,
	): Promise<void> {
		await this.db.insert(inviteJoins).values({ inviteCode, inviterId, userId, guildId });
	}

	async findLatestJoin(userId: string, guildId: string): Promise<InviteJoinRow | null> {
		const [row] = await this.db
			.select()
			.from(inviteJoins)
			.where(and(eq(inviteJoins.userId, userId), eq(inviteJoins.guildId, guildId)))
			.orderBy(desc(inviteJoins.joinedAt))
			.limit(1);
		return row ?? null;
	}

	async findJoinsByCode(inviteCode: string): Promise<InviteJoinRow[]> {
		return (await this.db
			.select()
			.from(inviteJoins)
			.where(eq(inviteJoins.inviteCode, inviteCode))) as InviteJoinRow[];
	}

	async findJoinsByInviter(inviterId: string, guildId: string): Promise<InviteJoinRow[]> {
		return (await this.db
			.select()
			.from(inviteJoins)
			.where(
				and(eq(inviteJoins.inviterId, inviterId), eq(inviteJoins.guildId, guildId)),
			)) as InviteJoinRow[];
	}

	async incrementStat(inviterId: string, guildId: string): Promise<void> {
		await this.db
			.insert(inviteStats)
			.values({ inviterId, guildId, totalInvites: 1, currentMembers: 1 })
			.onConflictDoUpdate({
				target: [inviteStats.inviterId, inviteStats.guildId],
				set: {
					totalInvites: sql`${inviteStats.totalInvites} + 1`,
					currentMembers: sql`${inviteStats.currentMembers} + 1`,
				},
			});
	}

	async decrementStat(inviterId: string, guildId: string): Promise<void> {
		await this.db
			.update(inviteStats)
			.set({ currentMembers: sql`GREATEST(${inviteStats.currentMembers} - 1, 0)` })
			.where(and(eq(inviteStats.inviterId, inviterId), eq(inviteStats.guildId, guildId)));
	}

	async getStat(
		inviterId: string,
		guildId: string,
	): Promise<{ totalInvites: number; currentMembers: number }> {
		const [row] = await this.db
			.select({
				totalInvites: inviteStats.totalInvites,
				currentMembers: inviteStats.currentMembers,
			})
			.from(inviteStats)
			.where(and(eq(inviteStats.inviterId, inviterId), eq(inviteStats.guildId, guildId)))
			.limit(1);
		return row ?? { totalInvites: 0, currentMembers: 0 };
	}
}
