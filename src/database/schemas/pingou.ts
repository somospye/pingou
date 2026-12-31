import {
	bigserial,
	boolean,
	doublePrecision,
	index,
	integer,
	pgTable,
	primaryKey,
	serial,
	text,
	timestamp,
	uniqueIndex,
	varchar,
} from "drizzle-orm/pg-core";

const date = (name: string) => timestamp(name, { withTimezone: true });

/**
 * Charlas con la IA: los mensajes que mencionan a Pingou o le responden, y lo
 * que él contesta. Se borran pasados CONFIG.AI.HISTORY.MAX_AGE_DAYS.
 */
export const pingouMessages = pgTable(
	"pingou_messages",
	{
		n: bigserial("n", { mode: "number" }).primaryKey(),
		/** Id del mensaje en Discord. */
		id: varchar("id", { length: 64 }).notNull(),
		channelId: varchar("channel_id", { length: 64 }).notNull(),
		channelName: text("channel_name").notNull(),
		/** Con quién era la charla: en los mensajes del bot, a quién le contestaba. */
		userId: varchar("user_id", { length: 64 }).notNull(),
		authorName: text("author_name").notNull(),
		isBot: boolean("is_bot").default(false).notNull(),
		content: text("content").notNull(),
		replyTo: varchar("reply_to", { length: 64 }),
		/** De un DM o un canal interno: no se usa fuera de ese canal. */
		isPrivate: boolean("is_private").default(false).notNull(),
		createdAt: date("created_at").notNull(),
	},
	(table) => [
		uniqueIndex("pingou_messages_id_idx").on(table.id),
		index("pingou_messages_channel_idx").on(table.channelId, table.n),
		index("pingou_messages_user_idx").on(table.userId),
		index("pingou_messages_created_idx").on(table.createdAt),
	],
);

/** Memoria: "user" sobre una persona, "self" sobre sí mismo, "server" datos del staff. */
export const pingouNotes = pgTable(
	"pingou_notes",
	{
		id: serial("id").primaryKey(),
		kind: varchar("kind", { length: 16 })
			.$type<"user" | "self" | "server">()
			.notNull(),
		/** De quién es la nota, o quién hizo que se guardara. */
		userId: varchar("user_id", { length: 64 }).notNull(),
		userName: text("user_name").notNull(),
		text: text("text").notNull(),
		/** La contó en un DM o un canal interno: solo se usa en su DM. */
		isPrivate: boolean("is_private").default(false).notNull(),
		createdAt: date("created_at").notNull(),
	},
	(table) => [index("pingou_notes_user_idx").on(table.kind, table.userId)],
);

export const pingouReminders = pgTable(
	"pingou_reminders",
	{
		id: serial("id").primaryKey(),
		channelId: varchar("channel_id", { length: 64 }).notNull(),
		channelName: text("channel_name").notNull(),
		isPrivate: boolean("is_private").default(false).notNull(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		text: text("text").notNull(),
		dueAt: date("due_at").notNull(),
	},
	(table) => [index("pingou_reminders_due_idx").on(table.dueAt)],
);

const usageColumns = () => ({
	calls: integer("calls").default(0).notNull(),
	tokensIn: integer("tokens_in").default(0).notNull(),
	tokensOut: integer("tokens_out").default(0).notNull(),
	/** En dólares, según OpenRouter. */
	cost: doublePrecision("cost").default(0).notNull(),
});

/** Uso del modelo por día, para el límite diario y para ver cuánto cuesta. */
export const pingouUsage = pgTable("pingou_usage", {
	day: varchar("day", { length: 10 }).primaryKey(),
	...usageColumns(),
});

/**
 * Lo mismo por persona, para saber quién gasta más. Solo números; se borra
 * pasados CONFIG.AI.USER_USAGE_DAYS.
 */
export const pingouUserUsage = pgTable(
	"pingou_user_usage",
	{
		day: varchar("day", { length: 10 }).notNull(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		...usageColumns(),
	},
	(table) => [primaryKey({ columns: [table.day, table.userId] })],
);
