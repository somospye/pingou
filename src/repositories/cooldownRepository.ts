import { and, asc, eq, like, lt, lte } from "drizzle-orm";
import type { AppDatabase } from "@/database/client";
import { cooldowns, rateLimitSlots } from "@/database/schema/core";

export interface CooldownRow {
	id: string;
	userId: string;
	key: string;
	expiresAt: Date;
}

export class CooldownRepository {
	constructor(private readonly db: AppDatabase) {}

	async find(userId: string, key: string, now = new Date()): Promise<CooldownRow | null> {
		const id = `${userId}:${key}`;
		const [row] = await this.db.select().from(cooldowns).where(eq(cooldowns.id, id)).limit(1);
		if (!row) return null;
		if (row.expiresAt.getTime() <= now.getTime()) {
			await this.db.delete(cooldowns).where(eq(cooldowns.id, id));
			return null;
		}
		return row;
	}

	async set(userId: string, key: string, expiresAt: Date): Promise<void> {
		const id = `${userId}:${key}`;
		await this.db
			.insert(cooldowns)
			.values({ id, userId, key, expiresAt })
			.onConflictDoUpdate({ target: cooldowns.id, set: { expiresAt } });
	}

	async delete(userId: string, key: string): Promise<void> {
		await this.db.delete(cooldowns).where(eq(cooldowns.id, `${userId}:${key}`));
	}

	async deleteExpired(now: Date): Promise<void> {
		await this.db.delete(cooldowns).where(lte(cooldowns.expiresAt, now));
	}

	/**
	 * Atomically claim one of `maxSlots` slots. Returns the earliest retry
	 * delay when every slot is still occupied.
	 */
	async claimSlot(
		userId: string,
		key: string,
		maxSlots: number,
		expiresAt: Date,
		now = new Date(),
	): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
		for (let slotIndex = 0; slotIndex < maxSlots; slotIndex += 1) {
			const id = `${userId}:${key}:${slotIndex}`;
			const [claimed] = await this.db
				.insert(rateLimitSlots)
				.values({ id, userId, key, slotIndex, expiresAt })
				.onConflictDoUpdate({
					target: rateLimitSlots.id,
					set: { expiresAt },
					setWhere: lte(rateLimitSlots.expiresAt, now),
				})
				.returning({ id: rateLimitSlots.id });
			if (claimed) return { ok: true };
		}

		const rows = await this.db
			.select({ expiresAt: rateLimitSlots.expiresAt })
			.from(rateLimitSlots)
			.where(and(eq(rateLimitSlots.userId, userId), eq(rateLimitSlots.key, key)))
			.orderBy(asc(rateLimitSlots.expiresAt))
			.limit(maxSlots);
		const earliest = rows[0]?.expiresAt.getTime() ?? now.getTime();
		return { ok: false, retryAfter: Math.max(1, Math.ceil((earliest - now.getTime()) / 1000)) };
	}

	async deleteExpiredSlots(now: Date): Promise<void> {
		await this.db.delete(rateLimitSlots).where(lte(rateLimitSlots.expiresAt, now));
	}

	async findByKeyPrefix(prefix: string): Promise<CooldownRow[]> {
		return this.db
			.select()
			.from(cooldowns)
			.where(like(cooldowns.key, `${prefix}%`));
	}

	async deleteById(id: string): Promise<void> {
		await this.db.delete(cooldowns).where(eq(cooldowns.id, id));
	}

	async findById(id: string): Promise<CooldownRow | null> {
		const [row] = await this.db.select().from(cooldowns).where(eq(cooldowns.id, id)).limit(1);
		return row ?? null;
	}

	async deleteOlderThan(date: Date): Promise<void> {
		await this.db.delete(cooldowns).where(lt(cooldowns.expiresAt, date));
	}
}
