import type { Logger } from "@/core/logger";
import { MIGRATIONS } from "./migrations";

export type QueryFn = <T = Record<string, unknown>>(
	sql: string,
	params?: readonly unknown[],
) => Promise<T[]>;

const TRACKING_TABLE = `CREATE TABLE IF NOT EXISTS __pingou_migrations (
	id varchar(128) PRIMARY KEY NOT NULL,
	applied_at timestamp DEFAULT now() NOT NULL
)`;

export interface MigrationResult {
	applied: string[];
	skipped: string[];
}

export async function runMigrations(query: QueryFn, logger?: Logger): Promise<MigrationResult> {
	await query(TRACKING_TABLE);
	const rows = await query<{ id: string }>("SELECT id FROM __pingou_migrations");
	const appliedIds = new Set(rows.map((row) => row.id));
	const applied: string[] = [];
	const skipped: string[] = [];

	for (const migration of MIGRATIONS) {
		if (appliedIds.has(migration.id)) {
			skipped.push(migration.id);
			continue;
		}
		for (const statement of migration.statements) {
			try {
				await query(statement);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				logger?.error({ migration: migration.id, statement }, "migration statement failed");
				throw new Error(`Migration ${migration.id} failed: ${message}`, { cause: error });
			}
		}
		await query("INSERT INTO __pingou_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING", [
			migration.id,
		]);
		applied.push(migration.id);
	}

	return { applied, skipped };
}

if (import.meta.main) {
	const { createDatabase } = await import("./client");
	const { createLogger } = await import("@/core/logger");

	const postgresUrl = process.env["POSTGRES_URL"];
	if (!postgresUrl) throw new Error("Missing env variable: POSTGRES_URL");
	const logger = createLogger({
		NODE_ENV: process.env["NODE_ENV"] === "production" ? "production" : "development",
		LOG_LEVEL: "info",
	});
	const database = createDatabase(postgresUrl);
	try {
		await database.ping();
		const result = await runMigrations(async <T>(sql: string, params?: readonly unknown[]) => {
			const response = await database.pool.query(sql, params ? [...params] : undefined);
			return response.rows as T[];
		}, logger);
		logger.info(result, "migrations finished");
	} finally {
		await database.close();
	}
}
