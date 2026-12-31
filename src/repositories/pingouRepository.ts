import {
	and,
	asc,
	count,
	desc,
	eq,
	gte,
	ilike,
	inArray,
	lt,
	lte,
	ne,
	notInArray,
	or,
	type SQL,
	sql,
	sum,
} from "drizzle-orm";
import { db } from "@/database";
import {
	pingouMessages,
	pingouNotes,
	pingouReminders,
	pingouUsage,
} from "@/database/schemas/pingou";

export type MessageRow = typeof pingouMessages.$inferSelect;
export type NewMessage = Omit<typeof pingouMessages.$inferInsert, "n">;
export type NoteRow = typeof pingouNotes.$inferSelect;
export type NoteKind = NoteRow["kind"];
export type NewReminder = Omit<typeof pingouReminders.$inferInsert, "id">;

/** Lo que la IA guarda: charlas con ella, notas, recordatorios y uso. */
export class PingouRepository {
	// --- Mensajes ---

	/** Guarda el mensaje y devuelve la fila (la que ya había si estaba guardado). */
	async saveMessage(message: NewMessage): Promise<MessageRow | null> {
		const [row] = await db
			.insert(pingouMessages)
			.values(message)
			.onConflictDoNothing()
			.returning();
		return row ?? (await this.getMessage(message.id));
	}

	async getMessage(id: string): Promise<MessageRow | null> {
		const [row] = await db
			.select()
			.from(pingouMessages)
			.where(eq(pingouMessages.id, id))
			.limit(1);
		return row ?? null;
	}

	/** Mensajes del canal hasta `upToN` incluido, del más viejo al más nuevo. */
	async recentMessages(
		channelId: string,
		upToN: number,
		since: Date,
		limit: number,
	): Promise<MessageRow[]> {
		const rows = await db
			.select()
			.from(pingouMessages)
			.where(
				and(
					eq(pingouMessages.channelId, channelId),
					lte(pingouMessages.n, upToN),
					gte(pingouMessages.createdAt, since),
				),
			)
			.orderBy(desc(pingouMessages.n))
			.limit(limit);
		return rows.reverse();
	}

	/**
	 * Últimos mensajes del bot, del más nuevo al más viejo: los de un canal o
	 * los de todos. Lo que dijo en un canal privado solo sale en ese mismo canal.
	 */
	async botMessages(options: {
		channelId: string;
		onlyHere?: boolean;
		excludeIds?: string[];
		limit: number;
	}): Promise<MessageRow[]> {
		const here = eq(pingouMessages.channelId, options.channelId);
		return await db
			.select()
			.from(pingouMessages)
			.where(
				and(
					eq(pingouMessages.isBot, true),
					options.onlyHere
						? here
						: or(eq(pingouMessages.isPrivate, false), here),
					options.excludeIds?.length
						? notInArray(pingouMessages.id, options.excludeIds)
						: undefined,
				),
			)
			.orderBy(desc(pingouMessages.n))
			.limit(options.limit);
	}

	/** Lo último que esa persona le dijo en otros canales públicos. */
	async messagesElsewhere(userId: string, channelId: string, limit: number) {
		return await db
			.select()
			.from(pingouMessages)
			.where(
				and(
					eq(pingouMessages.userId, userId),
					eq(pingouMessages.isBot, false),
					eq(pingouMessages.isPrivate, false),
					ne(pingouMessages.channelId, channelId),
				),
			)
			.orderBy(desc(pingouMessages.n))
			.limit(limit);
	}

	/**
	 * Busca esas palabras en el texto o en el nombre de quien lo dijo. Desde un
	 * canal nunca se ve lo que se habló en otro que es privado.
	 */
	async searchMessages(options: {
		words: string[];
		every: boolean;
		channelId: string;
		excludeIds: string[];
		limit: number;
	}): Promise<MessageRow[]> {
		const matches = options.words.map((word) => {
			const pattern = `%${word.replace(/[\\%_]/g, "\\$&")}%`;
			return or(
				ilike(pingouMessages.content, pattern),
				ilike(pingouMessages.authorName, pattern),
			) as SQL;
		});
		return await db
			.select()
			.from(pingouMessages)
			.where(
				and(
					options.every ? and(...matches) : or(...matches),
					or(
						eq(pingouMessages.isPrivate, false),
						eq(pingouMessages.channelId, options.channelId),
					),
					options.excludeIds.length
						? notInArray(pingouMessages.id, options.excludeIds)
						: undefined,
				),
			)
			.orderBy(desc(pingouMessages.n))
			.limit(options.limit);
	}

	/** Quiénes le hablaron más desde esa fecha, y cuántos mensajes. */
	async topUsers(since: Date, limit: number) {
		const messages = count();
		return await db
			.select({ userId: pingouMessages.userId, messages })
			.from(pingouMessages)
			.where(
				and(
					eq(pingouMessages.isBot, false),
					gte(pingouMessages.createdAt, since),
				),
			)
			.groupBy(pingouMessages.userId)
			.orderBy(desc(messages))
			.limit(limit);
	}

	async deleteMessage(id: string) {
		await db.delete(pingouMessages).where(eq(pingouMessages.id, id));
	}

	async deleteMessagesOlderThan(before: Date) {
		await db.delete(pingouMessages).where(lt(pingouMessages.createdAt, before));
	}

	// --- Notas ---

	/** Notas de una persona, de la más vieja a la más nueva. */
	async userNotes(userId: string, withPrivate: boolean): Promise<NoteRow[]> {
		return await db
			.select()
			.from(pingouNotes)
			.where(
				and(
					eq(pingouNotes.kind, "user"),
					eq(pingouNotes.userId, userId),
					withPrivate ? undefined : eq(pingouNotes.isPrivate, false),
				),
			)
			.orderBy(asc(pingouNotes.id));
	}

	/** Notas sobre sí mismo o datos del server, de la más vieja a la más nueva. */
	async notesOfKind(kind: "self" | "server"): Promise<NoteRow[]> {
		return await db
			.select()
			.from(pingouNotes)
			.where(eq(pingouNotes.kind, kind))
			.orderBy(asc(pingouNotes.id));
	}

	/** Gente de la que tiene notas que se pueden usar en público. */
	async peopleWithNotes(): Promise<Array<{ id: string; name: string }>> {
		return await db
			.selectDistinctOn([pingouNotes.userId], {
				id: pingouNotes.userId,
				name: pingouNotes.userName,
			})
			.from(pingouNotes)
			.where(
				and(eq(pingouNotes.kind, "user"), eq(pingouNotes.isPrivate, false)),
			)
			.orderBy(pingouNotes.userId, desc(pingouNotes.id));
	}

	async insertNote(note: Omit<typeof pingouNotes.$inferInsert, "id">) {
		const [row] = await db
			.insert(pingouNotes)
			.values(note)
			.returning({ id: pingouNotes.id });
		return row?.id ?? 0;
	}

	async deleteNotes(ids: number[]) {
		if (!ids.length) return;
		await db.delete(pingouNotes).where(inArray(pingouNotes.id, ids));
	}

	/** Borra una nota sobre sí mismo o del server. Devuelve si existía. */
	async deleteSharedNote(id: number): Promise<boolean> {
		const [row] = await db
			.delete(pingouNotes)
			.where(and(eq(pingouNotes.id, id), ne(pingouNotes.kind, "user")))
			.returning({ id: pingouNotes.id });
		return !!row;
	}

	/** Borra las charlas, las notas y los recordatorios de alguien. Devuelve cuánto borró. */
	async deleteUserData(userId: string): Promise<number> {
		const messages = await db
			.delete(pingouMessages)
			.where(eq(pingouMessages.userId, userId))
			.returning({ id: pingouMessages.id });
		const notes = await db
			.delete(pingouNotes)
			.where(and(eq(pingouNotes.kind, "user"), eq(pingouNotes.userId, userId)))
			.returning({ id: pingouNotes.id });
		const reminders = await db
			.delete(pingouReminders)
			.where(eq(pingouReminders.userId, userId))
			.returning({ id: pingouReminders.id });
		return messages.length + notes.length + reminders.length;
	}

	// --- Recordatorios ---

	async addReminder(reminder: NewReminder) {
		await db.insert(pingouReminders).values(reminder);
	}

	async countReminders(userId: string): Promise<number> {
		return await db.$count(pingouReminders, eq(pingouReminders.userId, userId));
	}

	/** Saca los que ya tocan. Se borran al sacarlos para no avisar dos veces. */
	async takeDueReminders(now: Date) {
		return await db
			.delete(pingouReminders)
			.where(lte(pingouReminders.dueAt, now))
			.returning();
	}

	// --- Uso del modelo ---

	async usageOn(day: string) {
		const [row] = await db
			.select()
			.from(pingouUsage)
			.where(eq(pingouUsage.day, day))
			.limit(1);
		return row ?? null;
	}

	/** Total desde ese día (AAAA-MM-DD) incluido. */
	async usageSince(day: string): Promise<{ calls: number; cost: number }> {
		const [row] = await db
			.select({
				calls: sum(pingouUsage.calls).mapWith(Number),
				cost: sum(pingouUsage.cost).mapWith(Number),
			})
			.from(pingouUsage)
			.where(gte(pingouUsage.day, day));
		return { calls: row?.calls ?? 0, cost: row?.cost ?? 0 };
	}

	async countCall(usage: {
		day: string;
		tokensIn: number;
		tokensOut: number;
		cost: number;
	}) {
		await db
			.insert(pingouUsage)
			.values({ ...usage, calls: 1 })
			.onConflictDoUpdate({
				target: pingouUsage.day,
				set: {
					calls: sql`${pingouUsage.calls} + 1`,
					tokensIn: sql`${pingouUsage.tokensIn} + ${usage.tokensIn}`,
					tokensOut: sql`${pingouUsage.tokensOut} + ${usage.tokensOut}`,
					cost: sql`${pingouUsage.cost} + ${usage.cost}`,
				},
			});
	}
}

export const pingouRepository = new PingouRepository();
