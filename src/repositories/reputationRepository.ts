import { and, asc, eq, gt, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { CONFIG } from "@/config";
import { type DbExecutor, db } from "@/database";
import { repHistory } from "@/database/schemas/repHistory";
import { users } from "@/database/schemas/users";
import { getPeriodStart, type Period } from "@/utils/date";
import { usersRepository } from "./usersRepository";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Motivos que cuentan para los topes de un moderador o helper. */
const STAFF_REASONS = ["manual", "ayuda"];

/** La rep no se dio por una regla: tope diario, publicación sin usos, etc. */
export class RepDeniedError extends Error {
	constructor(
		readonly title: string,
		readonly detail: string,
	) {
		super(detail);
		this.name = "RepDeniedError";
	}
}

export interface AddReputationOptions {
	/**
	 * Revisa los topes de las últimas 24 horas (CONFIG.REP_LIMITS). Con
	 * "receiver" solo el de quien recibe; con "staff" también los del
	 * moderador o helper que la da.
	 */
	limits?: "receiver" | "staff";
	/** Corre dentro de la misma transacción antes de dar la rep. Si lanza, no se guarda nada. */
	beforeInsert?: (tx: DbExecutor) => Promise<void>;
}

type WindowRow = { points: number; createdAt: Date };

const sumPoints = (rows: WindowRow[]) =>
	rows.reduce((total, row) => total + row.points, 0);

/**
 * Si sumar `points` a las filas de la ventana pasa de `max`, devuelve cuándo
 * habrá lugar (al vencer las más viejas). Si cabe, devuelve null.
 * Las filas tienen que venir ordenadas de la más vieja a la más nueva.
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
		points = 1,
		reason = "ayuda",
		options: AddReputationOptions = {},
	) {
		return await db.transaction(async (tx) => {
			await options.beforeInsert?.(tx);
			if (options.limits) {
				await this.assertWithinLimits(tx, {
					receiverId: userId,
					giverId: issuedBy,
					points,
					staff: options.limits === "staff",
				});
			}
			await tx.insert(repHistory).values({ issuedBy, userId, reason, points });
			return await usersRepository.incrementRep(userId, points, tx);
		});
	}

	async removeReputation(
		userId: string,
		issuedBy: string,
		points = 1,
		reason = "manual",
	) {
		return await db.transaction(async (tx) => {
			await tx
				.insert(repHistory)
				.values({ issuedBy, userId, reason, points: -points });
			return await usersRepository.decrementRep(userId, points, tx);
		});
	}

	/**
	 * Lanza RepDeniedError si la rep pasa algún tope de las últimas 24 horas.
	 * La rep de admins (motivo "admin") no cuenta. Los locks por usuario evitan
	 * que dos comandos a la vez se salten el tope.
	 */
	private async assertWithinLimits(
		tx: DbExecutor,
		data: {
			receiverId: string;
			giverId: string;
			points: number;
			staff: boolean;
		},
	) {
		const { receiverId, giverId, points, staff } = data;
		const limits = CONFIG.REP_LIMITS;
		const since = new Date(Date.now() - DAY_MS);

		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${`rep-receiver:${receiverId}`}))`,
		);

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
				`<@${receiverId}> ya recibió ${sumPoints(received)} de rep en las últimas 24 horas y el máximo es ${limits.RECEIVER_PER_DAY}. Podrá recibir más ${relativeTime(receiverFits)}. Si hace falta, pídeselo a un admin.`,
			);
		}

		if (!staff) return;

		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${`rep-giver:${giverId}`}))`,
		);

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
		const sameFits = whenFits(
			toReceiver,
			points,
			limits.STAFF_PER_RECEIVER_PER_DAY,
		);
		if (sameFits) {
			throw new RepDeniedError(
				"Ya le diste mucha rep",
				`Le diste ${sumPoints(toReceiver)} de rep a <@${receiverId}> en las últimas 24 horas y el máximo es ${limits.STAFF_PER_RECEIVER_PER_DAY}. Podrás darle más ${relativeTime(sameFits)}.`,
			);
		}

		const totalFits = whenFits(given, points, limits.STAFF_PER_DAY);
		if (totalFits) {
			throw new RepDeniedError(
				"Llegaste a tu tope diario",
				`Diste ${sumPoints(given)} de rep en las últimas 24 horas y el máximo es ${limits.STAFF_PER_DAY}. Podrás dar más ${relativeTime(totalFits)}.`,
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
