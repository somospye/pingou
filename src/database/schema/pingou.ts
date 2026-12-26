import {
	bigint,
	bigserial,
	boolean,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	serial,
	text,
	uniqueIndex,
	varchar,
} from "drizzle-orm/pg-core";
import { encryptedText } from "./encrypted";

/**
 * Tablas de la IA de Pingou. Las fechas van en milisegundos (bigint) porque
 * el motor compara tiempos todo el rato y así no hay conversiones.
 */

/** Lo que lee la IA. Se borra pasados `AI_MESSAGE_RETENTION_DAYS`. */
export const pingouMessages = pgTable(
	"pingou_messages",
	{
		n: bigserial("n", { mode: "number" }).primaryKey(),
		id: varchar("id", { length: 64 }).notNull(),
		channelId: varchar("channel_id", { length: 64 }).notNull(),
		channelName: encryptedText("channel_name"),
		authorId: varchar("author_id", { length: 64 }).notNull(),
		authorName: encryptedText("author_name").notNull(),
		isBot: boolean("is_bot").default(false).notNull(),
		content: encryptedText("content").notNull(),
		replyTo: varchar("reply_to", { length: 64 }),
		mentionsBot: boolean("mentions_bot").default(false).notNull(),
		isDm: boolean("is_dm").default(false).notNull(),
		createdAt: bigint("created_at", { mode: "number" }).notNull(),
	},
	(table) => [
		uniqueIndex("pingou_messages_id_idx").on(table.id),
		index("pingou_messages_channel_idx").on(table.channelId, table.n),
		index("pingou_messages_author_idx").on(table.authorId),
		index("pingou_messages_created_idx").on(table.createdAt),
	],
);

export const pingouReactions = pgTable(
	"pingou_reactions",
	{
		messageId: varchar("message_id", { length: 64 }).notNull(),
		channelId: varchar("channel_id", { length: 64 }).notNull(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		emoji: varchar("emoji", { length: 128 }).notNull(),
		createdAt: bigint("created_at", { mode: "number" }).notNull(),
	},
	(table) => [primaryKey({ columns: [table.messageId, table.userId, table.emoji] })],
);

/** Ajustes y estado de cada canal (los ajusta el aprendizaje, dentro de límites). */
export const pingouChannels = pgTable("pingou_channels", {
	channelId: varchar("channel_id", { length: 64 }).primaryKey(),
	name: encryptedText("name"),
	description: text("description").default("").notNull(),
	excluded: boolean("excluded").default(false).notNull(),
	level: varchar("level", { length: 16 }).notNull(),
	threshold: doublePrecision("threshold").notNull(),
	cooldownMin: doublePrecision("cooldown_min").notNull(),
	maxPerHour: integer("max_per_hour").notNull(),
	mutedUntil: bigint("muted_until", { mode: "number" }).default(0).notNull(),
	lastSpokeAt: bigint("last_spoke_at", { mode: "number" }).default(0).notNull(),
	lastEvalN: bigint("last_eval_n", { mode: "number" }).default(0).notNull(),
	summary: encryptedText("summary").default("").notNull(),
	summaryUpto: bigint("summary_upto", { mode: "number" }).default(0).notNull(),
	/** text, thread (hilo de un canal) o forum (post de un foro). */
	kind: varchar("kind", { length: 16 }).default("text").notNull(),
	parentName: text("parent_name"),
	ownerId: varchar("owner_id", { length: 64 }),
	/** Ya se revisó si había que contestar el post sin respuesta. */
	forumChecked: boolean("forum_checked").default(false).notNull(),
});

/** Memoria: notas sobre personas, sobre sí mismo y datos fijos del server. */
export const pingouNotes = pgTable(
	"pingou_notes",
	{
		id: serial("id").primaryKey(),
		kind: varchar("kind", { length: 16 }).notNull(),
		ownerId: varchar("owner_id", { length: 64 }),
		ownerName: encryptedText("owner_name"),
		text: encryptedText("text").notNull(),
		private: boolean("private").default(false).notNull(),
		createdAt: bigint("created_at", { mode: "number" }).notNull(),
	},
	(table) => [index("pingou_notes_owner_idx").on(table.kind, table.ownerId)],
);

/** Cada vez que habla o reacciona, y cómo le fue. */
export const pingouInterventions = pgTable(
	"pingou_interventions",
	{
		id: serial("id").primaryKey(),
		channelId: varchar("channel_id", { length: 64 }).notNull(),
		createdAt: bigint("created_at", { mode: "number" }).notNull(),
		trigger: varchar("trigger", { length: 16 }).notNull(),
		action: varchar("action", { length: 16 }).notNull(),
		style: varchar("style", { length: 32 }),
		score: doublePrecision("score"),
		threshold: doublePrecision("threshold"),
		explored: boolean("explored").default(false).notNull(),
		model: text("model"),
		botMessageIds: jsonb("bot_message_ids").$type<string[]>().default([]).notNull(),
		targetMessageId: varchar("target_message_id", { length: 64 }),
		snippet: encryptedText("snippet"),
		muted: boolean("muted").default(false).notNull(),
		outcome: doublePrecision("outcome"),
		outcomeDetail: encryptedText("outcome_detail"),
		measuredAt: bigint("measured_at", { mode: "number" }),
	},
	(table) => [index("pingou_interventions_channel_idx").on(table.channelId, table.createdAt)],
);

export const pingouLessons = pgTable("pingou_lessons", {
	id: serial("id").primaryKey(),
	scope: varchar("scope", { length: 16 }).notNull(),
	targetId: varchar("target_id", { length: 64 }),
	targetName: encryptedText("target_name"),
	text: encryptedText("text").notNull(),
	createdAt: bigint("created_at", { mode: "number" }).notNull(),
	active: boolean("active").default(true).notNull(),
});

/** Lo que fue ajustando, para mostrarlo en /pingou aprendido. */
export const pingouEvents = pgTable("pingou_events", {
	id: serial("id").primaryKey(),
	createdAt: bigint("created_at", { mode: "number" }).notNull(),
	channelId: varchar("channel_id", { length: 64 }),
	text: encryptedText("text").notNull(),
});

export const pingouUsage = pgTable(
	"pingou_usage",
	{
		day: varchar("day", { length: 10 }).notNull(),
		model: text("model").notNull(),
		calls: integer("calls").default(0).notNull(),
		tokensIn: bigint("tokens_in", { mode: "number" }).default(0).notNull(),
		tokensOut: bigint("tokens_out", { mode: "number" }).default(0).notNull(),
		cost: doublePrecision("cost").default(0).notNull(),
	},
	(table) => [primaryKey({ columns: [table.day, table.model] })],
);

/** Gente que pidió que el bot no se meta con ella ni la recuerde. */
export const pingouIgnoredUsers = pgTable("pingou_ignored_users", {
	userId: varchar("user_id", { length: 64 }).primaryKey(),
	createdAt: bigint("created_at", { mode: "number" }).notNull(),
});

export const pingouReminders = pgTable(
	"pingou_reminders",
	{
		id: serial("id").primaryKey(),
		channelId: varchar("channel_id", { length: 64 }).notNull(),
		channelName: encryptedText("channel_name"),
		userId: varchar("user_id", { length: 64 }).notNull(),
		userName: encryptedText("user_name").notNull(),
		text: encryptedText("text").notNull(),
		dueAt: bigint("due_at", { mode: "number" }).notNull(),
		createdAt: bigint("created_at", { mode: "number" }).notNull(),
		done: boolean("done").default(false).notNull(),
	},
	(table) => [index("pingou_reminders_due_idx").on(table.done, table.dueAt)],
);

export const pingouMeta = pgTable("pingou_meta", {
	key: varchar("key", { length: 64 }).primaryKey(),
	value: text("value").notNull(),
});
