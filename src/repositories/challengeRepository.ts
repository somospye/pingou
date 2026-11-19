import { count, eq, sql } from "drizzle-orm";
import { CONFIG } from "@/config";
import { db } from "@/database";
import { challengeReps } from "@/database/schemas/challenges";

export class ChallengeRepository {
	/**
	 * Registra un uso de /add-rep en la publicación si no llegó al límite.
	 * Devuelve el id del uso y cuántos lleva, o null si ya no quedan.
	 * El lock por publicación evita que dos usos a la vez pasen el límite.
	 */
	async reserveUse(data: {
		threadId: string;
		userId: string;
		points: number;
		givenBy: string;
	}): Promise<{ id: number; used: number } | null> {
		return await db.transaction(async (tx) => {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${`challenge:${data.threadId}`}))`,
			);

			const [total] = await tx
				.select({ value: count() })
				.from(challengeReps)
				.where(eq(challengeReps.threadId, data.threadId));
			const used = total?.value ?? 0;
			if (used >= CONFIG.CHALLENGES.MAX_USES_PER_POST) return null;

			const [row] = await tx
				.insert(challengeReps)
				.values(data)
				.returning({ id: challengeReps.id });
			return row ? { id: row.id, used: used + 1 } : null;
		});
	}

	/** Deshace un uso si la rep no se pudo dar. */
	async deleteUse(id: number) {
		return await db.delete(challengeReps).where(eq(challengeReps.id, id));
	}
}

export const challengeRepository = new ChallengeRepository();
