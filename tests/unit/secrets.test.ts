import { describe, expect, test } from "bun:test";
import {
	findSecrets,
	looksLikePlaceholder,
	maskSecret,
	shannonEntropy,
} from "@/core/security/secrets";
import { fakeSecrets, rand } from "../helpers/secrets";

describe("secret detection", () => {
	for (const [label, make] of Object.entries(fakeSecrets)) {
		test(`finds a ${label}`, () => {
			const found = findSecrets(`mira mi config: ${make()} y ya`);
			expect(found.map((match) => match.kind.label)).toContain(label);
		});
	}

	test("finds secrets inside markdown code blocks and .env files", () => {
		const env = [
			"```env",
			`DISCORD_TOKEN=${fakeSecrets["Token de bot de Discord"]?.()}`,
			`DATABASE_URL=postgres://pingou:${rand(20)}@db.example.net:5432/pingou`,
			`STRIPE_SECRET=${rand(32)}`,
			"PORT=4444",
			"```",
		].join("\n");
		const labels = findSecrets(env).map((match) => match.kind.label);
		expect(labels).toEqual([
			"Token de bot de Discord",
			"Contraseña de base de datos",
			"Variable secreta",
		]);
	});

	test("finds secrets in JSON, YAML and Authorization headers", () => {
		const text = [
			`{ "apiKey": "${rand(32)}" }`,
			`password: ${rand(24)}`,
			`Authorization: Bearer ${rand(40)}`,
			"-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\n-----END OPENSSH PRIVATE KEY-----",
		].join("\n");
		const labels = findSecrets(text).map((match) => match.kind.label);
		expect(labels).toEqual([
			"Secreto en JSON",
			"Variable secreta",
			"Token de autorización",
			"Clave privada",
		]);
	});

	test("ignores placeholders, examples and normal text", () => {
		const text = [
			`GITHUB_TOKEN=${["gh", "p_"].join("")}${"x".repeat(36)}`,
			`OPENAI_API_KEY=${["sk-", "proj-"].join("")}your_api_key_here_${"a".repeat(30)}`,
			`${["AK", "IA"].join("")}IOSFODNN7EXAMPLE`,
			"API_KEY=tu_api_key_aqui_1234567",
			"password: changeme123456789",
			"Authorization: Bearer <tu-token-aqui-1234567890>",
			'{ "token": "abcdefghijklmnopqrstuvwxyz" }',
			"Instalé node con nvm y uso postgres://localhost:5432/app sin contraseña",
			"https://github.com/somospye/pingou/pull/73",
		].join("\n");
		expect(findSecrets(text)).toEqual([]);
	});

	test("prefixed tokens count even when cut short or typed by hand", () => {
		const typed = `${["gh", "p_"].join("")}GFXDHFISJEOWIJFSHUSDHUFSDFSD`;
		expect(findSecrets(`mi token es ${typed}`).map((match) => match.kind.label)).toEqual([
			"Token de GitHub",
		]);
		expect(findSecrets(`${["gh", "p_"].join("")}corto`)).toEqual([]);
		expect(findSecrets("uso hf_hub_download para bajar el modelo")).toEqual([]);
	});

	test("each region counts once", () => {
		const token = fakeSecrets["Token de bot de Discord"]?.() ?? "";
		const found = findSecrets(`DISCORD_TOKEN=${token}`);
		expect(found).toHaveLength(1);
		expect(found[0]?.kind.label).toBe("Token de bot de Discord");
	});

	test("masking never reveals the value", () => {
		const token = fakeSecrets["Token de GitHub"]?.() ?? "";
		const text = `usa ${token} para el deploy`;
		const found = findSecrets(text);
		expect(found[0]?.masked).toBe(`${token.slice(0, 4)}…${token.slice(-4)}`);
		expect(maskSecret("corto")).toBe("…");
	});

	test("entropy and placeholder helpers", () => {
		expect(shannonEntropy("")).toBe(0);
		expect(shannonEntropy("aaaaaaaa")).toBe(0);
		expect(shannonEntropy(rand(40))).toBeGreaterThan(4);
		expect(looksLikePlaceholder(`$${"{API_KEY}"}`)).toBe(true);
		expect(looksLikePlaceholder("1234567890abcdef1234567890abcdef")).toBe(true);
		expect(looksLikePlaceholder(rand(40))).toBe(false);
	});
});
