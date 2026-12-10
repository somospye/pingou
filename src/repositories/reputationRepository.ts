import { and, asc, count, desc, eq, gt, gte, inArray, like, ne, sql } from "drizzle-orm";
import { CONFIG } from "@/config";
import { UserFacingError } from "@/core/errors";
import type { AppDatabase } from "@/database/client";
import { users } from "@/database/schema/core";
import { challengeReps, pendingRep, repHistory } from "@/database/schema/reputation";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Motivos que cuentan para los topes de un moderador o helper. */
const STAFF_REASONS = ["manual", "ayuda"];

/** La rep no se dio por una regla: tope diario, publicación sin usos, etc. */
export class RepDeniedError extends UserFacingError {
	override name = "RepDeniedError";
	constructor(
		readonly title: string,
		detail: string,
	) {
		super(detail, "REP_DENIED");
	}
}

type Tx = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

export interface AddReputationOptions {
	/**
	 * Revisa los topes de las últimas 24 horas (CONFIG.REP_LIMITS). Con
	 * "receiver" solo el de quien recibe; con "staff" también los del
	 * moderador o helper que la da.
	 */
	limits?: "receiver" | "staff";
	/** Corre dentro de la misma transacción antes de dar la rep. Si lanza, no se guarda nada. */
	beforeInsert?: (tx: Tx) => Promise<void>;
}

type WindowRow = { points: number; createdAt: Date };

const sumPoints = (rows: readonly WindowRow[]) =>
	rows.reduce((total, row) => total + row.points, 0);

/**
 * Si sumar `points` a las filas de la ventana pasa de `max`, devuelve cuándo
 * habrá lugar (al vencer las más viejas). Si cabe, devuelve null. Las filas
 * vienen ordenadas de la más vieja a la más nueva.
 */
export function whenFits(rows: readonly WindowRow[], points: number, max: number): Date | null {
	let total = sumPoints(rows);
	if (total + points <= max) return null;
	for (const row of rows) {
		total -= row.points;
		if (total + points <= max) return new Date(row.createdAt.getTime() + DAY_MS);
	}
	return new Date(Date.now() + DAY_MS);
}

const relative = (date: Date) => `<t:${Math.ceil(date.getTime() / 1000)}:R>`;

async function lock(tx: Tx, key: string): Promise<void> {
	await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
}

export interface PendingRepRow {
	id: string;
	giverId: string;
	receiverId: string;
	originalMessageId: string;
	originalChannelId: string;
	createdAt: Date;
}

export class ReputationRepository {
	constructor(private readonly db: AppDatabase) {}

	/**
	 * History + counter in one transaction: both succeed or neither does.
	 * `options` adds the daily limits and lets the caller reserve something
	 * (a challenge use, a pending approval) in the same transaction.
	 */
	async addReputation(
		receiverId: string,
		giverId: string,
		points: number,
		reason: string,
		options: AddReputationOptions = {},
	): Promise<number> {
		return this.db.transaction(async (tx) => {
			await options.beforeInsert?.(tx);
			if (options.limits) {
				await this.assertWithinLimits(tx, receiverId, giverId, points, options.limits === "staff");
			}
			await tx.insert(repHistory).values({ issuedBy: giverId, userId: receiverId, reason, points });
			const [row] = await tx
				.insert(users)
				.values({ userId: receiverId, rep: points })
				.onConflictDoUpdate({ target: users.userId, set: { rep: sql`${users.rep} + ${points}` } })
				.returning({ rep: users.rep });
			return row?.rep ?? 0;
		});
	}

	/** Resta rep sin bajar de 0 y crea al usuario si no existe. */
	async removeReputation(
		receiverId: string,
		giverId: string,
		points: number,
		reason: string,
	): Promise<number> {
		const amount = Math.abs(points);
		return this.db.transaction(async (tx) => {
			await tx
				.insert(repHistory)
				.values({ issuedBy: giverId, userId: receiverId, reason, points: -amount });
			const [row] = await tx
				.insert(users)
				.values({ userId: receiverId, rep: 0 })
				.onConflictDoUpdate({
					target: users.userId,
					set: { rep: sql`GREATEST(${users.rep} - ${amount}, 0)` },
				})
				.returning({ rep: users.rep });
			return row?.rep ?? 0;
		});
	}

	/**
	 * Lanza RepDeniedError si la rep pasa algún tope de las últimas 24 horas.
	 * La rep de admins (motivo "admin") no cuenta. Los locks por usuario evitan
	 * que dos comandos a la vez se salten el tope.
	 */
	private async assertWithinLimits(
		tx: Tx,
		receiverId: string,
		giverId: string,
		points: number,
		staff: boolean,
	): Promise<void> {
		const limits = CONFIG.REP_LIMITS;
		const since = new Date(Date.now() - DAY_MS);

		await lock(tx, `rep-receiver:${receiverId}`);
		const received = await tx
			.select({ points: repHistory.points, createdAt: repHistory.createdAt })
			.from(repHistory)
			.where(
				and(
					eq(repHistory.userId, receiverId),
					gt(repHistory.points, 0),
					gte(repHistory.createdAt, since),
					ne(repHistory.reason, "admin"),
				),
			)
			.orderBy(asc(repHistory.createdAt));
		const receiverFits = whenFits(received, points, limits.RECEIVER_PER_DAY);
		if (receiverFits) {
			throw new RepDeniedError(
				"Llegó al tope diario",
				`<@${receiverId}> ya recibió ${sumPoints(received)} de rep en las últimas 24 horas y el máximo es ${limits.RECEIVER_PER_DAY}. Podrá recibir más ${relative(receiverFits)}. Si hace falta, pídeselo a un admin.`,
			);
		}
		if (!staff) return;

		await lock(tx, `rep-giver:${giverId}`);
		const given = await tx
			.select({
				points: repHistory.points,
				createdAt: repHistory.createdAt,
				userId: repHistory.userId,
			})
			.from(repHistory)
			.where(
				and(
					eq(repHistory.issuedBy, giverId),
					gt(repHistory.points, 0),
					gte(repHistory.createdAt, since),
					inArray(repHistory.reason, STAFF_REASONS),
				),
			)
			.orderBy(asc(repHistory.createdAt));

		const toReceiver = given.filter((row) => row.userId === receiverId);
		const sameFits = whenFits(toReceiver, points, limits.STAFF_PER_RECEIVER_PER_DAY);
		if (sameFits) {
			throw new RepDeniedError(
				"Ya le diste mucha rep",
				`Le diste ${sumPoints(toReceiver)} de rep a <@${receiverId}> en las últimas 24 horas y el máximo es ${limits.STAFF_PER_RECEIVER_PER_DAY}. Podrás darle más ${relative(sameFits)}.`,
			);
		}
		const totalFits = whenFits(given, points, limits.STAFF_PER_DAY);
		if (totalFits) {
			throw new RepDeniedError(
				"Llegaste a tu tope diario",
				`Diste ${sumPoints(given)} de rep en las últimas 24 horas y el máximo es ${limits.STAFF_PER_DAY}. Podrás dar más ${relative(totalFits)}.`,
			);
		}
	}

	/**
	 * Registra un uso de /add-rep en una publicación de retos dentro de la
	 * transacción que da la rep. Devuelve cuántos usos lleva o lanza
	 * RepDeniedError si ya no quedan.
	 */
	async reserveChallengeUse(
		tx: Tx,
		data: { threadId: string; userId: string; points: number; givenBy: string },
	): Promise<number> {
		const max = CONFIG.CHALLENGES.MAX_USES_PER_POST;
		await lock(tx, `challenge:${data.threadId}`);
		const [total] = await tx
			.select({ value: count() })
			.from(challengeReps)
			.where(eq(challengeReps.threadId, data.threadId));
		const used = Number(total?.value ?? 0);
		if (used >= max) {
			throw new RepDeniedError(
				"Esta publicación ya no tiene usos",
				`Ya se usó ${max} veces. Si hace falta dar más rep, pídeselo a un admin.`,
			);
		}
		await tx.insert(challengeReps).values(data);
		return used + 1;
	}

	/** Borra y devuelve el pendiente. Si dos clics llegan a la vez, solo uno lo recibe. */
	async takePending(tx: Tx, id: string): Promise<PendingRepRow | null> {
		const [row] = await tx.delete(pendingRep).where(eq(pendingRep.id, id)).returning();
		return (row as PendingRepRow | undefined) ?? null;
	}

	async getReputation(userId: string): Promise<number> {
		const [row] = await this.db
			.select({ rep: users.rep })
			.from(users)
			.where(eq(users.userId, userId))
			.limit(1);
		return row?.rep ?? 0;
	}

	async createPending(data: Omit<PendingRepRow, "createdAt">): Promise<void> {
		await this.db.insert(pendingRep).values(data).onConflictDoNothing();
	}

	async findPendingById(id: string): Promise<PendingRepRow | null> {
		const [row] = await this.db.select().from(pendingRep).where(eq(pendingRep.id, id)).limit(1);
		return row ?? null;
	}

	async findPendingByMessageId(messageId: string): Promise<PendingRepRow[]> {
		return (await this.db
			.select()
			.from(pendingRep)
			.where(like(pendingRep.id, `${messageId}-%`))) as PendingRepRow[];
	}

	async deletePendingById(id: string): Promise<void> {
		await this.db.delete(pendingRep).where(eq(pendingRep.id, id));
	}

	async deletePendingByMessageId(messageId: string): Promise<void> {
		await this.db.delete(pendingRep).where(like(pendingRep.id, `${messageId}-%`));
	}

	async findHistory(
		userId: string,
		limit = 50,
	): Promise<Array<{ points: number; reason: string; createdAt: Date }>> {
		return this.db
			.select({
				points: repHistory.points,
				reason: repHistory.reason,
				createdAt: repHistory.createdAt,
			})
			.from(repHistory)
			.where(eq(repHistory.userId, userId))
			.orderBy(desc(repHistory.createdAt))
			.limit(limit);
	}
}
