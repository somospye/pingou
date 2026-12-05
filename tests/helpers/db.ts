import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { silentLogger } from "@/core/logger";
import type { AppDatabase } from "@/database/client";
import { type QueryFn, runMigrations } from "@/database/migrate";
import * as schema from "@/database/schema";

export interface TestDatabase {
	client: PGlite;
	db: AppDatabase;
	query: QueryFn;
	pool: import("pg").Pool;
	ping(): Promise<void>;
	close(): Promise<void>;
}

export async function createTestDatabase(
	options: { migrate?: boolean } = {},
): Promise<TestDatabase> {
	const client = new PGlite();
	const db = drizzle(client, { schema }) as unknown as AppDatabase;
	const query: QueryFn = async <T>(sql: string, params?: readonly unknown[]) => {
		const result = await client.query(sql, params ? [...params] : undefined);
		return result.rows as T[];
	};
	if (options.migrate !== false) await runMigrations(query, silentLogger);
	return {
		client,
		db,
		query,
		pool: undefined as unknown as import("pg").Pool,
		async ping() {},
		async close() {
			await client.close();
		},
	};
}
