/**
 * Idempotent DDL. Every statement can run against an empty database and
 * against the legacy schema created by `drizzle-kit push`; nothing is dropped
 * or renamed.
 */
export interface Migration {
	readonly id: string;
	readonly statements: readonly string[];
}

export const MIGRATIONS: readonly Migration[] = [
	{
		id: "0001_baseline",
		statements: [
			`DO $$ BEGIN CREATE TYPE mod_action_type AS ENUM ('ban', 'kick', 'mute', 'warn', 'restrict'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
			`DO $$ BEGIN CREATE TYPE ai_history_role AS ENUM ('user', 'assistant'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
			`DO $$ BEGIN CREATE TYPE job_type AS ENUM ('bump_reminder', 'voice_unrestrict', 'mute_expire', 'restrict_expire'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
			`ALTER TYPE job_type ADD VALUE IF NOT EXISTS 'voice_unrestrict'`,
			`ALTER TYPE job_type ADD VALUE IF NOT EXISTS 'mute_expire'`,
			`ALTER TYPE job_type ADD VALUE IF NOT EXISTS 'restrict_expire'`,
			`ALTER TYPE job_type ADD VALUE IF NOT EXISTS 'temp_role_remove'`,

			`CREATE TABLE IF NOT EXISTS users (
				user_id varchar(64) PRIMARY KEY NOT NULL,
				rep integer DEFAULT 0 NOT NULL,
				rep_empleos integer DEFAULT 0 NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS invites (
				code varchar(32) PRIMARY KEY NOT NULL,
				inviter_id varchar(64) NOT NULL,
				guild_id varchar(64) NOT NULL,
				uses integer DEFAULT 0 NOT NULL,
				created_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS invite_joins (
				id serial PRIMARY KEY NOT NULL,
				invite_code varchar(32) NOT NULL,
				inviter_id varchar(64),
				user_id varchar(64) NOT NULL,
				guild_id varchar(64) NOT NULL,
				joined_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS invite_stats (
				inviter_id varchar(64) NOT NULL,
				guild_id varchar(64) NOT NULL,
				total_invites integer DEFAULT 0 NOT NULL,
				current_members integer DEFAULT 0 NOT NULL,
				PRIMARY KEY (inviter_id, guild_id)
			)`,
			`CREATE TABLE IF NOT EXISTS mod_actions (
				id serial PRIMARY KEY NOT NULL,
				type mod_action_type NOT NULL,
				target_user_id varchar(64) NOT NULL,
				moderator_id varchar(64) NOT NULL,
				guild_id varchar(64) NOT NULL,
				reason text NOT NULL,
				duration integer,
				extra text,
				created_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS mod_usage_limits (
				id varchar(255) PRIMARY KEY NOT NULL,
				moderator_id varchar(64) NOT NULL,
				action_type varchar(32) NOT NULL,
				usage_count integer DEFAULT 0 NOT NULL,
				resets_at timestamp NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS rep_history (
				id serial PRIMARY KEY NOT NULL,
				issued_by varchar(64) NOT NULL,
				user_id varchar(64) NOT NULL,
				reason varchar(255) DEFAULT 'ayuda' NOT NULL,
				points integer DEFAULT 1 NOT NULL,
				created_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS pending_rep (
				id varchar(64) PRIMARY KEY NOT NULL,
				giver_id varchar(64) NOT NULL,
				receiver_id varchar(64) NOT NULL,
				original_message_id varchar(64) NOT NULL,
				original_channel_id varchar(64) NOT NULL,
				created_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS ai_history (
				id serial PRIMARY KEY NOT NULL,
				user_id varchar(64) NOT NULL,
				guild_id varchar(64),
				channel_id varchar(64),
				role ai_history_role NOT NULL,
				content text NOT NULL,
				created_at timestamp DEFAULT now() NOT NULL
			)`,
			`ALTER TABLE ai_history ADD COLUMN IF NOT EXISTS guild_id varchar(64)`,
			`ALTER TABLE ai_history ADD COLUMN IF NOT EXISTS channel_id varchar(64)`,
			`CREATE TABLE IF NOT EXISTS ai_sources (
				key varchar(16) PRIMARY KEY NOT NULL,
				urls text[] NOT NULL,
				expires_at timestamp NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS ai_recent_sources (
				user_id varchar(64) PRIMARY KEY NOT NULL,
				sources jsonb NOT NULL,
				expires_at timestamp NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS ad_posts (
				id serial PRIMARY KEY NOT NULL,
				user_id varchar(64) NOT NULL,
				channel_id varchar(64) NOT NULL,
				content_hash varchar(64) NOT NULL,
				normalized_content text NOT NULL,
				created_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS bumps (
				user_id varchar(64) PRIMARY KEY NOT NULL,
				bumps integer DEFAULT 1 NOT NULL,
				updated_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS cooldowns (
				id varchar(255) PRIMARY KEY NOT NULL,
				user_id varchar(64) NOT NULL,
				key varchar(128) NOT NULL,
				expires_at timestamp NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS rate_limit_slots (
				id varchar(200) PRIMARY KEY NOT NULL,
				user_id varchar(64) NOT NULL,
				key varchar(128) NOT NULL,
				slot_index integer NOT NULL,
				expires_at timestamp NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS pending_jobs (
				id varchar(255) PRIMARY KEY NOT NULL,
				user_id varchar(64) NOT NULL,
				title varchar(255) NOT NULL,
				description text NOT NULL,
				requirements text NOT NULL,
				salary varchar(255),
				contact varchar(255) NOT NULL,
				created_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS schedules (
				id varchar(255) PRIMARY KEY NOT NULL,
				user_id varchar(64) NOT NULL,
				job_type job_type NOT NULL,
				expires_at timestamp NOT NULL
			)`,
			`ALTER TABLE schedules ADD COLUMN IF NOT EXISTS payload varchar(2048)`,
			`CREATE TABLE IF NOT EXISTS pending_post_moves (
				thread_id varchar(64) PRIMARY KEY NOT NULL,
				target_forum_id varchar(64) NOT NULL,
				reason varchar(512) NOT NULL,
				initiator_id varchar(64) NOT NULL,
				voter_ids text[] DEFAULT '{}'::text[] NOT NULL,
				created_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS deleted_forum_posts (
				id serial PRIMARY KEY NOT NULL,
				thread_id varchar(64) NOT NULL,
				forum_id varchar(64) NOT NULL,
				author_id varchar(64),
				title varchar(128) NOT NULL,
				deleted_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS censor_words (
				word varchar(128) PRIMARY KEY NOT NULL,
				created_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS starboard_posts (
				original_message_id varchar(64) PRIMARY KEY NOT NULL,
				starboard_message_id varchar(64) NOT NULL,
				channel_id varchar(64) NOT NULL,
				created_at timestamp DEFAULT now() NOT NULL
			)`,

			`CREATE INDEX IF NOT EXISTS cooldowns_expires_idx ON cooldowns (expires_at)`,
			`CREATE INDEX IF NOT EXISTS rate_limit_slots_lookup_idx ON rate_limit_slots (user_id, key)`,
			`CREATE INDEX IF NOT EXISTS rate_limit_slots_expires_idx ON rate_limit_slots (expires_at)`,
			`CREATE INDEX IF NOT EXISTS schedules_expires_idx ON schedules (expires_at)`,
			`CREATE INDEX IF NOT EXISTS rep_history_user_idx ON rep_history (user_id, created_at)`,
			`CREATE INDEX IF NOT EXISTS pending_rep_message_idx ON pending_rep (original_message_id)`,
			`CREATE INDEX IF NOT EXISTS ai_history_user_idx ON ai_history (user_id, channel_id, created_at)`,
			`CREATE INDEX IF NOT EXISTS ad_posts_user_channel_idx ON ad_posts (user_id, channel_id, created_at)`,
			`CREATE INDEX IF NOT EXISTS invite_joins_user_idx ON invite_joins (user_id, guild_id, joined_at)`,
			`CREATE INDEX IF NOT EXISTS invite_joins_inviter_idx ON invite_joins (inviter_id, guild_id)`,
		],
	},
	{
		id: "0002_challenge_reps",
		statements: [
			`CREATE TABLE IF NOT EXISTS challenge_reps (
				id serial PRIMARY KEY NOT NULL,
				thread_id varchar(64) NOT NULL,
				user_id varchar(64) NOT NULL,
				points integer NOT NULL,
				given_by varchar(64) NOT NULL,
				created_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS challenge_reps_thread_idx ON challenge_reps (thread_id)`,
			`CREATE INDEX IF NOT EXISTS rep_history_issuer_idx ON rep_history (issued_by, created_at)`,
		],
	},
	{
		id: "0003_suggestions",
		statements: [
			`CREATE TABLE IF NOT EXISTS suggestions (
				message_id varchar(64) PRIMARY KEY NOT NULL,
				channel_id varchar(64) NOT NULL,
				user_id varchar(64) NOT NULL,
				content text NOT NULL,
				created_at timestamp DEFAULT now() NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS suggestions_user_idx ON suggestions (user_id, created_at)`,
		],
	},
	{
		id: "0004_ad_posts_hashes",
		statements: [
			// ad_posts pasó de guardar el texto normalizado a guardar hashes de las
			// palabras. Las filas viejas tienen texto: es un caché de 7 días, se borra.
			`DELETE FROM ad_posts`,
		],
	},
];
