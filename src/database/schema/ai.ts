import {
	index,
	jsonb,
	pgEnum,
	pgTable,
	serial,
	text,
	timestamp,
	varchar,
} from "drizzle-orm/pg-core";
import type { AiSource, ChatTurn } from "@/core/types";

export const aiHistoryRoleEnum = pgEnum("ai_history_role", ["user", "assistant"]);

export const aiHistory = pgTable(
	"ai_history",
	{
		id: serial("id").primaryKey(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		guildId: varchar("guild_id", { length: 64 }),
		channelId: varchar("channel_id", { length: 64 }),
		role: aiHistoryRoleEnum("role").$type<ChatTurn["role"]>().notNull(),
		content: text("content").notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(table) => [index("ai_history_user_idx").on(table.userId, table.channelId, table.createdAt)],
);

export const aiSources = pgTable("ai_sources", {
	key: varchar("key", { length: 16 }).primaryKey(),
	urls: text("urls").array().notNull(),
	expiresAt: timestamp("expires_at").notNull(),
});

export const aiRecentSources = pgTable("ai_recent_sources", {
	userId: varchar("user_id", { length: 64 }).primaryKey(),
	sources: jsonb("sources").$type<AiSource[]>().notNull(),
	expiresAt: timestamp("expires_at").notNull(),
});

export const aiConversationSummaries = pgTable("ai_conversation_summaries", {
	conversationKey: varchar("conversation_key", { length: 140 }).primaryKey(),
	summary: text("summary").notNull(),
	updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
