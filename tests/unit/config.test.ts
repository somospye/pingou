import { describe, expect, test } from "bun:test";
import { botConfig } from "@/config/bot";
import { CONFIG, validateConfig } from "@/config/constants";
import { parseEnv } from "@/config/env";

describe("config", () => {
	test("accepts the bundled Discord IDs", () => {
		expect(validateConfig(CONFIG)).toEqual([]);
	});

	test("parses environment with defaults", () => {
		const env = parseEnv({ BOT_TOKEN: "token", POSTGRES_URL: "postgres://db" });
		expect(env.NODE_ENV).toBe("development");
		expect(env.PORT).toBe(4444);
		expect(env.AI_BASE_URL).toBe("https://openrouter.ai/api/v1");
		expect(env.AI_MODEL).toBe("z-ai/glm-5.3-flash");
		// Con un solo proveedor, si deja de servir el modelo la IA no responde
		expect(env.AI_TEXT_PROVIDERS.length).toBeGreaterThan(1);
		expect(env.AI_VISION_PROVIDERS.length).toBeGreaterThan(1);
		expect(env.AI_FORUM_REPLY_MIN).toBe(15);
		expect(env.AI_AWAY_BREAKS).toBe(true);
		expect(env.RUN_MIGRATIONS).toBe(false);
	});

	test("parses booleans and comma separated model lists", () => {
		const env = parseEnv({
			BOT_TOKEN: "token",
			POSTGRES_URL: "postgres://db",
			RUN_MIGRATIONS: "true",
			AI_TEXT_PROVIDERS: "a, b,,",
			AI_AWAY_BREAKS: "0",
		});
		expect(env.RUN_MIGRATIONS).toBe(true);
		expect(env.AI_TEXT_PROVIDERS).toEqual(["a", "b"]);
		expect(env.AI_AWAY_BREAKS).toBe(false);
	});

	test("requires a valid encryption key in production", () => {
		const base = { BOT_TOKEN: "token", POSTGRES_URL: "postgres://db" };
		const key = Buffer.alloc(32, 1).toString("base64");
		const old = Buffer.alloc(32, 2).toString("base64");
		expect(parseEnv(base).DATA_ENCRYPTION_KEY).toEqual([]);
		expect(() => parseEnv({ ...base, NODE_ENV: "production" })).toThrow("DATA_ENCRYPTION_KEY");
		expect(() => parseEnv({ ...base, DATA_ENCRYPTION_KEY: "corta" })).toThrow("32 bytes");
		const env = parseEnv({
			...base,
			NODE_ENV: "production",
			DATA_ENCRYPTION_KEY: `${key}, ${old}`,
		});
		expect(env.DATA_ENCRYPTION_KEY).toEqual([Buffer.alloc(32, 1), Buffer.alloc(32, 2)]);
	});

	test("rejects missing secrets", () => {
		expect(() => parseEnv({})).toThrow();
	});

	test("builds the bot runtime config without privileged intents by default", () => {
		const config = botConfig();
		expect(config.intents & 2).toBeFalsy();
		expect(config.intents & 32768).toBeFalsy();
	});

	test("adds privileged intents only when enabled", () => {
		const config = botConfig(
			parseEnv({
				BOT_TOKEN: "token",
				POSTGRES_URL: "postgres://localhost/test",
				ENABLE_GUILD_MEMBERS: "true",
				ENABLE_MESSAGE_CONTENT: "true",
			}),
		);
		expect(config.intents & 2).toBeTruthy();
		expect(config.intents & 32768).toBeTruthy();
	});
});
