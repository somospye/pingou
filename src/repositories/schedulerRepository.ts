import { and, asc, eq, inArray, lte } from "drizzle-orm";
import type { JobType } from "@/core/types";
import type { AppDatabase } from "@/database/client";
import { schedules } from "@/database/schema/core";

export interface ScheduleRow {
	id: string;
	userId: string;
	jobType: JobType;
	payload: string | null;
	expiresAt: Date;
}

export class SchedulerRepository {
	constructor(private readonly db: AppDatabase) {}

	async upsert(
		id: string,
		userId: string,
		jobType: JobType,
		expiresAt: Date,
		payload?: string | null,
	): Promise<void> {
		await this.db
			.insert(schedules)
			.values({ id, userId, jobType, expiresAt, payload: payload ?? null })
			.onConflictDoUpdate({ target: schedules.id, set: { expiresAt, payload: payload ?? null } });
	}

	async deleteById(id: string): Promise<void> {
		await this.db.delete(schedules).where(eq(schedules.id, id));
	}

	async findByUserAndType(userId: string, jobType: JobType): Promise<ScheduleRow[]> {
		return (await this.db
			.select()
			.from(schedules)
			.where(and(eq(schedules.userId, userId), eq(schedules.jobType, jobType)))) as ScheduleRow[];
	}

	async findAll(): Promise<ScheduleRow[]> {
		return (await this.db.select().from(schedules)) as ScheduleRow[];
	}

	/**
	 * Claim due jobs atomically: row locks with SKIP LOCKED plus delete make a
	 * job fire exactly once even with several workers.
	 */
	async claimDue(now: Date, limit = 25): Promise<ScheduleRow[]> {
		return this.db.transaction(async (tx) => {
			const rows = (await tx
				.select()
				.from(schedules)
				.where(lte(schedules.expiresAt, now))
				.orderBy(asc(schedules.expiresAt))
				.limit(limit)
				.for("update", { skipLocked: true })) as ScheduleRow[];
			if (rows.length === 0) return [];
			await tx.delete(schedules).where(
				inArray(
					schedules.id,
					rows.map((row) => row.id),
				),
			);
			return rows;
		});
	}
}
