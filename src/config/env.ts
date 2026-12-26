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

/**
 * Proveedores con retención cero que sirven el modelo, en orden. Son varios
 * porque a veces uno lo retira: con uno solo, la IA se queda sin responder.
 */
const AI_PROVIDERS = ["wafer", "cohere", "baseten", "deepinfra"];

const envFields = z.object({
	NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
	BOT_TOKEN: z.string().min(1, "BOT_TOKEN is required"),
	POSTGRES_URL: z.string().min(1, "POSTGRES_URL is required"),
	/**
	 * Cifra en la base el texto que escribe la gente (`openssl rand -base64 32`).
	 * Para cambiarla: "nueva,vieja". Obligatoria en producción.
	 */
	DATA_ENCRYPTION_KEY: csv
		.transform((value) => (value ?? []).map((key) => Buffer.from(key, "base64")))
		.refine((keys) => keys.every((key) => key.length === 32), {
			message: "must be 32 bytes in base64 (openssl rand -base64 32)",
		}),
	PUBLIC_KEY: z.string().optional(),
	PORT: z.coerce.number().int().positive().default(4444),
	// IA de Pingou: GLM por OpenRouter, solo con proveedores sin retención (ZDR)
	AI_API_KEY: z.string().optional(),
	AI_BASE_URL: z.string().url().default("https://openrouter.ai/api/v1"),
	AI_MODEL: z.string().min(1).default("z-ai/glm-5.3-flash"),
	/** Proveedores de OpenRouter para texto, en orden. Sin respaldo fuera de esta lista. */
	AI_TEXT_PROVIDERS: csv.transform((value) => (value?.length ? value : AI_PROVIDERS)),
	/** Proveedores para los turnos con imágenes. */
	AI_VISION_PROVIDERS: csv.transform((value) => (value?.length ? value : AI_PROVIDERS)),
	AI_DAILY_CALL_LIMIT: z.coerce.number().int().positive().default(800),
	AI_RPM: z.coerce.number().int().positive().default(30),
	/** Minutos sin respuesta para contestar un post del foro; 0 lo apaga. */
	AI_FORUM_REPLY_MIN: z.coerce.number().int().min(0).default(15),
	AI_AWAY_BREAKS: boolFromEnv(true),
	AI_TIMEZONE: z.string().min(1).default("America/Bogota"),
	/** Días que se guardan los mensajes que lee la IA. */
	AI_MESSAGE_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
	/** Carpeta con datos del server que no van al repo (ejemplos de charlas). */
	AI_DATA_DIR: z.string().min(1).default("data/pingou"),
	AI_BOT_ALIASES: csv,
	TAVILY_API_KEY: z.string().optional(),
	GITHUB_TOKEN: z.string().optional(),
	GROQ_API_KEY: z.string().optional(),
	TENOR_API_KEY: z.string().optional(),
	LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
	RUN_MIGRATIONS: boolFromEnv(false),
	ENABLE_GUILD_MEMBERS: boolFromEnv(false),
	ENABLE_MESSAGE_CONTENT: boolFromEnv(false),
});

// Discord exige cifrar lo que se guarda: en producción no arranca sin la clave
export const envSchema = envFields.refine(
	(env) => env.NODE_ENV !== "production" || env.DATA_ENCRYPTION_KEY.length > 0,
	{
		path: ["DATA_ENCRYPTION_KEY"],
		message: "is required in production (openssl rand -base64 32)",
	},
);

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
