import { describe, expect, test } from "bun:test";
import { silentLogger } from "@/core/logger";
import { migrateFromEnv } from "@/database/migrateCli";
import { createTestDatabase } from "../helpers/db";

describe("migrate CLI", () => {
	test("requires POSTGRES_URL", async () => {
		await expect(migrateFromEnv({})).rejects.toThrow("POSTGRES_URL");
	});

	test("runs migrations against the injected database", async () => {
		const database = await createTestDatabase({ migrate: false });
		try {
			await migrateFromEnv(
				{ POSTGRES_URL: "postgres://injected", NODE_ENV: "production" },
				{
					createLogger: () => silentLogger,
					createDatabase: () => ({
						db: database.db,
						pool: {
							query: async (sql: string, params?: unknown[]) => {
								const result = await database.client.query(sql, params as never);
								return { rows: result.rows };
							},
						} as never,
						ping: async () => {},
						close: async () => {},
					}),
				},
			);
			const rows = await database.query<{ id: string }>("SELECT id FROM __pingou_migrations");
			expect(rows.map((row) => row.id)).toContain("0001_baseline");
		} finally {
			await database.close();
		}
	});
});
