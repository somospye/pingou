import { CONFIG, env } from "@/config";
import { pingouRepository } from "@/repositories/pingouRepository";

interface TextPart {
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
	function: {
		name: string;
		description: string;
		parameters: Record<string, unknown>;
	};
}
export interface AssistantMessage {
	content: string | null;
	tool_calls?: ToolCall[];
}

/** "hard" piensa más y espera más: código, errores, archivos y foros. */
export type Effort = "normal" | "hard";

interface RawCompletion {
	choices?: Array<{
		message?: { content?: string | null; tool_calls?: ToolCall[] };
	}>;
	usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
}

/** Lo que se usa de `GET /key`, en dólares. Sin límite, `limit` es null. */
export interface KeyInfo {
	usage_monthly: number;
	limit: number | null;
	limit_remaining: number | null;
	limit_reset: string | null;
}

/** Errores que no se arreglan reintentando: clave mala, sin saldo, pedido inválido. */
const PERMANENT = new Set([400, 401, 402, 403, 404]);

export class LlmError extends Error {
	override name = "LlmError";
	constructor(
		message: string,
		readonly status = 0,
	) {
		super(message);
	}

	get permanent(): boolean {
		return PERMANENT.has(this.status);
	}
}

/** Ya se usaron las llamadas del día (AI_DAILY_CALL_LIMIT). */
export class DailyLimitError extends LlmError {
	override name = "DailyLimitError";
	constructor() {
		super("límite diario de llamadas");
	}

	override get permanent(): boolean {
		return true;
	}
}

/**
 * Cliente de OpenRouter. Cada petición va solo a los proveedores de
 * CONFIG.AI.PROVIDERS y solo si no guardan nada (`zdr`) ni entrenan con lo que
 * reciben (`data_collection`).
 */
class LlmClient {
	private running = 0;
	private readonly waiting: Array<() => void> = [];
	private readonly recentStarts: number[] = [];

	get configured(): boolean {
		return !!env.OPENROUTER_API_KEY;
	}

	/** `userId`: a quién le está contestando, para saber quién gasta. */
	async complete(
		userId: string,
		effort: Effort,
		messages: ChatMessage[],
		tools: ToolDef[],
	): Promise<AssistantMessage> {
		if (!this.configured) throw new LlmError("falta OPENROUTER_API_KEY", 401);
		const used = (await pingouRepository.usageOn(utcDay()))?.calls ?? 0;
		if (used >= env.AI_DAILY_CALL_LIMIT) throw new DailyLimitError();

		const settings = CONFIG.AI.EFFORT[effort];
		const body = {
			model: env.AI_MODEL,
			messages,
			tools,
			// No todos los proveedores aceptan "required": el agente ya trata el
			// texto suelto como un mensaje
			tool_choice: "auto",
			max_tokens: settings.MAX_TOKENS,
			temperature: 0.8,
			reasoning: { effort: settings.REASONING, exclude: true },
			provider: {
				order: CONFIG.AI.PROVIDERS,
				allow_fallbacks: false,
				zdr: true,
				data_collection: "deny",
			},
			usage: { include: true },
		};

		const call = () => this.slot(() => this.request(body, settings.TIMEOUT_MS));
		// Un 429 suele pasar en segundos: se espera un poco y se reintenta una vez
		const response = await call().catch(async (error: unknown) => {
			if (!(error instanceof LlmError) || error.status !== 429) throw error;
			await Bun.sleep(4_000);
			return call();
		});
		await pingouRepository
			.countCall(utcDay(), userId, {
				tokensIn: response.usage?.prompt_tokens ?? 0,
				tokensOut: response.usage?.completion_tokens ?? 0,
				cost: response.usage?.cost ?? 0,
			})
			.catch((err) => console.error("[ai] no se pudo guardar el uso:", err));

		const raw = response.choices?.[0]?.message;
		const content = stripThinking(raw?.content ?? null);
		if (!content && !raw?.tool_calls?.length) {
			throw new LlmError("el modelo respondió vacío");
		}
		return {
			content,
			...(raw?.tool_calls?.length ? { tool_calls: raw.tool_calls } : {}),
		};
	}

	/** Gasto y límite de la clave. No incluye el saldo de la cuenta. */
	async keyInfo(): Promise<KeyInfo> {
		const response = await fetch(`${CONFIG.AI.BASE_URL}/key`, {
			headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}` },
			signal: AbortSignal.timeout(10_000),
		});
		if (!response.ok) {
			throw new LlmError(`HTTP ${response.status}`, response.status);
		}
		return ((await response.json()) as { data: KeyInfo }).data;
	}

	private async request(
		body: Record<string, unknown>,
		timeoutMs: number,
	): Promise<RawCompletion> {
		let response: Response;
		try {
			response = await fetch(`${CONFIG.AI.BASE_URL}/chat/completions`, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
					"Content-Type": "application/json",
					"X-Title": "Pingou",
				},
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(timeoutMs),
			});
		} catch (error) {
			const timedOut = error instanceof Error && error.name === "TimeoutError";
			throw new LlmError(timedOut ? "se pasó del tiempo" : "sin conexión");
		}
		if (!response.ok) {
			const detail = (await response.text().catch(() => "")).slice(0, 160);
			throw new LlmError(`HTTP ${response.status}: ${detail}`, response.status);
		}
		return (await response.json()) as RawCompletion;
	}

	/** Como mucho MAX_PARALLEL llamadas a la vez y MAX_PER_MINUTE por minuto. */
	private async slot<T>(fn: () => Promise<T>): Promise<T> {
		while (this.running >= CONFIG.AI.MAX_PARALLEL) {
			await new Promise<void>((resolve) => this.waiting.push(resolve));
		}
		this.running++;
		try {
			for (;;) {
				const now = Date.now();
				const oldest = this.recentStarts[0];
				if (oldest !== undefined && now - oldest >= 60_000) {
					this.recentStarts.shift();
					continue;
				}
				if (
					oldest === undefined ||
					this.recentStarts.length < CONFIG.AI.MAX_PER_MINUTE
				) {
					break;
				}
				await Bun.sleep(60_000 - (now - oldest) + 50);
			}
			this.recentStarts.push(Date.now());
			return await fn();
		} finally {
			this.running--;
			this.waiting.shift()?.();
		}
	}
}

export const llm = new LlmClient();

/** AAAA-MM-DD en UTC: así se guarda el uso de cada día. */
export function utcDay(at = Date.now()): string {
	return new Date(at).toISOString().slice(0, 10);
}

/** Algunos modelos devuelven el razonamiento dentro del texto. */
function stripThinking(text: string | null): string | null {
	return text?.replace(/<think>[\s\S]*?<\/think>/g, "").trim() || null;
}

/** Error corto para los logs, sin el cuerpo de la petición. */
export function shortError(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error);
	return text.slice(0, 140);
}

/** "z-ai/glm-5.3-flash" → "GLM 5.3 Flash". */
export function modelName(id: string): string {
	return (id.split("/").at(-1) ?? id)
		.split("-")
		.map((part) =>
			/^[a-z]{1,3}$/.test(part)
				? part.toUpperCase()
				: part.charAt(0).toUpperCase() + part.slice(1),
		)
		.join(" ");
}
