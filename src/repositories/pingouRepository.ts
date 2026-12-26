import {
	and,
	asc,
	count,
	desc,
	eq,
	gt,
	inArray,
	isNotNull,
	isNull,
	like,
	lt,
	lte,
	max,
	ne,
	notExists,
	notInArray,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import type { AppDatabase } from "@/database/client";
import {
	pingouChannels,
	pingouEvents,
	pingouIgnoredUsers,
	pingouInterventions,
	pingouLessons,
	pingouMessages,
	pingouMeta,
	pingouNotes,
	pingouReactions,
	pingouReminders,
	pingouUsage,
} from "@/database/schema/pingou";

export type MessageRow = typeof pingouMessages.$inferSelect;
export type NewMessage = Omit<typeof pingouMessages.$inferInsert, "n">;
export type ChannelRow = typeof pingouChannels.$inferSelect;
export type ChannelPatch = Partial<Omit<ChannelRow, "channelId">>;
export type NoteRow = typeof pingouNotes.$inferSelect;
export type NoteKind = "user" | "self" | "server";
export type InterventionRow = typeof pingouInterventions.$inferSelect;
export type NewIntervention = Omit<typeof pingouInterventions.$inferInsert, "id">;
export type LessonRow = typeof pingouLessons.$inferSelect;
export type ReminderRow = typeof pingouReminders.$inferSelect;
export type NewReminder = Omit<typeof pingouReminders.$inferInsert, "id" | "done">;

/** Valores de un canal nuevo (los pone el servicio según el nivel por defecto). */
export interface ChannelDefaults {
	level: string;
	threshold: number;
	cooldownMin: number;
	maxPerHour: number;
	excluded: boolean;
}

/** Mensajes que se descifran por vuelta al buscar en el historial. */
const SEARCH_BATCH = 1000;

/**
 * Todo lo que la IA de Pingou guarda: mensajes que lee, ajustes por canal,
 * memoria, intervenciones y lo que aprende de ellas.
 */
export class PingouRepository {
	constructor(private readonly db: AppDatabase) {}

	// --- Mensajes ---

	async saveMessage(message: NewMessage): Promise<void> {
		await this.db.insert(pingouMessages).values(message).onConflictDoNothing();
	}

	async getMessage(id: string): Promise<MessageRow | null> {
		const [row] = await this.db
			.select()
			.from(pingouMessages)
			.where(eq(pingouMessages.id, id))
			.limit(1);
		return row ?? null;
	}

	/** Últimos mensajes de un canal, del más viejo al más nuevo. */
	async recentMessages(channelId: string, limit: number): Promise<MessageRow[]> {
		const rows = await this.db
			.select()
			.from(pingouMessages)
			.where(eq(pingouMessages.channelId, channelId))
			.orderBy(desc(pingouMessages.n))
			.limit(limit);
		return rows.reverse();
	}

	/** Mensajes de un canal en orden (un post del foro entero, por ejemplo). */
	async channelMessages(channelId: string, limit = 200): Promise<MessageRow[]> {
		return this.db
			.select()
			.from(pingouMessages)
			.where(eq(pingouMessages.channelId, channelId))
			.orderBy(asc(pingouMessages.n))
			.limit(limit);
	}

	async firstMessage(channelId: string): Promise<MessageRow | null> {
		const [row] = await this.channelMessages(channelId, 1);
		return row ?? null;
	}

	async markMentionsBot(id: string): Promise<void> {
		await this.db
			.update(pingouMessages)
			.set({ mentionsBot: true })
			.where(eq(pingouMessages.id, id));
	}

	async lastBotMessageAt(channelId: string): Promise<number | null> {
		const [row] = await this.db
			.select({ at: max(pingouMessages.createdAt) })
			.from(pingouMessages)
			.where(and(eq(pingouMessages.channelId, channelId), eq(pingouMessages.isBot, true)));
		return row?.at ?? null;
	}

	/** Mensajes de gente que llegaron después de `afterN`. */
	async humanMessagesAfter(channelId: string, afterN: number): Promise<MessageRow[]> {
		return this.db
			.select()
			.from(pingouMessages)
			.where(
				and(
					eq(pingouMessages.channelId, channelId),
					gt(pingouMessages.n, afterN),
					eq(pingouMessages.isBot, false),
				),
			)
			.orderBy(asc(pingouMessages.n));
	}

	/**
	 * Últimos mensajes del bot. Con `channelId`, solo los de ese canal; si no,
	 * los públicos más los de `dmChannelId` (los DMs nunca salen de su DM).
	 */
	async botMessages(options: {
		limit: number;
		channelId?: string;
		dmChannelId?: string;
		excludeChannelId?: string;
		beforeN?: number;
	}): Promise<MessageRow[]> {
		const conditions: SQL[] = [eq(pingouMessages.isBot, true)];
		if (options.channelId) conditions.push(eq(pingouMessages.channelId, options.channelId));
		if (options.dmChannelId !== undefined) {
			const visible = or(
				eq(pingouMessages.isDm, false),
				eq(pingouMessages.channelId, options.dmChannelId),
			);
			if (visible) conditions.push(visible);
		}
		if (options.excludeChannelId) {
			const outside = or(
				ne(pingouMessages.channelId, options.excludeChannelId),
				lt(pingouMessages.n, options.beforeN ?? Number.MAX_SAFE_INTEGER),
			);
			if (outside) conditions.push(outside);
		}
		return this.db
			.select()
			.from(pingouMessages)
			.where(and(...conditions))
			.orderBy(desc(pingouMessages.n))
			.limit(options.limit);
	}

	/**
	 * Busca mensajes con esas palabras en el texto o en el nombre de quien lo
	 * dijo. Desde un canal público nunca se ven DMs. El texto está cifrado, así
	 * que se descifra por tandas, del más nuevo al más viejo, hasta juntar `limit`.
	 */
	async searchMessages(options: {
		words: string[];
		every: boolean;
		channelId: string;
		beforeN: number;
		limit: number;
	}): Promise<MessageRow[]> {
		const words = options.words.map((word) => word.toLowerCase());
		const visible = or(
			eq(pingouMessages.isDm, false),
			eq(pingouMessages.channelId, options.channelId),
		);
		const found: number[] = [];
		let beforeN: number | undefined = options.beforeN;
		while (beforeN !== undefined && found.length < options.limit) {
			const rows: Array<Pick<MessageRow, "n" | "content" | "authorName">> = await this.db
				.select({
					n: pingouMessages.n,
					content: pingouMessages.content,
					authorName: pingouMessages.authorName,
				})
				.from(pingouMessages)
				.where(and(visible, lt(pingouMessages.n, beforeN)))
				.orderBy(desc(pingouMessages.n))
				.limit(SEARCH_BATCH);
			for (const row of rows) {
				const text = `${row.content}\n${row.authorName}`.toLowerCase();
				const has = (word: string) => text.includes(word);
				if (options.every ? words.every(has) : words.some(has)) found.push(row.n);
			}
			beforeN = rows.length === SEARCH_BATCH ? rows.at(-1)?.n : undefined;
		}
		if (!found.length) return [];
		return this.db
			.select()
			.from(pingouMessages)
			.where(inArray(pingouMessages.n, found.slice(0, options.limit)))
			.orderBy(desc(pingouMessages.n));
	}

	/** Lo último que dijo alguien en otros canales públicos. */
	async messagesElsewhere(authorId: string, channelId: string, limit: number) {
		return this.db
			.select({ content: pingouMessages.content, channelName: pingouMessages.channelName })
			.from(pingouMessages)
			.where(
				and(
					eq(pingouMessages.authorId, authorId),
					eq(pingouMessages.isDm, false),
					ne(pingouMessages.channelId, channelId),
				),
			)
			.orderBy(desc(pingouMessages.n))
			.limit(limit);
	}

	/** Gente conocida: con notas o que escribió en canales públicos. */
	async knownPeople(limit = 2000): Promise<Array<{ id: string; name: string }>> {
		const fromNotes = await this.db
			.selectDistinctOn([pingouNotes.ownerId], {
				id: pingouNotes.ownerId,
				name: pingouNotes.ownerName,
			})
			.from(pingouNotes)
			.where(and(eq(pingouNotes.kind, "user"), isNotNull(pingouNotes.ownerName)))
			.orderBy(pingouNotes.ownerId, desc(pingouNotes.id))
			.limit(limit);
		const fromMessages = await this.latestNames(eq(pingouMessages.isDm, false)).limit(limit);
		const people = new Map<string, string>();
		for (const row of [...fromNotes, ...fromMessages]) {
			if (row.id && row.name) people.set(row.id, row.name);
		}
		return [...people].map(([id, name]) => ({ id, name }));
	}

	/** El último nombre con el que escribió cada persona. */
	private latestNames(where?: SQL) {
		return this.db
			.selectDistinctOn([pingouMessages.authorId], {
				id: pingouMessages.authorId,
				name: pingouMessages.authorName,
				n: pingouMessages.n,
			})
			.from(pingouMessages)
			.where(and(eq(pingouMessages.isBot, false), where))
			.orderBy(pingouMessages.authorId, desc(pingouMessages.n));
	}

	/** Alguien por id o nombre, entre la gente que escribió. */
	async findPerson(nameOrId: string): Promise<{ id: string; name: string } | null> {
		const clean = nameOrId.replace(/^@/, "").trim();
		const [byId] = await this.latestNames(eq(pingouMessages.authorId, clean));
		if (byId) return { id: byId.id, name: byId.name };
		// Si dos personas se llaman igual, la que escribió más recientemente
		const [match] = (await this.latestNames())
			.filter((person) => person.name.toLowerCase() === clean.toLowerCase())
			.sort((a, b) => b.n - a.n);
		return match ? { id: match.id, name: match.name } : null;
	}

	async latestAuthorName(authorId: string): Promise<string | null> {
		const [row] = await this.db
			.select({ name: pingouMessages.authorName })
			.from(pingouMessages)
			.where(eq(pingouMessages.authorId, authorId))
			.orderBy(desc(pingouMessages.n))
			.limit(1);
		return row?.name ?? null;
	}

	/** Mensajes de gente en una ventana de tiempo (para medir resultados). */
	async humanMessagesBetween(channelId: string, from: number, to: number): Promise<MessageRow[]> {
		return this.db
			.select()
			.from(pingouMessages)
			.where(
				and(
					eq(pingouMessages.channelId, channelId),
					eq(pingouMessages.isBot, false),
					gt(pingouMessages.createdAt, from),
					lte(pingouMessages.createdAt, to),
				),
			)
			.orderBy(asc(pingouMessages.n));
	}

	/** El siguiente mensaje del bot en el canal, sin contar `excludeIds`. */
	async nextBotMessageAt(
		channelId: string,
		after: number,
		excludeIds: string[],
	): Promise<number | null> {
		const conditions: SQL[] = [
			eq(pingouMessages.channelId, channelId),
			eq(pingouMessages.isBot, true),
			gt(pingouMessages.createdAt, after),
		];
		if (excludeIds.length) conditions.push(notInArray(pingouMessages.id, excludeIds));
		const [row] = await this.db
			.select({ at: pingouMessages.createdAt })
			.from(pingouMessages)
			.where(and(...conditions))
			.orderBy(asc(pingouMessages.createdAt))
			.limit(1);
		return row?.at ?? null;
	}

	async messagesByIds(ids: string[]): Promise<MessageRow[]> {
		if (!ids.length) return [];
		return this.db.select().from(pingouMessages).where(inArray(pingouMessages.id, ids));
	}

	/** Mensajes que todavía no entraron en el resumen del canal. */
	async messagesAfter(channelId: string, afterN: number, limit = 400): Promise<MessageRow[]> {
		return this.db
			.select()
			.from(pingouMessages)
			.where(and(eq(pingouMessages.channelId, channelId), gt(pingouMessages.n, afterN)))
			.orderBy(asc(pingouMessages.n))
			.limit(limit);
	}

	/** Borraron el mensaje en Discord: se borra también aquí, con sus reacciones. */
	async deleteMessage(id: string): Promise<void> {
		await this.db.delete(pingouReactions).where(eq(pingouReactions.messageId, id));
		await this.db.delete(pingouMessages).where(eq(pingouMessages.id, id));
	}

	/**
	 * Retención: borra mensajes, reacciones, recordatorios ya avisados y trozos
	 * de charla guardados antes de `before`. Devuelve cuántos mensajes borró.
	 */
	async deleteOlderThan(before: number): Promise<number> {
		await this.db.delete(pingouReactions).where(lt(pingouReactions.createdAt, before));
		await this.db
			.delete(pingouReminders)
			.where(and(eq(pingouReminders.done, true), lt(pingouReminders.dueAt, before)));
		await this.db
			.update(pingouInterventions)
			.set({ snippet: null })
			.where(
				and(lt(pingouInterventions.createdAt, before), isNotNull(pingouInterventions.snippet)),
			);
		const deleted = await this.db
			.delete(pingouMessages)
			.where(lt(pingouMessages.createdAt, before))
			.returning({ n: pingouMessages.n });
		// Sin mensajes guardados, el resumen del canal tampoco se queda
		await this.db
			.update(pingouChannels)
			.set({ summary: "" })
			.where(
				and(
					ne(pingouChannels.summary, ""),
					notExists(
						this.db
							.select({ n: pingouMessages.n })
							.from(pingouMessages)
							.where(eq(pingouMessages.channelId, pingouChannels.channelId)),
					),
				),
			);
		return deleted.length;
	}

	/**
	 * Borra todo lo que esa persona escribió: sus mensajes, sus reacciones, y los
	 * resúmenes y trozos de charla de los canales donde habló, que pueden citarla.
	 * Devuelve los ids de los mensajes borrados.
	 */
	async deleteUserMessages(userId: string): Promise<string[]> {
		return this.db.transaction(async (tx) => {
			const own = eq(pingouMessages.authorId, userId);
			const rows = await tx
				.selectDistinct({ id: pingouMessages.channelId })
				.from(pingouMessages)
				.where(own);
			const channels = rows.map((row) => row.id);
			if (channels.length) {
				await tx
					.update(pingouChannels)
					.set({ summary: "" })
					.where(inArray(pingouChannels.channelId, channels));
				await tx
					.update(pingouInterventions)
					.set({ snippet: null })
					.where(inArray(pingouInterventions.channelId, channels));
			}
			const ids = tx.select({ id: pingouMessages.id }).from(pingouMessages).where(own);
			await tx
				.delete(pingouReactions)
				.where(or(eq(pingouReactions.userId, userId), inArray(pingouReactions.messageId, ids)));
			const deleted = await tx
				.delete(pingouMessages)
				.where(own)
				.returning({ id: pingouMessages.id });
			return deleted.map((row) => row.id);
		});
	}

	// --- Reacciones ---

	async addReaction(reaction: {
		messageId: string;
		channelId: string;
		userId: string;
		emoji: string;
		createdAt: number;
	}): Promise<void> {
		await this.db.insert(pingouReactions).values(reaction).onConflictDoNothing();
	}

	async removeReaction(messageId: string, userId: string, emoji: string): Promise<void> {
		await this.db
			.delete(pingouReactions)
			.where(
				and(
					eq(pingouReactions.messageId, messageId),
					eq(pingouReactions.userId, userId),
					eq(pingouReactions.emoji, emoji),
				),
			);
	}

	/** Reacciones agrupadas por mensaje y emoji. */
	async reactionCounts(
		ids: string[],
	): Promise<Array<{ messageId: string; emoji: string; total: number }>> {
		if (!ids.length) return [];
		return this.db
			.select({
				messageId: pingouReactions.messageId,
				emoji: pingouReactions.emoji,
				total: count(),
			})
			.from(pingouReactions)
			.where(inArray(pingouReactions.messageId, ids))
			.groupBy(pingouReactions.messageId, pingouReactions.emoji);
	}

	/** Emojis que puso la gente (no el bot) en esos mensajes. */
	async reactionEmojis(ids: string[]): Promise<string[]> {
		if (!ids.length) return [];
		const rows = await this.db
			.select({ emoji: pingouReactions.emoji })
			.from(pingouReactions)
			.where(and(inArray(pingouReactions.messageId, ids), ne(pingouReactions.userId, "bot")));
		return rows.map((row) => row.emoji);
	}

	// --- Canales ---

	async findChannel(channelId: string): Promise<ChannelRow | null> {
		const [row] = await this.db
			.select()
			.from(pingouChannels)
			.where(eq(pingouChannels.channelId, channelId))
			.limit(1);
		return row ?? null;
	}

	async createChannel(
		channelId: string,
		name: string | null,
		defaults: ChannelDefaults,
	): Promise<ChannelRow> {
		await this.db
			.insert(pingouChannels)
			.values({ channelId, name, ...defaults })
			.onConflictDoNothing();
		const row = await this.findChannel(channelId);
		if (!row) throw new Error(`No se pudo crear el canal ${channelId}`);
		return row;
	}

	async updateChannel(channelId: string, patch: ChannelPatch): Promise<void> {
		if (!Object.keys(patch).length) return;
		await this.db.update(pingouChannels).set(patch).where(eq(pingouChannels.channelId, channelId));
	}

	async channelByName(name: string): Promise<ChannelRow | null> {
		const rows = await this.db
			.select({ id: pingouChannels.channelId, name: pingouChannels.name })
			.from(pingouChannels);
		const match = rows.find((row) => row.name?.toLowerCase() === name.toLowerCase());
		return match ? this.findChannel(match.id) : null;
	}

	async channelNames(ids: string[]): Promise<Map<string, string>> {
		if (!ids.length) return new Map();
		const rows = await this.db
			.select({ id: pingouChannels.channelId, name: pingouChannels.name })
			.from(pingouChannels)
			.where(inArray(pingouChannels.channelId, ids));
		return new Map(rows.map((row) => [row.id, row.name ?? row.id]));
	}

	/** Posts del foro que todavía no se revisaron. */
	async forumPostsToCheck(now: number): Promise<ChannelRow[]> {
		return this.db
			.select()
			.from(pingouChannels)
			.where(
				and(
					eq(pingouChannels.kind, "forum"),
					eq(pingouChannels.forumChecked, false),
					eq(pingouChannels.excluded, false),
					lt(pingouChannels.mutedUntil, now),
				),
			);
	}

	async resetAllChannels(defaults: Omit<ChannelDefaults, "excluded">): Promise<void> {
		await this.db.update(pingouChannels).set(defaults);
	}

	// --- Notas ---

	async userNotes(userId: string, includePrivate: boolean): Promise<NoteRow[]> {
		const conditions: SQL[] = [eq(pingouNotes.kind, "user"), eq(pingouNotes.ownerId, userId)];
		if (!includePrivate) conditions.push(eq(pingouNotes.private, false));
		return this.db
			.select()
			.from(pingouNotes)
			.where(and(...conditions))
			.orderBy(asc(pingouNotes.id));
	}

	async notesOfKind(kind: NoteKind): Promise<NoteRow[]> {
		return this.db
			.select()
			.from(pingouNotes)
			.where(eq(pingouNotes.kind, kind))
			.orderBy(asc(pingouNotes.id));
	}

	/** Últimas notas de un dueño (para no guardar dos veces la misma). */
	async latestNotes(kind: NoteKind, ownerId: string | null, limit: number): Promise<NoteRow[]> {
		const owner = ownerId === null ? isNull(pingouNotes.ownerId) : eq(pingouNotes.ownerId, ownerId);
		return this.db
			.select()
			.from(pingouNotes)
			.where(and(eq(pingouNotes.kind, kind), owner))
			.orderBy(desc(pingouNotes.id))
			.limit(limit);
	}

	async replaceNote(id: number, kind: NoteKind, text: string, at: number): Promise<boolean> {
		const updated = await this.db
			.update(pingouNotes)
			.set({ text, createdAt: at })
			.where(and(eq(pingouNotes.id, id), eq(pingouNotes.kind, kind)))
			.returning({ id: pingouNotes.id });
		return updated.length > 0;
	}

	async insertNote(note: {
		kind: NoteKind;
		ownerId: string | null;
		ownerName: string | null;
		text: string;
		private: boolean;
		createdAt: number;
	}): Promise<number> {
		const [row] = await this.db.insert(pingouNotes).values(note).returning({ id: pingouNotes.id });
		if (!row) throw new Error("No se pudo guardar la nota");
		return row.id;
	}

	/** Deja solo las `keep` notas más nuevas de ese dueño. */
	async trimNotes(kind: NoteKind, ownerId: string | null, keep: number): Promise<void> {
		const newest = await this.latestNotes(kind, ownerId, keep);
		const oldestKept = newest.at(-1);
		if (newest.length < keep || !oldestKept) return;
		const owner = ownerId === null ? isNull(pingouNotes.ownerId) : eq(pingouNotes.ownerId, ownerId);
		await this.db
			.delete(pingouNotes)
			.where(and(eq(pingouNotes.kind, kind), owner, lt(pingouNotes.id, oldestKept.id)));
	}

	/** Borra lo que recuerda de alguien: sus notas y lo que aprendió sobre esa persona. */
	async deleteUserNotes(userId: string): Promise<number> {
		await this.db
			.delete(pingouLessons)
			.where(and(eq(pingouLessons.scope, "user"), eq(pingouLessons.targetId, userId)));
		const deleted = await this.db
			.delete(pingouNotes)
			.where(and(eq(pingouNotes.kind, "user"), eq(pingouNotes.ownerId, userId)))
			.returning({ id: pingouNotes.id });
		return deleted.length;
	}

	async deleteNotesOfKind(kind: NoteKind): Promise<void> {
		await this.db.delete(pingouNotes).where(eq(pingouNotes.kind, kind));
	}

	// --- Gente que pidió que no se meta ---

	async isIgnored(userId: string): Promise<boolean> {
		const [row] = await this.db
			.select({ userId: pingouIgnoredUsers.userId })
			.from(pingouIgnoredUsers)
			.where(eq(pingouIgnoredUsers.userId, userId))
			.limit(1);
		return !!row;
	}

	async setIgnored(userId: string, ignored: boolean, at: number): Promise<void> {
		if (ignored) {
			await this.db
				.insert(pingouIgnoredUsers)
				.values({ userId, createdAt: at })
				.onConflictDoNothing();
		} else {
			await this.db.delete(pingouIgnoredUsers).where(eq(pingouIgnoredUsers.userId, userId));
		}
	}

	// --- Intervenciones ---

	async recordIntervention(intervention: NewIntervention): Promise<number> {
		const [row] = await this.db
			.insert(pingouInterventions)
			.values(intervention)
			.returning({ id: pingouInterventions.id });
		if (!row) throw new Error("No se pudo guardar la intervención");
		return row.id;
	}

	/** La última intervención espontánea sin medir del canal cuenta como mala. */
	async markLastMuted(channelId: string): Promise<void> {
		const [last] = await this.db
			.select({ id: pingouInterventions.id })
			.from(pingouInterventions)
			.where(
				and(
					eq(pingouInterventions.channelId, channelId),
					isNull(pingouInterventions.outcome),
					eq(pingouInterventions.trigger, "espontaneo"),
					ne(pingouInterventions.action, "silence"),
				),
			)
			.orderBy(desc(pingouInterventions.id))
			.limit(1);
		if (!last) return;
		await this.db
			.update(pingouInterventions)
			.set({ muted: true })
			.where(eq(pingouInterventions.id, last.id));
	}

	/** Última vez que hizo algo así en el canal (0 si nunca). */
	async lastInterventionAt(
		channelId: string,
		filter: { trigger?: string; action: string },
	): Promise<number> {
		const conditions: SQL[] = [
			eq(pingouInterventions.channelId, channelId),
			eq(pingouInterventions.action, filter.action),
		];
		if (filter.trigger) conditions.push(eq(pingouInterventions.trigger, filter.trigger));
		const [row] = await this.db
			.select({ at: max(pingouInterventions.createdAt) })
			.from(pingouInterventions)
			.where(and(...conditions));
		return row?.at ?? 0;
	}

	async spontaneousMessagesSince(channelId: string, since: number): Promise<number> {
		const [row] = await this.db
			.select({ n: count() })
			.from(pingouInterventions)
			.where(
				and(
					eq(pingouInterventions.channelId, channelId),
					eq(pingouInterventions.trigger, "espontaneo"),
					eq(pingouInterventions.action, "message"),
					gt(pingouInterventions.createdAt, since),
				),
			);
		return row?.n ?? 0;
	}

	/** Resultados recientes de cada estilo cuando se metió solo. */
	async styleOutcomes(
		channelId: string,
		limit = 60,
	): Promise<Array<{ style: string; outcome: number }>> {
		const rows = await this.db
			.select({ style: pingouInterventions.style, outcome: pingouInterventions.outcome })
			.from(pingouInterventions)
			.where(
				and(
					eq(pingouInterventions.channelId, channelId),
					eq(pingouInterventions.trigger, "espontaneo"),
					isNotNull(pingouInterventions.outcome),
				),
			)
			.orderBy(desc(pingouInterventions.id))
			.limit(limit);
		return rows.flatMap((row) =>
			row.style && row.outcome !== null ? [{ style: row.style, outcome: row.outcome }] : [],
		);
	}

	async dueForMeasure(before: number): Promise<InterventionRow[]> {
		return this.db
			.select()
			.from(pingouInterventions)
			.where(
				and(
					isNull(pingouInterventions.outcome),
					ne(pingouInterventions.action, "silence"),
					lte(pingouInterventions.createdAt, before),
				),
			);
	}

	async setOutcome(id: number, outcome: number, detail: string, at: number): Promise<void> {
		await this.db
			.update(pingouInterventions)
			.set({ outcome, outcomeDetail: detail, measuredAt: at })
			.where(eq(pingouInterventions.id, id));
	}

	/** Las veces que se quedó callado no tienen nada que medir. */
	async settleSilences(at: number): Promise<void> {
		await this.db
			.update(pingouInterventions)
			.set({ outcome: 0, measuredAt: at })
			.where(and(isNull(pingouInterventions.outcome), eq(pingouInterventions.action, "silence")));
	}

	/** Resultados de las veces que habló solo en el canal, de la más nueva a la más vieja. */
	async spontaneousOutcomes(channelId: string, limit: number): Promise<number[]> {
		const rows = await this.db
			.select({ outcome: pingouInterventions.outcome })
			.from(pingouInterventions)
			.where(
				and(
					eq(pingouInterventions.channelId, channelId),
					eq(pingouInterventions.trigger, "espontaneo"),
					eq(pingouInterventions.action, "message"),
					isNotNull(pingouInterventions.outcome),
				),
			)
			.orderBy(desc(pingouInterventions.id))
			.limit(limit);
		return rows.flatMap((row) => (row.outcome === null ? [] : [row.outcome]));
	}

	async countSpontaneousMeasured(channelId: string): Promise<number> {
		const [row] = await this.db
			.select({ n: count() })
			.from(pingouInterventions)
			.where(
				and(
					eq(pingouInterventions.channelId, channelId),
					eq(pingouInterventions.trigger, "espontaneo"),
					eq(pingouInterventions.action, "message"),
					isNotNull(pingouInterventions.outcome),
				),
			);
		return row?.n ?? 0;
	}

	async measuredSummary(channelId: string): Promise<{ n: number; avg: number }> {
		const [row] = await this.db
			.select({ n: count(), avg: sql<number | null>`avg(${pingouInterventions.outcome})` })
			.from(pingouInterventions)
			.where(
				and(
					eq(pingouInterventions.channelId, channelId),
					isNotNull(pingouInterventions.outcome),
					ne(pingouInterventions.action, "silence"),
				),
			);
		return { n: row?.n ?? 0, avg: Number(row?.avg ?? 0) };
	}

	/** Las últimas intervenciones medidas (sin silencios), de la más vieja a la más nueva. */
	async measuredInterventions(limit: number): Promise<InterventionRow[]> {
		const rows = await this.db
			.select()
			.from(pingouInterventions)
			.where(and(isNotNull(pingouInterventions.outcome), ne(pingouInterventions.action, "silence")))
			.orderBy(desc(pingouInterventions.id))
			.limit(limit);
		return rows.reverse();
	}

	async countMeasuredAfter(id: number): Promise<number> {
		const [row] = await this.db
			.select({ n: count() })
			.from(pingouInterventions)
			.where(
				and(
					gt(pingouInterventions.id, id),
					isNotNull(pingouInterventions.outcome),
					ne(pingouInterventions.action, "silence"),
				),
			);
		return row?.n ?? 0;
	}

	// --- Lecciones y cambios ---

	async activeLessons(): Promise<LessonRow[]> {
		return this.db
			.select()
			.from(pingouLessons)
			.where(eq(pingouLessons.active, true))
			.orderBy(asc(pingouLessons.id));
	}

	/** Desactiva las lecciones actuales y guarda las nuevas, todo junto. */
	async replaceLessons(
		lessons: Array<{
			scope: string;
			targetId: string | null;
			targetName: string | null;
			text: string;
		}>,
		at: number,
	): Promise<void> {
		await this.db.transaction(async (tx) => {
			await tx.update(pingouLessons).set({ active: false }).where(eq(pingouLessons.active, true));
			if (lessons.length) {
				await tx
					.insert(pingouLessons)
					.values(lessons.map((lesson) => ({ ...lesson, createdAt: at })));
			}
		});
	}

	async logEvent(channelId: string | null, text: string, at: number): Promise<void> {
		await this.db.insert(pingouEvents).values({ channelId, text, createdAt: at });
	}

	async recentEvents(channelId: string, limit: number): Promise<string[]> {
		const rows = await this.db
			.select({ text: pingouEvents.text })
			.from(pingouEvents)
			.where(or(eq(pingouEvents.channelId, channelId), isNull(pingouEvents.channelId)))
			.orderBy(desc(pingouEvents.id))
			.limit(limit);
		return rows.map((row) => row.text);
	}

	/** Olvida lo aprendido en un canal. */
	async forgetChannel(channelId: string): Promise<void> {
		await this.db.delete(pingouInterventions).where(eq(pingouInterventions.channelId, channelId));
		await this.db
			.delete(pingouLessons)
			.where(and(eq(pingouLessons.scope, "channel"), eq(pingouLessons.targetId, channelId)));
		await this.db.delete(pingouEvents).where(eq(pingouEvents.channelId, channelId));
	}

	/** Olvida todo lo aprendido (las notas sobre la gente y los datos del server siguen). */
	async forgetLearning(): Promise<void> {
		await this.db.delete(pingouInterventions);
		await this.db.delete(pingouLessons);
		await this.db.delete(pingouEvents);
		await this.deleteNotesOfKind("self");
		await this.db.delete(pingouMeta).where(like(pingouMeta.key, "reflection_%"));
	}

	// --- Uso del modelo ---

	async countCall(usage: {
		day: string;
		model: string;
		tokensIn: number;
		tokensOut: number;
		cost: number;
	}): Promise<void> {
		await this.db
			.insert(pingouUsage)
			.values({ ...usage, calls: 1 })
			.onConflictDoUpdate({
				target: [pingouUsage.day, pingouUsage.model],
				set: {
					calls: sql`${pingouUsage.calls} + 1`,
					tokensIn: sql`${pingouUsage.tokensIn} + ${usage.tokensIn}`,
					tokensOut: sql`${pingouUsage.tokensOut} + ${usage.tokensOut}`,
					cost: sql`${pingouUsage.cost} + ${usage.cost}`,
				},
			});
	}

	async usageOn(
		day: string,
	): Promise<{ calls: number; tokensIn: number; tokensOut: number; cost: number }> {
		const [row] = await this.db
			.select({
				calls: sql<number>`coalesce(sum(${pingouUsage.calls}), 0)`,
				tokensIn: sql<number>`coalesce(sum(${pingouUsage.tokensIn}), 0)`,
				tokensOut: sql<number>`coalesce(sum(${pingouUsage.tokensOut}), 0)`,
				cost: sql<number>`coalesce(sum(${pingouUsage.cost}), 0)`,
			})
			.from(pingouUsage)
			.where(eq(pingouUsage.day, day));
		return {
			calls: Number(row?.calls ?? 0),
			tokensIn: Number(row?.tokensIn ?? 0),
			tokensOut: Number(row?.tokensOut ?? 0),
			cost: Number(row?.cost ?? 0),
		};
	}

	// --- Recordatorios ---

	async addReminder(reminder: NewReminder): Promise<void> {
		await this.db.insert(pingouReminders).values(reminder);
	}

	/** Recordatorios que ya tocan. Los marca como hechos al devolverlos. */
	async takeDueReminders(now: number): Promise<ReminderRow[]> {
		return this.db
			.update(pingouReminders)
			.set({ done: true })
			.where(and(eq(pingouReminders.done, false), lte(pingouReminders.dueAt, now)))
			.returning();
	}

	// --- Valores sueltos ---

	async getMeta(key: string): Promise<string | null> {
		const [row] = await this.db
			.select({ value: pingouMeta.value })
			.from(pingouMeta)
			.where(eq(pingouMeta.key, key))
			.limit(1);
		return row?.value ?? null;
	}

	async setMeta(key: string, value: string): Promise<void> {
		await this.db
			.insert(pingouMeta)
			.values({ key, value })
			.onConflictDoUpdate({ target: pingouMeta.key, set: { value } });
	}
}
