import {
	index,
	integer,
	pgTable,
	serial,
	timestamp,
	varchar,
} from "drizzle-orm/pg-core";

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
	(t) => [index("challenge_reps_thread_idx").on(t.threadId)],
);
