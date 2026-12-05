import { count, eq, sql } from "drizzle-orm";
import { CONFIG } from "@/config";
import type { DbExecutor } from "@/database";
import { challengeReps } from "@/database/schemas/challenges";
import { RepDeniedError } from "./reputationRepository";

export class ChallengeRepository {
	/**
	 * Registra un uso de /add-rep en la publicación, dentro de la transacción
	 * que da la rep: si la rep no se da, el uso tampoco cuenta. Devuelve
	 * cuántos usos lleva, o lanza RepDeniedError si ya no quedan.
	 * El lock por publicación evita que dos usos a la vez pasen el límite.
	 */
	async reserveUse(
		data: { threadId: string; userId: string; points: number; givenBy: string },
		tx: DbExecutor,
	): Promise<number> {
		const max = CONFIG.CHALLENGES.MAX_USES_PER_POST;

		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${`challenge:${data.threadId}`}))`,
		);

		const [total] = await tx
			.select({ value: count() })
			.from(challengeReps)
			.where(eq(challengeReps.threadId, data.threadId));
		const used = total?.value ?? 0;
		if (used >= max) {
			throw new RepDeniedError(
				"Esta publicación ya no tiene usos",
				`Ya se usó ${max} veces. Si hace falta dar más rep, pídeselo a un admin.`,
			);
		}

		await tx.insert(challengeReps).values(data);
		return used + 1;
	}
}

export const challengeRepository = new ChallengeRepository();
