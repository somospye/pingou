import { index, integer, pgTable, primaryKey, timestamp, varchar } from "drizzle-orm/pg-core";
import type { JobType } from "@/core/types";

export const users = pgTable("users", {
	userId: varchar("user_id", { length: 64 }).primaryKey().notNull(),
	rep: integer("rep").default(0).notNull(),
	repEmpleos: integer("rep_empleos").default(0).notNull(),
});

export const cooldowns = pgTable(
	"cooldowns",
	{
		id: varchar("id", { length: 255 }).primaryKey(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		key: varchar("key", { length: 128 }).notNull(),
		expiresAt: timestamp("expires_at").notNull(),
	},
	(table) => [index("cooldowns_expires_idx").on(table.expiresAt)],
);

/**
 * Atomic rate-limit slots: one row per (user, key, slot). Claiming a slot is a
 * single INSERT ... ON CONFLICT ... WHERE expires_at <= now(), so concurrent
 * requests cannot both take the same slot.
 */
export const rateLimitSlots = pgTable(
	"rate_limit_slots",
	{
		id: varchar("id", { length: 200 }).primaryKey(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		key: varchar("key", { length: 128 }).notNull(),
		slotIndex: integer("slot_index").notNull(),
		expiresAt: timestamp("expires_at").notNull(),
	},
	(table) => [
		index("rate_limit_slots_lookup_idx").on(table.userId, table.key),
		index("rate_limit_slots_expires_idx").on(table.expiresAt),
	],
);

export const schedules = pgTable(
	"schedules",
	{
		id: varchar("id", { length: 255 }).primaryKey(),
		userId: varchar("user_id", { length: 64 }).notNull(),
		jobType: varchar("job_type", { length: 32 }).$type<JobType>().notNull(),
		payload: varchar("payload", { length: 2048 }),
		expiresAt: timestamp("expires_at").notNull(),
	},
	(table) => [index("schedules_expires_idx").on(table.expiresAt)],
);

export const inviteStats = pgTable(
	"invite_stats",
	{
		inviterId: varchar("inviter_id", { length: 64 }).notNull(),
		guildId: varchar("guild_id", { length: 64 }).notNull(),
		totalInvites: integer("total_invites").default(0).notNull(),
		currentMembers: integer("current_members").default(0).notNull(),
	},
	(table) => [primaryKey({ columns: [table.inviterId, table.guildId] })],
);
