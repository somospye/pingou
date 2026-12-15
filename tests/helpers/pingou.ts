import { FakeClock } from "@/core/clock";
import { silentLogger } from "@/core/logger";
import { PingouRepository } from "@/repositories/pingouRepository";
import { PingouService } from "@/services/pingou/engine";
import {
	type AssistantMessage,
	LlmClient,
	LlmError,
	type LlmTransport,
	type RawCompletion,
} from "@/services/pingou/llm";
import type { PingouContext, PingouSettings } from "@/services/pingou/settings";
import type { ChatPort, Incoming } from "@/services/pingou/types";
import type { VoiceExample } from "@/services/pingou/voice";
import { createTestDatabase, type TestDatabase } from "./db";

type Reply = AssistantMessage | LlmError | ((body: Record<string, unknown>) => AssistantMessage);

/**
 * Modelo de mentira: las llamadas que piden JSON sacan de `json` y las del
 * agente de `agent`. Sin guion, el JSON falla y el agente se queda callado.
 */
export class ScriptedModel {
	readonly bodies: Array<Record<string, unknown>> = [];
	json: unknown[] = [];
	agent: Reply[] = [];

	readonly transport: LlmTransport = async (body) => {
		this.bodies.push(body);
		if (body["response_format"]) {
			const next = this.json.shift();
			if (next instanceof LlmError) throw next;
			return completion({ content: next === undefined ? "nada" : JSON.stringify(next) });
		}
		const next = this.agent.shift() ?? callTool("quedarse_callado", { motivo: "sin guion" });
		if (next instanceof LlmError) throw next;
		return completion(typeof next === "function" ? next(body) : next);
	};

	/** Lo que el modelo vio en la última llamada del agente (sistema + usuario). */
	lastPrompt(): string {
		const body = [...this.bodies].reverse().find((b) => !b["response_format"]);
		return JSON.stringify(body?.["messages"] ?? []);
	}
}

export function completion(message: AssistantMessage): RawCompletion {
	return {
		choices: [{ message }],
		usage: { prompt_tokens: 100, completion_tokens: 10, cost: 0.0001 },
	};
}

let callCounter = 0;

export function callTool(name: string, args: Record<string, unknown> = {}): AssistantMessage {
	callCounter++;
	return {
		content: null,
		tool_calls: [
			{
				id: `call-${callCounter}`,
				type: "function",
				function: { name, arguments: JSON.stringify(args) },
			},
		],
	};
}

export function callTools(...calls: Array<[string, Record<string, unknown>]>): AssistantMessage {
	return {
		content: null,
		tool_calls: calls.map(([name, args]) => {
			callCounter++;
			return {
				id: `call-${callCounter}`,
				type: "function" as const,
				function: { name, arguments: JSON.stringify(args) },
			};
		}),
	};
}

/** Discord de mentira: guarda todo lo que la IA hace. */
export class FakePort implements ChatPort {
	readonly sent: Array<{
		channelId: string;
		text: string;
		replyTo?: string;
		ping?: string;
		id: string;
	}> = [];
	readonly reactions: Array<{ channelId: string; messageId: string; emoji: string }> = [];
	readonly files: Array<{ channelId: string; name: string; content: string; text?: string }> = [];
	readonly threads: Array<{ channelId: string; from: string; name: string; text: string }> = [];
	readonly polls: Array<{ channelId: string; question: string; answers: string[]; hours: number }> =
		[];
	readonly guilds = new Map<string, string | undefined>();
	/** Orden de lo que se ve en el canal: "typing", "send:<texto>", "react:<emoji>". */
	readonly events: string[] = [];
	typingCount = 0;
	private counter = 0;

	constructor(readonly canReadAll = true) {}

	private nextId(): string {
		this.counter++;
		return `bot-msg-${this.counter}`;
	}

	async send(channelId: string, text: string, replyTo?: string, ping?: string): Promise<string> {
		const id = this.nextId();
		this.sent.push({ channelId, text, replyTo, ping, id });
		this.events.push(`send:${text}`);
		return id;
	}

	async react(channelId: string, messageId: string, emoji: string): Promise<void> {
		this.reactions.push({ channelId, messageId, emoji });
		this.events.push(`react:${emoji}`);
	}

	async typing(): Promise<void> {
		this.typingCount++;
		this.events.push("typing");
	}

	async sendFile(channelId: string, name: string, content: string, text?: string): Promise<string> {
		this.files.push({ channelId, name, content, text });
		return this.nextId();
	}

	async createThread(channelId: string, from: string, name: string, text: string): Promise<string> {
		this.threads.push({ channelId, from, name, text });
		return this.nextId();
	}

	async createPoll(channelId: string, question: string, answers: string[], hours: number) {
		this.polls.push({ channelId, question, answers, hours });
		return this.nextId();
	}

	listEmojis(): string[] {
		return ["KEKW", "pepedown"];
	}

	async serverInfo(): Promise<string> {
		return "Canales:\n#ayuda: dudas de programación\n\nReglas:\n1. Respeto";
	}

	rememberGuild(channelId: string, guildId: string | undefined): void {
		this.guilds.set(channelId, guildId);
	}
}

export interface PingouHarness {
	ctx: PingouContext;
	model: ScriptedModel;
	repo: PingouRepository;
	clock: FakeClock;
	database: TestDatabase;
	service: PingouService;
	port: FakePort;
	fetched: string[];
	close(): Promise<void>;
}

export interface HarnessOptions {
	settings?: Partial<PingouSettings>;
	fetcher?: (url: string, init?: RequestInit) => Promise<Response>;
	random?: () => number;
	examples?: VoiceExample[];
	canReadAll?: boolean;
	configured?: boolean;
	dailyCallLimit?: number;
	start?: Date;
}

/** Contexto de la IA sobre PGlite, con modelo, reloj e internet de mentira. */
export async function createPingouHarness(options: HarnessOptions = {}): Promise<PingouHarness> {
	const database = await createTestDatabase();
	const repo = new PingouRepository(database.db);
	const model = new ScriptedModel();
	// Un martes a las 15:00 en Bogotá: fuera de los ratos de ausente por defecto se apagan
	const clock = new FakeClock(options.start ?? new Date("2026-03-10T20:00:00.000Z"));
	const fetched: string[] = [];
	const fetcher =
		options.fetcher ??
		(async (url: string) => {
			fetched.push(url);
			return new Response("sin red en las pruebas", { status: 503 });
		});
	const wrappedFetcher = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		fetched.push(url);
		return fetcher(url, init);
	}) as typeof fetch;
	const settings: PingouSettings = {
		botName: "Pingou",
		aliases: ["pingou", "pingu", "pingüino", "pinguino", "pingo"],
		timeZone: "America/Bogota",
		forumReplyMin: 15,
		awayBreaks: false,
		retentionDays: 30,
		...options.settings,
	};
	const sleep = async () => {};
	const ctx: PingouContext = {
		repo,
		llm: new LlmClient({
			transport: options.configured === false ? null : model.transport,
			model: "z-ai/glm-5.3-flash",
			textProviders: ["relace"],
			visionProviders: ["wafer"],
			dailyCallLimit: options.dailyCallLimit ?? 800,
			perMinute: 1000,
			usage: repo,
			clock,
			logger: silentLogger,
			sleep,
		}),
		settings,
		clock,
		logger: silentLogger,
		examples: options.examples ?? [],
		random: options.random ?? (() => 0.5),
		sleep,
		fetcher: wrappedFetcher,
	};
	const service = new PingouService(ctx);
	const port = new FakePort(options.canReadAll ?? true);
	return {
		ctx,
		model,
		repo,
		clock,
		database,
		service,
		port,
		fetched,
		async close() {
			service.stop();
			await database.close();
		},
	};
}

let messageCounter = 0;

/** Un mensaje entrante con valores por defecto. */
export function incoming(harness: PingouHarness, overrides: Partial<Incoming> = {}): Incoming {
	messageCounter++;
	return {
		id: `msg-${messageCounter}`,
		channelId: "chan-1",
		channelName: "chat-programadores",
		guildId: "guild-1",
		authorId: "user-ana",
		authorName: "ana",
		content: "hola",
		mentionsBot: false,
		isDM: false,
		createdAt: harness.clock.now().getTime(),
		...overrides,
	};
}

/** Guarda un mensaje en el historial sin pasar por el motor. */
export async function seed(
	harness: PingouHarness,
	overrides: Partial<Incoming> & { isBot?: boolean; mentionsBot?: boolean } = {},
): Promise<Incoming> {
	const m = incoming(harness, overrides);
	await harness.repo.saveMessage({
		id: m.id,
		channelId: m.channelId,
		channelName: m.channelName,
		authorId: overrides.isBot ? "bot" : m.authorId,
		authorName: overrides.isBot ? "Pingou" : m.authorName,
		isBot: overrides.isBot ?? false,
		content: m.content,
		replyTo: m.replyToId ?? null,
		mentionsBot: overrides.mentionsBot ?? false,
		isDm: m.isDM,
		createdAt: m.createdAt,
	});
	return m;
}
