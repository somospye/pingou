import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import * as schema from "./schema";

export type AppDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DatabaseHandle {
	readonly db: AppDatabase;
	readonly pool: Pool;
	ping(): Promise<void>;
	close(): Promise<void>;
}

export function createDatabase(connectionString: string): DatabaseHandle {
	const pool = new Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
	const db = drizzle(pool, { schema }) as unknown as AppDatabase;
	return {
		db,
		pool,
		async ping() {
			await pool.query("SELECT 1");
		},
		async close() {
			await pool.end();
		},
	};
}
