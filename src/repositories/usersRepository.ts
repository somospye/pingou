import { desc, eq, gt, sql } from "drizzle-orm";
import type { AppDatabase } from "@/database/client";
import { users } from "@/database/schema/core";

export interface UserRow {
	userId: string;
	rep: number;
	repEmpleos: number;
}

export class UsersRepository {
	constructor(private readonly db: AppDatabase) {}

	async findOrCreate(userId: string): Promise<UserRow> {
		const [created] = await this.db
			.insert(users)
			.values({ userId })
			.onConflictDoNothing()
			.returning();
		if (created) return created;
		const [existing] = await this.db.select().from(users).where(eq(users.userId, userId)).limit(1);
		return existing ?? { userId, rep: 0, repEmpleos: 0 };
	}

	async incrementRep(userId: string, points: number): Promise<number> {
		const [row] = await this.db
			.insert(users)
			.values({ userId, rep: points })
			.onConflictDoUpdate({
				target: users.userId,
				set: { rep: sql`${users.rep} + ${points}` },
			})
			.returning({ rep: users.rep });
		return row?.rep ?? 0;
	}

	async decrementRep(userId: string, points: number): Promise<number> {
		return this.incrementRep(userId, -points);
	}

	async incrementRepEmpleos(userId: string, points: number): Promise<number> {
		const [row] = await this.db
			.insert(users)
			.values({ userId, repEmpleos: points })
			.onConflictDoUpdate({
				target: users.userId,
				set: { repEmpleos: sql`${users.repEmpleos} + ${points}` },
			})
			.returning({ repEmpleos: users.repEmpleos });
		return row?.repEmpleos ?? 0;
	}

	async getRep(userId: string): Promise<number> {
		const [row] = await this.db
			.select({ rep: users.rep })
			.from(users)
			.where(eq(users.userId, userId))
			.limit(1);
		return row?.rep ?? 0;
	}

	async getRepEmpleos(userId: string): Promise<number> {
		const [row] = await this.db
			.select({ repEmpleos: users.repEmpleos })
			.from(users)
			.where(eq(users.userId, userId))
			.limit(1);
		return row?.repEmpleos ?? 0;
	}

	async getTopRep(limit = 10): Promise<Array<{ userId: string; rep: number }>> {
		return this.db
			.select({ userId: users.userId, rep: users.rep })
			.from(users)
			.where(gt(users.rep, 0))
			.orderBy(desc(users.rep))
			.limit(limit);
	}
}
