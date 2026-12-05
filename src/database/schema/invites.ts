import { index, integer, pgTable, serial, timestamp, varchar } from "drizzle-orm/pg-core";

export const invites = pgTable("invites", {
	code: varchar("code", { length: 32 }).primaryKey(),
	inviterId: varchar("inviter_id", { length: 64 }).notNull(),
	guildId: varchar("guild_id", { length: 64 }).notNull(),
	uses: integer("uses").default(0).notNull(),
	createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const inviteJoins = pgTable(
	"invite_joins",
	{
		id: serial("id").primaryKey(),
		inviteCode: varchar("invite_code", { length: 32 }).notNull(),
		inviterId: varchar("inviter_id", { length: 64 }),
		userId: varchar("user_id", { length: 64 }).notNull(),
		guildId: varchar("guild_id", { length: 64 }).notNull(),
		joinedAt: timestamp("joined_at").defaultNow().notNull(),
	},
	(table) => [
		index("invite_joins_user_idx").on(table.userId, table.guildId, table.joinedAt),
		index("invite_joins_inviter_idx").on(table.inviterId, table.guildId),
	],
);
