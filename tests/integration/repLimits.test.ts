import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { CONFIG } from "@/config/constants";
import { repHistory } from "@/database/schema/reputation";
import {
	RepDeniedError,
	ReputationRepository,
	whenFits,
} from "@/repositories/reputationRepository";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

async function denied(fn: () => Promise<unknown>): Promise<RepDeniedError | null> {
	try {
		await fn();
		return null;
	} catch (error) {
		if (error instanceof RepDeniedError) return error;
		throw error;
	}
}

describe("reputation limits", () => {
	let database: TestDatabase;
	let repo: ReputationRepository;
	const { RECEIVER_PER_DAY, STAFF_PER_DAY, STAFF_PER_RECEIVER_PER_DAY } = CONFIG.REP_LIMITS;

	beforeAll(async () => {
		database = await createTestDatabase();
		repo = new ReputationRepository(database.db);
	});

	afterAll(async () => {
		await database.close();
	});

	test("whenFits returns null when it fits and the next free time otherwise", () => {
		const now = Date.now();
		const rows = [
			{ points: 3, createdAt: new Date(now - 3_600_000) },
			{ points: 2, createdAt: new Date(now) },
		];
		expect(whenFits(rows, 1, 10)).toBeNull();
		expect(whenFits(rows, 6, 10)?.getTime()).toBe(now - 3_600_000 + 86_400_000);
		expect(whenFits([], 30, 10)).toBeInstanceOf(Date);
	});

	test("a moderator can give the same person only a few points a day", async () => {
		for (let i = 0; i < STAFF_PER_RECEIVER_PER_DAY; i++) {
			await repo.addReputation("same", "mod-a", 1, "manual", { limits: "staff" });
		}
		const error = await denied(() =>
			repo.addReputation("same", "mod-a", 1, "manual", { limits: "staff" }),
		);
		expect(error?.title).toBe("Ya le diste mucha rep");
		expect(await repo.getReputation("same")).toBe(STAFF_PER_RECEIVER_PER_DAY);
	});

	test("a moderator has a daily total", async () => {
		for (let i = 0; i < STAFF_PER_DAY; i++) {
			await repo.addReputation(`user-${i}`, "mod-b", 1, "manual", { limits: "staff" });
		}
		const error = await denied(() =>
			repo.addReputation("one-more", "mod-b", 1, "manual", { limits: "staff" }),
		);
		expect(error?.title).toBe("Llegaste a tu tope diario");
	});

	test("the receiver cap ignores admin rep and allows reaching it exactly", async () => {
		await repo.addReputation("capped", "admin", 500, "admin");
		await repo.addReputation("capped", "c1", 10, "reto", { limits: "receiver" });
		await repo.addReputation("capped", "c2", RECEIVER_PER_DAY - 10, "reto", { limits: "receiver" });
		const error = await denied(() =>
			repo.addReputation("capped", "c3", 1, "reto", { limits: "receiver" }),
		);
		expect(error?.title).toBe("Llegó al tope diario");
		expect(error?.message).toContain("<t:");
		expect(await repo.getReputation("capped")).toBe(500 + RECEIVER_PER_DAY);
	});

	test("rep older than 24 hours does not count", async () => {
		await database.db.insert(repHistory).values({
			issuedBy: "mod-c",
			userId: "old",
			reason: "manual",
			points: 100,
			createdAt: new Date(Date.now() - 25 * 3_600_000),
		});
		await repo.addReputation("old", "mod-c", 1, "manual", { limits: "staff" });
		expect(await repo.getReputation("old")).toBe(1);
	});

	test("challenge uses run out and a denied use leaves nothing behind", async () => {
		const give = (userId: string, threadId = "thread") =>
			repo.addReputation(userId, "creator", 1, "reto", {
				limits: "receiver",
				beforeInsert: async (tx) => {
					await repo.reserveChallengeUse(tx, { threadId, userId, points: 1, givenBy: "creator" });
				},
			});
		for (let i = 0; i < CONFIG.CHALLENGES.MAX_USES_PER_POST; i++) await give(`p-${i}`);
		const error = await denied(() => give("late"));
		expect(error?.title).toBe("Esta publicación ya no tiene usos");
		expect(await repo.getReputation("late")).toBe(0);

		// El tope de quien recibe deshace también el uso del reto
		expect(await denied(() => give("capped", "thread-2"))).not.toBeNull();
		const [row] = await database.db
			.execute<{ n: number }>(
				sql`SELECT count(*)::int AS n FROM challenge_reps WHERE thread_id = 'thread-2'`,
			)
			.then((result) => (result as unknown as { rows: Array<{ n: number }> }).rows);
		expect(row?.n).toBe(0);
	});

	test("taking a pending rep is atomic and survives a denied grant", async () => {
		const pending = {
			id: "notif-0",
			giverId: "thanker",
			receiverId: "capped",
			originalMessageId: "m",
			originalChannelId: "c",
		};
		await repo.createPending(pending);
		const take = () =>
			repo.addReputation("capped", "thanker", 1, "ayuda", {
				limits: "receiver",
				beforeInsert: async (tx) => {
					if (!(await repo.takePending(tx, pending.id)))
						throw new RepDeniedError("Ya procesado", "x");
				},
			});
		expect((await denied(take))?.title).toBe("Llegó al tope diario");
		expect(await repo.findPendingById(pending.id)).not.toBeNull();

		await repo.createPending({ ...pending, id: "notif-1", receiverId: "fresh" });
		const once = () =>
			repo.addReputation("fresh", "thanker", 1, "ayuda", {
				beforeInsert: async (tx) => {
					if (!(await repo.takePending(tx, "notif-1")))
						throw new RepDeniedError("Ya procesado", "x");
				},
			});
		const results = await Promise.allSettled([once(), once()]);
		expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
		expect(await repo.getReputation("fresh")).toBe(1);
	});

	test("removing rep never goes below zero", async () => {
		expect(await repo.removeReputation("nobody", "admin", 7, "manual")).toBe(0);
		await repo.addReputation("some", "admin", 3, "admin");
		expect(await repo.removeReputation("some", "admin", 10, "manual")).toBe(0);
	});
});
