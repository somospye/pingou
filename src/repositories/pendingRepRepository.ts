import { eq, like } from "drizzle-orm";
import { type DbExecutor, db } from "@/database";
import { pendingRep } from "@/database/schemas/pendingRep";

interface Data {
	id: string;
	giverId: string;
	receiverId: string;
	originalMessageId: string;
	originalChannelId: string;
}

export class PendingRepRepository {
	async create(data: Data) {
		return await db.insert(pendingRep).values(data);
	}

	async findById(id: string) {
		const results = await db
			.select()
			.from(pendingRep)
			.where(eq(pendingRep.id, id))
			.limit(1);
		return results[0];
	}

	async findByMessageId(notifMsgId: string) {
		return await db
			.select()
			.from(pendingRep)
			.where(like(pendingRep.id, `${notifMsgId}-%`));
	}

	async deleteById(id: string) {
		return await db.delete(pendingRep).where(eq(pendingRep.id, id));
	}

	/** Borra y devuelve el pendiente. Si dos clics llegan a la vez, solo uno lo recibe. */
	async takeById(id: string, executor: DbExecutor = db) {
		const results = await executor
			.delete(pendingRep)
			.where(eq(pendingRep.id, id))
			.returning();
		return results[0];
	}

	async deleteByMessageId(notifMsgId: string) {
		return await db
			.delete(pendingRep)
			.where(like(pendingRep.id, `${notifMsgId}-%`));
	}
}

export const pendingRepRepository = new PendingRepRepository();
