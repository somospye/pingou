import { count, eq } from "drizzle-orm";
import { CONFIG } from "@/config";
import { lock, type Transaction } from "@/database";
import { challengeReps } from "@/database/schemas/challenges";
import { RepDeniedError } from "./reputationRepository";

export class ChallengeRepository {
	/**
	 * Registra un uso de /add-rep en la publicación y devuelve cuántos lleva.
	 * Lanza RepDeniedError si ya no quedan.
	 */
	async reserveUse(
		data: { threadId: string; userId: string; points: number; givenBy: string },
		tx: Transaction,
	): Promise<number> {
		const max = CONFIG.CHALLENGES.MAX_USES_PER_POST;

		await lock(tx, `challenge:${data.threadId}`);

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
