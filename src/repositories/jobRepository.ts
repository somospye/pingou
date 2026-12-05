import { eq } from "drizzle-orm";
import type { AppDatabase } from "@/database/client";
import { pendingJobs } from "@/database/schema/community";

export interface PendingJobRow {
	id: string;
	userId: string;
	title: string;
	description: string;
	requirements: string;
	salary: string | null;
	contact: string;
	createdAt: Date;
}

export class JobRepository {
	constructor(private readonly db: AppDatabase) {}

	async createPending(data: Omit<PendingJobRow, "createdAt">): Promise<void> {
		await this.db.insert(pendingJobs).values(data).onConflictDoNothing();
	}

	async findPending(id: string): Promise<PendingJobRow | null> {
		const [row] = await this.db.select().from(pendingJobs).where(eq(pendingJobs.id, id)).limit(1);
		return row ?? null;
	}

	async deletePending(id: string): Promise<void> {
		await this.db.delete(pendingJobs).where(eq(pendingJobs.id, id));
	}
}
