import { index, integer, pgTable, serial, timestamp, varchar } from "drizzle-orm/pg-core";

export const repHistory = pgTable(
	"rep_history",
	{
		id: serial("id").primaryKey(),
		issuedBy: varchar("issued_by", { length: 64 }).notNull(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		reason: varchar("reason", { length: 255 }).default("ayuda").notNull(),
		points: integer("points").default(1).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(table) => [
		index("rep_history_user_idx").on(table.userId, table.createdAt),
		index("rep_history_issuer_idx").on(table.issuedBy, table.createdAt),
	],
);

export const pendingRep = pgTable(
	"pending_rep",
	{
		id: varchar("id", { length: 64 }).primaryKey().notNull(),
		giverId: varchar("giver_id", { length: 64 }).notNull(),
		receiverId: varchar("receiver_id", { length: 64 }).notNull(),
		originalMessageId: varchar("original_message_id", { length: 64 }).notNull(),
		originalChannelId: varchar("original_channel_id", { length: 64 }).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(table) => [index("pending_rep_message_idx").on(table.originalMessageId)],
);

/**
 * Cada /add-rep de un creador de retos dentro de una publicación del foro de
 * retos. Sirve para limitar cuántas veces se usa por publicación.
 */
export const challengeReps = pgTable(
	"challenge_reps",
	{
		id: serial("id").primaryKey(),
		threadId: varchar("thread_id", { length: 64 }).notNull(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		points: integer("points").notNull(),
		givenBy: varchar("given_by", { length: 64 }).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(table) => [index("challenge_reps_thread_idx").on(table.threadId)],
);
