import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/config";

const pool = new Pool({
	connectionString: env.POSTGRES_URL,
});

export const db = drizzle(pool);

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Hace esperar a otras transacciones con la misma clave hasta que esta termine. */
export const lock = (tx: Transaction, key: string) =>
	tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);

pool.query(`SELECT 1`).catch((err) => {
	console.error("Error connecting to database:", err);
	process.exit(1);
});
