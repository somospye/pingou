import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const VERSION = "enc:v1:";
const TOKEN = /^enc:v1:([0-9a-f]{8}):([A-Za-z0-9_-]+)$/;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Reconoce la clave sin revelarla: sirve para saber con cuál se cifró cada valor. */
function keyId(key: Buffer): string {
	return createHash("sha256").update("pingou-data-key").update(key).digest("hex").slice(0, 8);
}

/**
 * Cifra el texto que se guarda en la base con AES-256-GCM. La primera clave
 * cifra; las demás solo leen lo que se guardó antes de cambiarla.
 */
export class DataCipher {
	private readonly keys = new Map<string, Buffer>();
	private readonly current: { id: string; key: Buffer };

	constructor(keys: readonly Buffer[]) {
		const [first] = keys;
		if (!first) throw new Error("Falta la clave de cifrado");
		for (const key of keys) {
			if (key.length !== KEY_BYTES) throw new Error("La clave de cifrado debe tener 32 bytes");
			this.keys.set(keyId(key), key);
		}
		this.current = { id: keyId(first), key: first };
	}

	/** Con esto empieza todo lo cifrado con la clave actual. */
	get prefix(): string {
		return `${VERSION}${this.current.id}:`;
	}

	encrypt(text: string): string {
		// Vacío no dice nada y así se puede seguir comparando con '' en SQL
		if (!text) return text;
		const iv = randomBytes(IV_BYTES);
		const cipher = createCipheriv("aes-256-gcm", this.current.key, iv);
		const data = Buffer.concat([
			iv,
			cipher.update(text, "utf8"),
			cipher.final(),
			cipher.getAuthTag(),
		]);
		return `${this.prefix}${data.toString("base64url")}`;
	}

	/** Lo que no está cifrado (guardado antes de activar esto) vuelve igual. */
	decrypt(value: string): string {
		const [, id, body] = value.match(TOKEN) ?? [];
		if (!id || !body) return value;
		const key = this.keys.get(id);
		if (!key) throw new Error(`Hay datos cifrados con otra clave (${id}) que no está configurada`);
		const data = Buffer.from(body, "base64url");
		const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, IV_BYTES), {
			authTagLength: TAG_BYTES,
		});
		decipher.setAuthTag(data.subarray(-TAG_BYTES));
		return Buffer.concat([
			decipher.update(data.subarray(IV_BYTES, -TAG_BYTES)),
			decipher.final(),
		]).toString("utf8");
	}
}

// Las columnas se definen al importar el esquema, antes de leer la configuración:
// por eso el cifrador activo vive aquí y se pone al arrancar.
let active: DataCipher | null = null;

export function setDataCipher(cipher: DataCipher | null): void {
	active = cipher;
}

export function encryptText(text: string): string {
	return active ? active.encrypt(text) : text;
}

export function decryptText(value: string): string {
	if (active) return active.decrypt(value);
	if (TOKEN.test(value)) throw new Error("Hay datos cifrados y falta DATA_ENCRYPTION_KEY");
	return value;
}
