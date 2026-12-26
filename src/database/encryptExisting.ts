import { is } from "drizzle-orm";
import { getTableConfig, PgCustomColumn, PgTable } from "drizzle-orm/pg-core";
import type { Logger } from "@/core/logger";
import { DataCipher, setDataCipher } from "@/core/security/encryption";
import type { QueryFn } from "./migrate";
import * as schema from "./schema";

const BATCH = 500;
/** `serial` solo existe al crear la tabla: para comparar, es un entero. */
const KEY_TYPES: Record<string, string> = { serial: "integer", bigserial: "bigint" };

export interface EncryptedTable {
	table: string;
	key: string;
	keyType: string;
	columns: string[];
}

/** Las tablas con columnas `encryptedText`, sacadas del esquema para no olvidar ninguna. */
export function encryptedTables(): EncryptedTable[] {
	const found: EncryptedTable[] = [];
	for (const table of Object.values(schema)) {
		if (!is(table, PgTable)) continue;
		const config = getTableConfig(table);
		const columns = config.columns.filter((c) => is(c, PgCustomColumn)).map((c) => c.name);
		if (!columns.length) continue;
		const key = config.columns.find((c) => c.primary);
		if (!key) throw new Error(`${config.name} necesita una clave primaria para cifrarse`);
		const keyType = KEY_TYPES[key.getSQLType()] ?? key.getSQLType();
		found.push({ table: config.name, key: key.name, keyType, columns });
	}
	return found;
}

/**
 * Cifra lo que se guardó antes de activar el cifrado y vuelve a cifrar lo que
 * usa una clave vieja. Se puede cortar a la mitad y repetir. Si hay datos de
 * una clave que no está configurada, falla: es mejor no arrancar que perderlos.
 */
export async function encryptExisting(query: QueryFn, cipher: DataCipher): Promise<number> {
	let total = 0;
	for (const { table, key, keyType, columns } of encryptedTables()) {
		const names = columns.map((c) => `"${c}"`).join(", ");
		const pending = columns.map((c) => `("${c}" <> '' AND "${c}" NOT LIKE $1)`).join(" OR ");
		const select = `SELECT "${key}" AS row_key, ${names} FROM "${table}" WHERE ${pending} LIMIT ${BATCH}`;
		// Toda la tanda en una consulta: fila por fila, cada una espera al disco
		const changes = columns.map((c) => `"${c}" = v."${c}"`).join(", ");
		const lists = columns.map((_, i) => `$${i + 2}::text[]`).join(", ");
		const update = `UPDATE "${table}" AS t SET ${changes} FROM unnest($1::text[], ${lists}) AS v(row_key, ${names}) WHERE t."${key}" = v.row_key::${keyType}`;
		let found = BATCH;
		while (found === BATCH) {
			const rows = await query<Record<string, string | number | null>>(select, [
				`${cipher.prefix}%`,
			]);
			found = rows.length;
			if (!found) break;
			const values = columns.map((c) =>
				rows.map((row) => {
					const value = row[c];
					return typeof value === "string" ? cipher.encrypt(cipher.decrypt(value)) : null;
				}),
			);
			await query(update, [rows.map((row) => String(row["row_key"])), ...values]);
			total += found;
		}
	}
	return total;
}

/** Activa el cifrado al arrancar, después de las migraciones. */
export async function enableEncryption(
	keys: readonly Buffer[],
	query: QueryFn,
	logger: Logger,
): Promise<void> {
	if (!keys.length) {
		setDataCipher(null);
		logger.warn("DATA_ENCRYPTION_KEY missing: user text is stored without encryption");
		return;
	}
	const cipher = new DataCipher(keys);
	setDataCipher(cipher);
	const rows = await encryptExisting(query, cipher);
	logger.info({ rows }, "database encryption ready");
}
