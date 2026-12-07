import { createLogger, type Logger } from "@/core/logger";
import { createDatabase } from "./client";
import { runMigrations } from "./migrate";

export interface MigrateDependencies {
	createDatabase?: typeof createDatabase;
	createLogger?: (env: { NODE_ENV: "production" | "development"; LOG_LEVEL: "info" }) => Logger;
}

/**
 * Entry point for `bun run db:migrate`. It only reads POSTGRES_URL, so it can
 * run without a bot token or the rest of the application environment.
 */
export async function migrateFromEnv(
	env: NodeJS.ProcessEnv = process.env,
	deps: MigrateDependencies = {},
): Promise<void> {
	const postgresUrl = env["POSTGRES_URL"];
	if (!postgresUrl) throw new Error("Missing env variable: POSTGRES_URL");

	const makeLogger = deps.createLogger ?? createLogger;
	const logger = makeLogger({
		NODE_ENV: env["NODE_ENV"] === "production" ? "production" : "development",
		LOG_LEVEL: "info",
	});
	const database = (deps.createDatabase ?? createDatabase)(postgresUrl);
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

if (import.meta.main) {
	await migrateFromEnv().catch((error) => {
		process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
		process.exit(1);
	});
}
