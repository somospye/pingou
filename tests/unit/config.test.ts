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
		expect(env.FEATURE_RESEARCH).toBe(true);
		expect(env.FEATURE_CENSOR).toBe(false);
		expect(env.RUN_MIGRATIONS).toBe(false);
	});

	test("parses booleans and comma separated model lists", () => {
		const env = parseEnv({
			BOT_TOKEN: "token",
			POSTGRES_URL: "postgres://db",
			FEATURE_CENSOR: "1",
			RUN_MIGRATIONS: "true",
			AI_MODEL_FAST: "a, b,,",
		});
		expect(env.FEATURE_CENSOR).toBe(true);
		expect(env.RUN_MIGRATIONS).toBe(true);
		expect(env.AI_MODEL_FAST).toEqual(["a", "b"]);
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
