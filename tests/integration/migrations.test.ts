import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { silentLogger } from "@/core/logger";
import { runMigrations } from "@/database/migrate";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

describe("migrations", () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase({ migrate: false });
	});

	afterAll(async () => {
		await database.close();
	});

	test("applies the baseline once", async () => {
		const result = await runMigrations(database.query, silentLogger);
		expect(result.applied).toContain("0001_baseline");
		const tables = await database.query<{ table_name: string }>(
			"SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
		);
		const names = tables.map((row) => row.table_name);
		expect(names).toContain("users");
		expect(names).toContain("ai_history");
		expect(names).toContain("rate_limit_slots");
		expect(names).toContain("starboard_posts");
	});

	test("0004 removes legacy plain-text ad posts", async () => {
		const legacy = await createTestDatabase({ migrate: false });
		try {
			await legacy.query(
				`CREATE TABLE ad_posts (id serial PRIMARY KEY, user_id varchar(64) NOT NULL, channel_id varchar(64) NOT NULL, content_hash varchar(64) NOT NULL, normalized_content text NOT NULL, created_at timestamp DEFAULT now() NOT NULL)`,
			);
			await legacy.query(
				`INSERT INTO ad_posts (user_id, channel_id, content_hash, normalized_content) VALUES ('1', 'c', 'h', 'vendo laptop gamer')`,
			);
			const result = await runMigrations(legacy.query, silentLogger);
			expect(result.applied).toContain("0004_ad_posts_hashes");
			expect(await legacy.query("SELECT * FROM ad_posts")).toEqual([]);
		} finally {
			await legacy.close();
		}
	});

	test("is idempotent", async () => {
		const result = await runMigrations(database.query, silentLogger);
		expect(result.applied).toEqual([]);
		expect(result.skipped).toContain("0001_baseline");
	});

	test("applies over a legacy schema without dropping data", async () => {
		const legacy = await createTestDatabase({ migrate: false });
		try {
			await legacy.query(
				`CREATE TYPE mod_action_type AS ENUM ('ban','kick','mute','warn','restrict')`,
			);
			await legacy.query(`CREATE TYPE ai_history_role AS ENUM ('user','assistant')`);
			await legacy.query(`CREATE TYPE job_type AS ENUM ('bump_reminder')`);
			await legacy.query(
				`CREATE TABLE schedules (id varchar(255) PRIMARY KEY, user_id varchar(64) NOT NULL, job_type job_type NOT NULL, expires_at timestamp NOT NULL)`,
			);
			await legacy.query(
				`INSERT INTO schedules (id, user_id, job_type, expires_at) VALUES ('bump_reminder:1', '1', 'bump_reminder', now())`,
			);
			await legacy.query(
				`CREATE TABLE ai_history (id serial PRIMARY KEY, user_id varchar(64) NOT NULL, role ai_history_role NOT NULL, content text NOT NULL, created_at timestamp DEFAULT now() NOT NULL)`,
			);
			await legacy.query(
				`INSERT INTO ai_history (user_id, role, content) VALUES ('1', 'user', 'hola')`,
			);

			const result = await runMigrations(legacy.query, silentLogger);
			expect(result.applied).toContain("0001_baseline");

			const columns = await legacy.query<{ column_name: string }>(
				"SELECT column_name FROM information_schema.columns WHERE table_name = 'ai_history'",
			);
			expect(columns.map((row) => row.column_name)).toContain("channel_id");
			const rows = await legacy.query<{ user_id: string }>("SELECT user_id FROM schedules");
			expect(rows[0]?.user_id).toBe("1");
			// Las charlas de la IA anterior sí se borran: nada las usa
			expect(await legacy.query("SELECT * FROM ai_history")).toEqual([]);
			const enumValues = await legacy.query<{ enumlabel: string }>(
				"SELECT enumlabel FROM pg_enum JOIN pg_type ON pg_enum.enumtypid = pg_type.oid WHERE pg_type.typname = 'job_type'",
			);
			expect(enumValues.map((row) => row.enumlabel)).toContain("voice_unrestrict");
		} finally {
			await legacy.close();
		}
	});
});
