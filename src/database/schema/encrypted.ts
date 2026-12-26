import { customType } from "drizzle-orm/pg-core";
import { decryptText, encryptText } from "@/core/security/encryption";

/**
 * Texto que escribe la gente: en la base queda cifrado y en el código se usa
 * como un `text` normal. Cada valor se cifra distinto aunque el texto sea el
 * mismo, así que en SQL no se puede buscar, comparar ni agrupar por él.
 */
export const encryptedText = customType<{ data: string; driverData: string }>({
	dataType: () => "text",
	toDriver: encryptText,
	fromDriver: decryptText,
});
