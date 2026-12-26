import { CONFIG } from "@/config";
import type { Clock } from "@/core/clock";
import type { Logger } from "@/core/logger";

export interface TextPart {
	type: "text";
	text: string;
}
export interface ImagePart {
	type: "image_url";
	image_url: { url: string };
}
export interface ToolCall {
	id: string;
	type: "function";
	function: { name: string; arguments: string };
}
export type ChatMessage =
	| { role: "system"; content: string }
	| { role: "user"; content: string | Array<TextPart | ImagePart> }
	| { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
	| { role: "tool"; tool_call_id: string; content: string };
export interface ToolDef {
	type: "function";
	function: { name: string; description: string; parameters: Record<string, unknown> };
}
export interface AssistantMessage {
	content: string | null;
	tool_calls?: ToolCall[];
}

/** Para qué se llama al modelo: cambia el tiempo máximo de espera. */
export type Chain = keyof typeof CONFIG.AI.TIMEOUT_MS;

export interface CompletionRequest {
	messages: ChatMessage[];
	tools?: ToolDef[];
	maxTokens: number;
	temperature?: number;
	json?: boolean;
}

export interface RawCompletion {
	choices?: Array<{ message?: { content?: string | null; tool_calls?: ToolCall[] } }>;
	usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
}

/** Manda el body a `/chat/completions` y devuelve la respuesta en JSON. */
export type LlmTransport = (
	body: Record<string, unknown>,
	timeoutMs: number,
) => Promise<RawCompletion>;

export class LlmError extends Error {
	override name = "LlmError";
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
	}
}

/** Transporte real: la API compatible con OpenAI de OpenRouter. */
export function fetchTransport(
	baseUrl: string,
	apiKey: string,
	fetcher: typeof fetch = fetch,
): LlmTransport {
	const url = `${baseUrl.replace(/\/$/, "")}/chat/completions`;
	return async (body, timeoutMs) => {
		let response: Response;
		try {
			response = await fetcher(url, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${apiKey}`,
					"Content-Type": "application/json",
					"X-Title": "Pingou",
				},
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(timeoutMs),
			});
		} catch (error) {
			const timedOut = error instanceof Error && error.name === "TimeoutError";
			throw new LlmError(timedOut ? "timeout" : "sin conexión", 0);
		}
		if (!response.ok) {
			const detail = (await response.text().catch(() => "")).slice(0, 160);
			throw new LlmError(`HTTP ${response.status}: ${detail}`, response.status);
		}
		return (await response.json()) as RawCompletion;
	};
}

export interface LlmUsageStore {
	usageOn(day: string): Promise<{ calls: number }>;
	countCall(usage: {
		day: string;
		model: string;
		tokensIn: number;
		tokensOut: number;
		cost: number;
	}): Promise<void>;
}

export interface LlmOptions {
	transport: LlmTransport | null;
	model: string;
	textProviders: readonly string[];
	visionProviders: readonly string[];
	dailyCallLimit: number;
	perMinute: number;
	usage: LlmUsageStore;
	clock: Clock;
	logger: Logger;
	sleep: (ms: number) => Promise<void>;
	/** Pruebas: otro nivel de razonamiento que el de CONFIG.AI.REASONING. */
	reasoning?: Partial<Record<Chain, "low" | "high" | "max">>;
}

/**
 * Cliente del modelo. Cada petición fija el proveedor de OpenRouter, sin
 * respaldo fuera de la lista y solo con retención cero (ZDR): lo que se manda
 * no se guarda ni se usa para entrenar.
 */
export class LlmClient {
	private running = 0;
	private readonly waiting: Array<() => void> = [];
	private readonly recentStarts: number[] = [];
	private today: { day: string; calls: number } | null = null;

	constructor(private readonly options: LlmOptions) {}

	get configured(): boolean {
		return this.options.transport !== null;
	}

	/** Fracción del límite diario de llamadas ya usada (0 a 1+). */
	async budgetUsed(): Promise<number> {
		return (await this.callsToday()) / this.options.dailyCallLimit;
	}

	async callsToday(): Promise<number> {
		const day = this.day();
		if (this.today?.day !== day) {
			const { calls } = await this.options.usage.usageOn(day);
			this.today = { day, calls };
		}
		return this.today.calls;
	}

	async complete(
		chain: Chain,
		request: CompletionRequest,
	): Promise<{ message: AssistantMessage; model: string }> {
		const transport = this.options.transport;
		if (!transport) throw new LlmError("IA sin configurar", 0);
		if ((await this.budgetUsed()) >= 1) throw new LlmError("límite diario de llamadas", 0);

		// Con imágenes solo sirven los proveedores que las ven
		const hasImages = request.messages.some(
			(message) =>
				Array.isArray(message.content) && message.content.some((part) => part.type === "image_url"),
		);
		const body: Record<string, unknown> = {
			model: this.options.model,
			messages: request.messages,
			max_tokens: Math.max(request.maxTokens, CONFIG.AI.MIN_MAX_TOKENS),
			provider: {
				order: hasImages ? this.options.visionProviders : this.options.textProviders,
				allow_fallbacks: false,
				zdr: true,
				data_collection: "deny",
			},
			usage: { include: true },
			reasoning: {
				effort: this.options.reasoning?.[chain] ?? CONFIG.AI.REASONING[chain],
				exclude: true,
			},
		};
		if (request.temperature !== undefined) body["temperature"] = request.temperature;
		// No todos los proveedores aceptan tool_choice "required": el agente ya trata el texto suelto como mensaje
		if (request.tools?.length) {
			body["tools"] = request.tools;
			body["tool_choice"] = "auto";
		}
		if (request.json) body["response_format"] = { type: "json_object" };

		const timeoutMs = CONFIG.AI.TIMEOUT_MS[chain];
		const startedAt = this.now();
		const call = () => this.slot(() => transport(body, timeoutMs));
		// Un 429 suele pasar en segundos: se espera un poco y se reintenta una vez
		const response = await call().catch(async (error: unknown) => {
			if (!(error instanceof LlmError) || error.status !== 429) throw error;
			this.options.logger.warn({ chain }, "model rate limited, retrying");
			await this.options.sleep(4_000);
			return call();
		});
		await this.countCall(response);

		const raw = response.choices?.[0]?.message;
		const message: AssistantMessage = {
			content: stripThinking(raw?.content ?? null),
			...(raw?.tool_calls?.length ? { tool_calls: raw.tool_calls } : {}),
		};
		if (!message.content && !message.tool_calls?.length) {
			throw new LlmError("el modelo respondió vacío", 0);
		}
		this.options.logger.debug(
			{
				chain,
				ms: this.now() - startedAt,
				tokensIn: response.usage?.prompt_tokens,
				tokensOut: response.usage?.completion_tokens,
			},
			"model call",
		);
		return { message, model: this.options.model };
	}

	/** Pide JSON y lo parsea con tolerancia. Devuelve null si algo falla. */
	async completeJson<T>(
		chain: Chain,
		system: string,
		user: string,
		maxTokens = 400,
	): Promise<T | null> {
		try {
			const { message } = await this.complete(chain, {
				maxTokens,
				temperature: 0.3,
				json: true,
				messages: [
					{ role: "system", content: system },
					{ role: "user", content: user },
				],
			});
			return parseLooseJson<T>(message.content ?? "");
		} catch (error) {
			this.options.logger.warn({ chain, error: shortError(error) }, "model JSON call failed");
			return null;
		}
	}

	private async countCall(response: RawCompletion): Promise<void> {
		const calls = await this.callsToday();
		this.today = { day: this.day(), calls: calls + 1 };
		await this.options.usage
			.countCall({
				day: this.day(),
				model: this.options.model,
				tokensIn: response.usage?.prompt_tokens ?? 0,
				tokensOut: response.usage?.completion_tokens ?? 0,
				cost: response.usage?.cost ?? 0,
			})
			.catch((error: unknown) =>
				this.options.logger.warn({ error: shortError(error) }, "failed to record model usage"),
			);
	}

	/** Como mucho MAX_PARALLEL llamadas a la vez y `perMinute` por minuto. */
	private async slot<T>(fn: () => Promise<T>): Promise<T> {
		if (this.running >= CONFIG.AI.MAX_PARALLEL) {
			await new Promise<void>((resolve) => this.waiting.push(resolve));
		}
		this.running++;
		try {
			for (;;) {
				const now = this.now();
				while (this.recentStarts.length && now - (this.recentStarts[0] ?? 0) >= 60_000) {
					this.recentStarts.shift();
				}
				if (this.recentStarts.length < this.options.perMinute) break;
				const wait = 60_000 - (now - (this.recentStarts[0] ?? now)) + 50;
				await this.options.sleep(wait);
			}
			this.recentStarts.push(this.now());
			return await fn();
		} finally {
			this.running--;
			this.waiting.shift()?.();
		}
	}

	private now(): number {
		return this.options.clock.now().getTime();
	}

	private day(): string {
		return this.options.clock.now().toISOString().slice(0, 10);
	}
}

export function parseLooseJson<T>(raw: string): T | null {
	const cleaned = raw
		.trim()
		.replace(/^```(?:json)?\s*/i, "")
		.replace(/\s*```$/i, "");
	try {
		return JSON.parse(cleaned) as T;
	} catch {
		// Puede venir con texto alrededor: se busca el primer objeto o lista
	}
	const match = cleaned.match(/[[{][\s\S]*[\]}]/);
	if (!match) return null;
	try {
		return JSON.parse(match[0]) as T;
	} catch {
		return null;
	}
}

/** Algunos modelos devuelven el razonamiento dentro del texto. */
export function stripThinking(text: string | null): string | null {
	if (!text) return text;
	return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

/** Error corto para los logs, sin el cuerpo de la petición. */
export function shortError(error: unknown): string {
	if (error instanceof LlmError)
		return `${error.status || ""} ${error.message}`.trim().slice(0, 140);
	if (error instanceof Error) return error.message.slice(0, 140);
	return String(error).slice(0, 140);
}
