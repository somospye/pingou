import { afterEach, describe, expect, test } from "bun:test";
import { DataCipher, decryptText, encryptText, setDataCipher } from "@/core/security/encryption";
import { testCipher } from "../helpers/encryption";

const keyA = Buffer.alloc(32, 1);
const keyB = Buffer.alloc(32, 2);

describe("data encryption", () => {
	afterEach(() => setDataCipher(testCipher));

	test("round trips any text and never repeats a value", () => {
		const cipher = new DataCipher([keyA]);
		for (const text of ["hola", "ñandú 🐧\nsegunda línea", "x".repeat(4000)]) {
			const first = cipher.encrypt(text);
			expect(first).toStartWith(cipher.prefix);
			expect(first).not.toContain(text);
			expect(cipher.encrypt(text)).not.toBe(first);
			expect(cipher.decrypt(first)).toBe(text);
		}
	});

	test("leaves empty and not yet encrypted text as it is", () => {
		const cipher = new DataCipher([keyA]);
		expect(cipher.encrypt("")).toBe("");
		expect(cipher.decrypt("texto de antes")).toBe("texto de antes");
	});

	test("text that looks encrypted is still encrypted", () => {
		const cipher = new DataCipher([keyA]);
		const sneaky = "enc:v1:00000000:AAAA";
		expect(cipher.decrypt(cipher.encrypt(sneaky))).toBe(sneaky);
	});

	test("rejects changed data, other keys and keys of the wrong size", () => {
		const cipher = new DataCipher([keyA]);
		const value = cipher.encrypt("no me toques");
		const at = cipher.prefix.length + 20;
		const changed = `${value.slice(0, at)}${value[at] === "A" ? "B" : "A"}${value.slice(at + 1)}`;
		expect(() => cipher.decrypt(changed)).toThrow();
		expect(() => new DataCipher([keyB]).decrypt(value)).toThrow("otra clave");
		expect(() => new DataCipher([])).toThrow("Falta la clave");
		expect(() => new DataCipher([Buffer.alloc(16)])).toThrow("32 bytes");
	});

	test("an old key still reads but the new one writes", () => {
		const old = new DataCipher([keyA]).encrypt("de antes");
		const rotated = new DataCipher([keyB, keyA]);
		expect(rotated.decrypt(old)).toBe("de antes");
		expect(rotated.encrypt("nuevo")).toStartWith(new DataCipher([keyB]).prefix);
	});

	test("without a key it stores plain text but refuses to read encrypted data", () => {
		const value = encryptText("hola");
		expect(decryptText(value)).toBe("hola");
		setDataCipher(null);
		expect(encryptText("hola")).toBe("hola");
		expect(decryptText("hola")).toBe("hola");
		expect(() => decryptText(value)).toThrow("DATA_ENCRYPTION_KEY");
	});
});
