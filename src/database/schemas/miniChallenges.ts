import {
	boolean,
	index,
	integer,
	pgTable,
	primaryKey,
	serial,
	timestamp,
	uniqueIndex,
	varchar,
} from "drizzle-orm/pg-core";

const date = (name: string) => timestamp(name, { withTimezone: true });

/** El mini reto de cada día en #chat-programadores. */
export const miniChallenges = pgTable(
	"mini_challenges",
	{
		n: serial("n").primaryKey(),
		/** AAAA-MM-DD en la zona horaria de CONFIG.MINI_CHALLENGES. */
		day: varchar("day", { length: 10 }).notNull(),
		questionId: varchar("question_id", { length: 64 }).notNull(),
		/** null hasta que se publica. */
		messageId: varchar("message_id", { length: 64 }),
		createdAt: date("created_at").defaultNow().notNull(),
	},
	(table) => [uniqueIndex("mini_challenges_day_idx").on(table.day)],
);

/** Una respuesta por persona y reto: la clave impide un segundo intento. */
export const miniChallengeAnswers = pgTable(
	"mini_challenge_answers",
	{
		challenge: integer("challenge").notNull(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		option: integer("option").notNull(),
		correct: boolean("correct").notNull(),
		answeredAt: date("answered_at").defaultNow().notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.challenge, table.userId] }),
		index("mini_challenge_answers_user_idx").on(table.userId),
	],
);
