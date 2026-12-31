import {
	index,
	pgEnum,
	pgTable,
	serial,
	text,
	timestamp,
	varchar,
} from "drizzle-orm/pg-core";

export const aiHistoryRoleEnum = pgEnum("ai_history_role", [
	"user",
	"assistant",
]);

// Historial de la IA anterior. Ya no se escribe: la IA nueva usa las tablas de
// `pingou.ts`. Se puede borrar cuando quede vacía (ver aiHistoryRepository).
export const aiHistory = pgTable(
	"ai_history",
	{
		id: serial("id").primaryKey(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		role: aiHistoryRoleEnum("role").notNull(),
		content: text("content").notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(table) => [index("ai_history_user_idx").on(table.userId, table.createdAt)],
);
