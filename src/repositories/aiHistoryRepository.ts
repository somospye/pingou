import { eq, lt } from "drizzle-orm";
import { db } from "@/database";
import { aiHistory } from "@/database/schemas/aiHistory";

/**
 * Historial de la IA anterior. Ya no se escribe ni se lee: solo se sigue
 * borrando (por antigüedad y con /olvidar) hasta que la tabla quede vacía.
 */
export class AiHistoryRepository {
	async deleteByUser(userId: string) {
		return await db
			.delete(aiHistory)
			.where(eq(aiHistory.userId, userId))
			.returning({ id: aiHistory.id });
	}

	async deleteOlderThan(date: Date) {
		return await db.delete(aiHistory).where(lt(aiHistory.createdAt, date));
	}
}

export const aiHistoryRepository = new AiHistoryRepository();
