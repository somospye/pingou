import { describe, expect, test } from "bun:test";
import { containsSecret, redactSecrets } from "@/core/security/redact";

const CASES: Array<[string, string]> = [
	["openai", "clave sk-proj-abcdefghijklmnopqrstuvwxyz123456"],
	["anthropic", "sk-ant-api03-abcdefghijklmnopqrstuvwxyz"],
	["github", "ghp_abcdefghijklmnopqrstuvwxyz1234567890"],
	["aws", "AKIAIOSFODNN7EXAMPLE"],
	["google", "AIzaSyA1234567890abcdefghijklmnopqrstuv"],
	["discord", "MTAwMDAwMDAwMDAwMDAwMDAwMA.GaBcDe.abcdefghijklmnopqrstuvwxyz12345"],
	["jwt", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnopqrstuvwxyz"],
	["database", "postgres://user:supersecret@db.example.com:5432/app"],
	["bearer", "Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456"],
	["assigned", 'api_key = "abcdefghijklmnop"'],
	["private", "-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----"],
];

describe("secret redaction", () => {
	for (const [name, input] of CASES) {
		test(`redacts ${name}`, () => {
			const result = redactSecrets(input);
			expect(result.redacted).toBe(true);
			expect(result.text).toContain("[CLAVE REDACTADA]");
			expect(result.text).not.toContain("supersecret");
			expect(containsSecret(result.text)).toBe(false);
		});
	}

	test("leaves normal text untouched", () => {
		const result = redactSecrets("Hola, ¿cómo instalo Node con nvm?");
		expect(result.redacted).toBe(false);
		expect(result.text).toBe("Hola, ¿cómo instalo Node con nvm?");
	});

	test("is idempotent", () => {
		const once = redactSecrets("token = abcdefghijklmnop").text;
		const twice = redactSecrets(once).text;
		expect(twice).toBe(once);
	});
});
