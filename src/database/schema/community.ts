import { index, integer, pgTable, serial, text, timestamp, varchar } from "drizzle-orm/pg-core";

export const adPosts = pgTable(
	"ad_posts",
	{
		id: serial("id").primaryKey(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		channelId: varchar("channel_id", { length: 64 }).notNull(),
		contentHash: varchar("content_hash", { length: 64 }).notNull(),
		// Hashes con clave de cada palabra de la publicación, separados por
		// espacios; nunca el texto. La columna conserva su nombre heredado.
		wordHashes: text("normalized_content").notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(table) => [
		index("ad_posts_user_channel_idx").on(table.userId, table.channelId, table.createdAt),
	],
);

export const bumps = pgTable("bumps", {
	userId: varchar("user_id", { length: 64 }).primaryKey().notNull(),
	bumps: integer("bumps").default(1).notNull(),
	updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const pendingJobs = pgTable("pending_jobs", {
	id: varchar("id", { length: 255 }).primaryKey(),
	userId: varchar("user_id", { length: 64 }).notNull(),
	title: varchar("title", { length: 255 }).notNull(),
	description: text("description").notNull(),
	requirements: text("requirements").notNull(),
	salary: varchar("salary", { length: 255 }),
	contact: varchar("contact", { length: 255 }).notNull(),
	createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const pendingPostMoves = pgTable("pending_post_moves", {
	threadId: varchar("thread_id", { length: 64 }).primaryKey().notNull(),
	targetForumId: varchar("target_forum_id", { length: 64 }).notNull(),
	reason: varchar("reason", { length: 512 }).notNull(),
	initiatorId: varchar("initiator_id", { length: 64 }).notNull(),
	voterIds: text("voter_ids").array().notNull(),
	createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const deletedForumPosts = pgTable("deleted_forum_posts", {
	id: serial("id").primaryKey(),
	threadId: varchar("thread_id", { length: 64 }).notNull(),
	forumId: varchar("forum_id", { length: 64 }).notNull(),
	authorId: varchar("author_id", { length: 64 }),
	title: varchar("title", { length: 128 }).notNull(),
	deletedAt: timestamp("deleted_at").defaultNow().notNull(),
});

export const censorWords = pgTable("censor_words", {
	word: varchar("word", { length: 128 }).primaryKey(),
	createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const starboardPosts = pgTable("starboard_posts", {
	originalMessageId: varchar("original_message_id", { length: 64 }).primaryKey(),
	starboardMessageId: varchar("starboard_message_id", { length: 64 }).notNull(),
	channelId: varchar("channel_id", { length: 64 }).notNull(),
	createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * Sugerencias enviadas con /sugerir, para que cada autor pueda borrar las
 * suyas con /eliminar-sugerencia. El id es el del mensaje en el canal.
 */
export const suggestions = pgTable(
	"suggestions",
	{
		messageId: varchar("message_id", { length: 64 }).primaryKey(),
		channelId: varchar("channel_id", { length: 64 }).notNull(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		content: text("content").notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(table) => [index("suggestions_user_idx").on(table.userId, table.createdAt)],
);
