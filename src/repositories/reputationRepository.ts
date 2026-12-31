import { and, asc, eq, gt, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { CONFIG } from "@/config";
import { db, lock, type Transaction } from "@/database";
import { repHistory } from "@/database/schemas/repHistory";
import { users } from "@/database/schemas/users";
import { getPeriodStart, type Period } from "@/utils/date";
import { usersRepository } from "./usersRepository";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * De dónde viene la rep. También decide qué topes de CONFIG.REP_LIMITS aplican:
 * "admin" ninguno, "reto" el de quien recibe, y "manual" y "ayuda" además los
 * del moderador o helper que la da.
 */
export type RepReason = "admin" | "reto" | "manual" | "ayuda";

const STAFF_REASONS: RepReason[] = ["manual", "ayuda"];

/** La rep no se dio por una regla: tope diario, publicación sin usos, etc. */
export class RepDeniedError extends Error {
	constructor(
		readonly title: string,
		detail: string,
	) {
		super(detail);
		this.name = "RepDeniedError";
	}
}

/**
 * Corre en la misma transacción que da la rep, justo antes. Si lanza, no se
 * guarda nada.
 */
export type BeforeInsert = (tx: Transaction) => Promise<void>;

type WindowRow = { points: number; createdAt: Date };

const sumPoints = (rows: WindowRow[]) =>
	rows.reduce((total, row) => total + row.points, 0);

/**
 * Devuelve null si `points` cabe en el tope, o la fecha en que cabrá cuando
 * venzan las filas más viejas. `rows` va de la más vieja a la más nueva.
 */
function whenFits(rows: WindowRow[], points: number, max: number) {
	let total = sumPoints(rows);
	if (total + points <= max) return null;
	for (const row of rows) {
		total -= row.points;
		if (total + points <= max) {
			return new Date(row.createdAt.getTime() + DAY_MS);
		}
	}
	return new Date(Date.now() + DAY_MS);
}

const relativeTime = (date: Date) =>
	`<t:${Math.ceil(date.getTime() / 1000)}:R>`;

export class ReputationRepository {
	async addReputation(
		userId: string,
		issuedBy: string,
		points: number,
		reason: RepReason,
		beforeInsert?: BeforeInsert,
	) {
		return await db.transaction(async (tx) => {
			await beforeInsert?.(tx);
			if (reason !== "admin") {
				await this.assertReceiverLimit(tx, userId, points);
			}
			if (STAFF_REASONS.includes(reason)) {
				await this.assertStaffLimits(tx, userId, issuedBy, points);
			}
			await tx.insert(repHistory).values({ issuedBy, userId, reason, points });
			return await usersRepository.incrementRep(userId, points, tx);
		});
	}

	async removeReputation(
		userId: string,
		issuedBy: string,
		points: number,
		reason: RepReason,
	) {
		return await db.transaction(async (tx) => {
			await tx
				.insert(repHistory)
				.values({ issuedBy, userId, reason, points: -points });
			return await usersRepository.decrementRep(userId, points, tx);
		});
	}

	private async assertReceiverLimit(
		tx: Transaction,
		receiverId: string,
		points: number,
	) {
		await lock(tx, `rep-receiver:${receiverId}`);

		const received = await tx
			.select({ points: repHistory.points, createdAt: repHistory.createdAt })
			.from(repHistory)
			.where(
				and(
					eq(repHistory.userId, receiverId),
					gt(repHistory.points, 0),
					gte(repHistory.createdAt, new Date(Date.now() - DAY_MS)),
					ne(repHistory.reason, "admin"),
				),
			)
			.orderBy(asc(repHistory.createdAt));

		const max = CONFIG.REP_LIMITS.RECEIVER_PER_DAY;
		const fitsAt = whenFits(received, points, max);
		if (fitsAt) {
			throw new RepDeniedError(
				"Llegó al tope diario",
				`<@${receiverId}> ya recibió ${sumPoints(received)} de rep en las últimas 24 horas y el máximo es ${max}. Podrá recibir ${points} más ${relativeTime(fitsAt)}. Si hace falta, pídeselo a un admin.`,
			);
		}
	}

	private async assertStaffLimits(
		tx: Transaction,
		receiverId: string,
		giverId: string,
		points: number,
	) {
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
					gte(repHistory.createdAt, new Date(Date.now() - DAY_MS)),
					inArray(repHistory.reason, STAFF_REASONS),
				),
			)
			.orderBy(asc(repHistory.createdAt));

		const { STAFF_PER_DAY, STAFF_PER_RECEIVER_PER_DAY } = CONFIG.REP_LIMITS;

		const toReceiver = given.filter((row) => row.userId === receiverId);
		const receiverFitsAt = whenFits(
			toReceiver,
			points,
			STAFF_PER_RECEIVER_PER_DAY,
		);
		if (receiverFitsAt) {
			throw new RepDeniedError(
				"Ya le diste mucha rep",
				`Le diste ${sumPoints(toReceiver)} de rep a <@${receiverId}> en las últimas 24 horas y el máximo es ${STAFF_PER_RECEIVER_PER_DAY}. Podrás darle más ${relativeTime(receiverFitsAt)}.`,
			);
		}

		const totalFitsAt = whenFits(given, points, STAFF_PER_DAY);
		if (totalFitsAt) {
			throw new RepDeniedError(
				"Llegaste a tu tope diario",
				`Diste ${sumPoints(given)} de rep en las últimas 24 horas y el máximo es ${STAFF_PER_DAY}. Podrás dar más ${relativeTime(totalFitsAt)}.`,
			);
		}
	}

	async getReputation(userId: string) {
		return await usersRepository.getRep(userId);
	}

	async getTopNegativeRep(period: Period, limit = 10) {
		const dateFilter = getPeriodStart(period);

		const conditions = [lt(repHistory.points, 0)];

		if (dateFilter.getTime() > 0) {
			conditions.push(gte(repHistory.createdAt, dateFilter));
		}

		const query = db
			.select({
				userId: repHistory.userId,
				points: sql<number>`SUM(${repHistory.points})`.as("total_points"),
			})
			.from(repHistory)
			.where(and(...conditions))
			.groupBy(repHistory.userId)
			.orderBy(sql`SUM(${repHistory.points}) ASC`)
			.limit(limit);

		return await query;
	}
}

export const reputationRepository = new ReputationRepository();
