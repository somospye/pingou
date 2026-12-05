import { type Logger, pino } from "pino";
import type { Env } from "@/config";

export type { Logger };

const REDACT_PATHS = [
	"token",
	"*.token",
	"authorization",
	"*.authorization",
	"apiKey",
	"*.apiKey",
	"password",
	"*.password",
	"BOT_TOKEN",
	"AI_API_KEY",
	"POSTGRES_URL",
];

export function createLogger(env: Pick<Env, "NODE_ENV" | "LOG_LEVEL">): Logger {
	return pino({
		level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
		base: { service: "pingou" },
		timestamp: pino.stdTimeFunctions.isoTime,
		redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
	});
}

export const silentLogger: Logger = pino({ level: "silent" });
