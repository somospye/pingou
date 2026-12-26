import { DataCipher } from "@/core/security/encryption";

/** Clave de las pruebas: no protege nada, solo hace que el cifrado esté puesto. */
export const testKey = Buffer.alloc(32, 7);
export const testCipher = new DataCipher([testKey]);
