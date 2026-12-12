import type { Env } from "@/config";
import { CONFIG } from "@/config";
import type { Clock } from "@/core/clock";
import type { Logger } from "@/core/logger";
import type { PingouRepository } from "@/repositories/pingouRepository";
import type { LlmClient } from "./llm";
import type { VoiceExample } from "./voice";

export type Level = keyof typeof CONFIG.AI.LEVELS;

export const LEVELS = Object.keys(CONFIG.AI.LEVELS) as Level[];

export function isLevel(value: string): value is Level {
	return (LEVELS as string[]).includes(value);
}

/** Ajustes de la IA que salen del entorno. */
export interface PingouSettings {
	botName: string;
	/** Formas en que la gente lo llama sin mencionarlo ("pingu", "pinguino"). */
	aliases: string[];
	timeZone: string;
	/** Minutos sin respuesta para contestar un post del foro; 0 lo apaga. */
	forumReplyMin: number;
	awayBreaks: boolean;
	retentionDays: number;
	tavilyKey?: string;
	githubToken?: string;
	groqKey?: string;
	tenorKey?: string;
}

export function settingsFromEnv(env: Env): PingouSettings {
	const botName = CONFIG.AI.BOT_NAME;
	return {
		botName,
		aliases: [
			botName.toLowerCase(),
			"pingu",
			"pingüino",
			"pinguino",
			"pingo",
			...(env.AI_BOT_ALIASES ?? []).map((alias) => alias.toLowerCase()),
		].filter((alias) => alias.length >= 4),
		timeZone: env.AI_TIMEZONE,
		forumReplyMin: env.AI_FORUM_REPLY_MIN,
		awayBreaks: env.AI_AWAY_BREAKS,
		retentionDays: env.AI_MESSAGE_RETENTION_DAYS,
		tavilyKey: env.TAVILY_API_KEY,
		githubToken: env.GITHUB_TOKEN,
		groqKey: env.GROQ_API_KEY,
		tenorKey: env.TENOR_API_KEY,
	};
}

/** Lo que comparten todas las piezas de la IA. */
export interface PingouContext {
	repo: PingouRepository;
	llm: LlmClient;
	settings: PingouSettings;
	clock: Clock;
	logger: Logger;
	examples: VoiceExample[];
	random: () => number;
	sleep: (ms: number) => Promise<void>;
	fetcher: typeof fetch;
}

export function nowMs(ctx: Pick<PingouContext, "clock">): number {
	return ctx.clock.now().getTime();
}
