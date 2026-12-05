import { z } from "zod";

const boolFromEnv = (fallback: boolean) =>
	z
		.string()
		.optional()
		.transform((value) => {
			if (value === undefined || value.trim() === "") return fallback;
			return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
		});

const csv = z
	.string()
	.optional()
	.transform((value) =>
		value
			?.split(",")
			.map((item) => item.trim())
			.filter(Boolean),
	);

export const envSchema = z.object({
	NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
	BOT_TOKEN: z.string().min(1, "BOT_TOKEN is required"),
	POSTGRES_URL: z.string().min(1, "POSTGRES_URL is required"),
	PUBLIC_KEY: z.string().optional(),
	PORT: z.coerce.number().int().positive().default(4444),
	AI_API_KEY: z.string().optional(),
	AI_BASE_URL: z.string().url().default("https://integrate.api.nvidia.com/v1"),
	AI_MODEL_FAST: csv,
	AI_MODEL_COMPLEX: csv,
	AI_MODEL_VISION: csv,
	LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
	RUN_MIGRATIONS: boolFromEnv(false),
	FEATURE_RESEARCH: boolFromEnv(true),
	FEATURE_CENSOR: boolFromEnv(false),
	ENABLE_MESSAGE_CONTENT: boolFromEnv(false),
	CENSOR_WORDS_PATH: z.string().default("./censorWords.json"),
});

export type Env = z.infer<typeof envSchema>;

export class ConfigError extends Error {
	override name = "ConfigError";
}

export function parseEnv(source: Record<string, string | undefined> = process.env): Env {
	const result = envSchema.safeParse(source);
	if (!result.success) {
		const details = result.error.issues
			.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
			.join("\n");
		throw new ConfigError(`Invalid environment variables:\n${details}`);
	}
	return result.data;
}

let cached: Env | null = null;

export function getEnv(): Env {
	cached ??= parseEnv();
	return cached;
}

/** Test helper: forget the cached environment. */
export function resetEnvCache(): void {
	cached = null;
}
