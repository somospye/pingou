import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/config";

const pool = new Pool({
	connectionString: env.POSTGRES_URL,
});

export const db = drizzle(pool);

/** `db` o la transacción en curso, para repositorios que pueden ir dentro de una. */
export type DbExecutor =
	| typeof db
	| Parameters<Parameters<typeof db.transaction>[0]>[0];

pool.query(`SELECT 1`).catch((err) => {
	console.error("Error connecting to database:", err);
	process.exit(1);
});
