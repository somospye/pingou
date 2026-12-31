import { and, asc, count, desc, eq, gte, lt, lte, max, sql } from "drizzle-orm";
import { db } from "@/database";
import {
	miniChallengeAnswers as answers,
	miniChallenges as challenges,
} from "@/database/schemas/miniChallenges";

export type MiniChallenge = typeof challenges.$inferSelect;
export type MiniChallengeAnswer = typeof answers.$inferSelect;

export class MiniChallengeRepository {
	async latest(): Promise<MiniChallenge | null> {
		const [row] = await db
			.select()
			.from(challenges)
			.orderBy(desc(challenges.n))
			.limit(1);
		return row ?? null;
	}

	/** El último reto anterior a ese número. */
	async before(n: number): Promise<MiniChallenge | null> {
		const [row] = await db
			.select()
			.from(challenges)
			.where(lt(challenges.n, n))
			.orderBy(desc(challenges.n))
			.limit(1);
		return row ?? null;
	}

	async create(day: string, questionId: string): Promise<MiniChallenge> {
		const [row] = await db
			.insert(challenges)
			.values({ day, questionId })
			.returning();
		if (!row) throw new Error("no se creó el mini reto");
		return row;
	}

	async setMessage(n: number, messageId: string) {
		await db.update(challenges).set({ messageId }).where(eq(challenges.n, n));
	}

	/** Preguntas que ya salieron, de la que salió hace más tiempo a la última. */
	async usedQuestions(): Promise<string[]> {
		const rows = await db
			.select({ id: challenges.questionId })
			.from(challenges)
			.groupBy(challenges.questionId)
			.orderBy(asc(max(challenges.n)));
		return rows.map((row) => row.id);
	}

	/** Guarda la respuesta. Devuelve false si esa persona ya había respondido. */
	async addAnswer(
		answer: Omit<MiniChallengeAnswer, "answeredAt">,
	): Promise<boolean> {
		const rows = await db
			.insert(answers)
			.values(answer)
			.onConflictDoNothing()
			.returning({ userId: answers.userId });
		return rows.length > 0;
	}

	async getAnswer(n: number, userId: string) {
		const [row] = await db
			.select()
			.from(answers)
			.where(and(eq(answers.challenge, n), eq(answers.userId, userId)))
			.limit(1);
		return row ?? null;
	}

	/** Cuántos eligieron cada opción. */
	async votes(n: number): Promise<Map<number, number>> {
		const rows = await db
			.select({ option: answers.option, total: count() })
			.from(answers)
			.where(eq(answers.challenge, n))
			.groupBy(answers.option);
		return new Map(rows.map((row) => [row.option, row.total]));
	}

	/** Cuántos retos seguidos lleva acertados, contando hacia atrás desde `n`. */
	async streak(userId: string, n: number): Promise<number> {
		const upToN = lte(challenges.n, n);
		const hits = db
			.select({ n: answers.challenge })
			.from(answers)
			.where(and(eq(answers.userId, userId), eq(answers.correct, true)));
		const lastMiss = db
			.select({ n: max(challenges.n) })
			.from(challenges)
			.where(and(upToN, sql`${challenges.n} not in ${hits}`));
		return await db.$count(
			challenges,
			and(upToN, sql`${challenges.n} > coalesce(${lastMiss}, 0)`),
		);
	}

	/**
	 * Quiénes acertaron más entre esos días (`to` no se incluye). Los empates los
	 * gana quien respondió más rápido, sumando sus aciertos.
	 */
	async ranking(from: string, to: string) {
		const hits = count();
		const delay = sql`sum(${answers.answeredAt} - ${challenges.createdAt})`;
		return await db
			.select({ userId: answers.userId, hits })
			.from(answers)
			.innerJoin(challenges, eq(challenges.n, answers.challenge))
			.where(
				and(
					eq(answers.correct, true),
					gte(challenges.day, from),
					lt(challenges.day, to),
				),
			)
			.groupBy(answers.userId)
			.orderBy(desc(hits), asc(delay));
	}
}

export const miniChallengeRepository = new MiniChallengeRepository();
