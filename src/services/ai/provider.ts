import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateObject, generateText, type LanguageModel, type ModelMessage } from "ai";
import type { z } from "zod";
import { ProviderError } from "@/core/errors";
import type { Logger } from "@/core/logger";
import type { ModelTier } from "@/core/types";

export type AiContentPart =
	| { type: "text"; text: string }
	| { type: "image_url"; image_url: { url: string } };

export interface AiMessage {
	role: "system" | "user" | "assistant";
	content: string | AiContentPart[];
}

export interface CompletionRequest {
	messages: AiMessage[];
	maxTokens: number;
	temperature: number;
}

export interface ObjectCompletionRequest<T> {
	messages: AiMessage[];
	maxTokens: number;
	temperature: number;
	schema: z.ZodType<T>;
	/** Optional override for latency-sensitive classifications. */
	timeoutMs?: number;
}

export interface CompletionResult {
	text: string;
	model: string;
	finishReason: string | null;
}

export interface ObjectCompletionResult<T> {
	object: T;
	model: string;
	finishReason: string | null;
}

export interface AiProvider {
	readonly configured: boolean;
	complete(tier: ModelTier, request: CompletionRequest): Promise<CompletionResult>;
	completeObject<T>(
		tier: ModelTier,
		request: ObjectCompletionRequest<T>,
	): Promise<ObjectCompletionResult<T>>;
}

export interface ModelConfig {
	id: string;
}

export interface AiSdkProviderOptions {
	apiKey?: string;
	baseUrl: string;
	models: Record<ModelTier, ReadonlyArray<ModelConfig>>;
	timeouts: Record<ModelTier, number>;
	logger: Logger;
	failureThreshold?: number;
	cooldownMs?: number;
}

export interface GenerateOptions {
	model: LanguageModel;
	messages: ModelMessage[];
	maxOutputTokens: number;
	temperature: number;
	abortSignal: AbortSignal;
	maxRetries: number;
}

export interface GenerateResult {
	text: string;
	finishReason: string;
}

export interface GenerateObjectOptions {
	model: LanguageModel;
	messages: ModelMessage[];
	schema: z.ZodType;
	maxOutputTokens: number;
	temperature: number;
	abortSignal: AbortSignal;
	maxRetries: number;
}

export interface GenerateObjectResult {
	object: unknown;
	finishReason: string;
}

export type GenerateFn = (options: GenerateOptions) => Promise<GenerateResult>;
export type GenerateObjectFn = (options: GenerateObjectOptions) => Promise<GenerateObjectResult>;

interface BreakerState {
	failures: number;
	openUntil: number;
}

const defaultGenerate: GenerateFn = async (options) => {
	const result = await generateText(options);
	return { text: result.text, finishReason: result.finishReason };
};

const defaultGenerateObject: GenerateObjectFn = async (options) => {
	const result = await generateObject(options);
	return { object: result.object, finishReason: result.finishReason };
};

/**
 * AI SDK provider for OpenAI-compatible endpoints (NVIDIA NIM). Model
 * fallback and the circuit breaker stay here so the application never depends
 * on a single transport or provider.
 */
export class AiSdkProvider implements AiProvider {
	readonly configured: boolean;
	private readonly provider: ReturnType<typeof createOpenAICompatible> | null;
	private readonly breakers = new Map<string, BreakerState>();
	private readonly failureThreshold: number;
	private readonly cooldownMs: number;

	constructor(
		private readonly options: AiSdkProviderOptions,
		private readonly generate: GenerateFn = defaultGenerate,
		private readonly generateObject: GenerateObjectFn = defaultGenerateObject,
	) {
		this.configured = Boolean(options.apiKey);
		this.provider = options.apiKey
			? createOpenAICompatible({
					name: "nvidia",
					baseURL: options.baseUrl,
					apiKey: options.apiKey,
				})
			: null;
		this.failureThreshold = options.failureThreshold ?? 3;
		this.cooldownMs = options.cooldownMs ?? 60_000;
	}

	async complete(tier: ModelTier, request: CompletionRequest): Promise<CompletionResult> {
		const { value, model } = await this.runModels(tier, async (config, languageModel) => {
			const result = await this.generate({
				model: languageModel,
				messages: toModelMessages(request.messages),
				maxOutputTokens: request.maxTokens,
				temperature: request.temperature,
				abortSignal: AbortSignal.timeout(this.options.timeouts[tier]),
				maxRetries: 0,
			});
			if (result.finishReason === "length") {
				this.options.logger.warn({ model: config.id, tier }, "model hit max tokens");
			}
			return result.text.trim() ? result : null;
		});
		return { text: value.text.trim(), model, finishReason: value.finishReason };
	}

	async completeObject<T>(
		tier: ModelTier,
		request: ObjectCompletionRequest<T>,
	): Promise<ObjectCompletionResult<T>> {
		const { value, model } = await this.runModels(tier, async (_config, languageModel) => {
			const result = await this.generateObject({
				model: languageModel,
				messages: toModelMessages(request.messages),
				schema: request.schema,
				maxOutputTokens: request.maxTokens,
				temperature: request.temperature,
				abortSignal: AbortSignal.timeout(request.timeoutMs ?? this.options.timeouts[tier]),
				maxRetries: 0,
			});
			return { object: result.object as T, finishReason: result.finishReason };
		});
		return { object: value.object, model, finishReason: value.finishReason };
	}

	private async runModels<T>(
		tier: ModelTier,
		attempt: (config: ModelConfig, model: LanguageModel) => Promise<T | null>,
	): Promise<{ value: T; model: string }> {
		if (!this.provider) {
			throw new ProviderError("AI_API_KEY is not configured", { retryable: false });
		}

		let lastError: unknown = new ProviderError(`No models configured for ${tier}`);

		for (const config of this.options.models[tier]) {
			if (this.isOpen(config.id)) {
				lastError = new ProviderError(`${config.id} is cooling down`);
				continue;
			}

			const startedAt = Date.now();
			try {
				const value = await attempt(config, this.provider.chatModel(config.id));
				if (value === null) {
					this.recordFailure(config.id);
					lastError = new ProviderError(`${config.id} returned an empty response`);
					continue;
				}

				this.recordSuccess(config.id);
				this.options.logger.info(
					{ model: config.id, tier, ms: Date.now() - startedAt },
					"model responded",
				);
				return { value, model: config.id };
			} catch (error) {
				this.recordFailure(config.id);
				lastError = error;
				const status = statusOf(error);
				this.options.logger.warn({ model: config.id, tier, status }, "model failed, trying next");
			}
		}

		if (lastError instanceof ProviderError) throw lastError;
		const status = statusOf(lastError);
		throw new ProviderError("All configured models failed", {
			status,
			retryable: status === 429 || (status !== undefined && status >= 500),
			cause: lastError,
		});
	}

	private isOpen(modelId: string): boolean {
		const breaker = this.breakers.get(modelId);
		return Boolean(breaker && breaker.openUntil > Date.now());
	}

	private recordFailure(modelId: string): void {
		const breaker = this.breakers.get(modelId) ?? { failures: 0, openUntil: 0 };
		breaker.failures += 1;
		if (breaker.failures >= this.failureThreshold) {
			breaker.openUntil = Date.now() + this.cooldownMs;
			breaker.failures = 0;
		}
		this.breakers.set(modelId, breaker);
	}

	private recordSuccess(modelId: string): void {
		this.breakers.delete(modelId);
	}

	/** Test helper. */
	reset(): void {
		this.breakers.clear();
	}
}

function toModelMessages(messages: AiMessage[]): ModelMessage[] {
	return messages.map((message) => {
		if (typeof message.content === "string") {
			return { role: message.role, content: message.content } as ModelMessage;
		}
		const content = message.content.map((part) =>
			part.type === "text"
				? { type: "text" as const, text: part.text }
				: { type: "image" as const, image: part.image_url.url },
		);
		return { role: message.role, content } as ModelMessage;
	});
}

function statusOf(error: unknown): number | undefined {
	if (typeof error !== "object" || error === null) return undefined;
	const value = error as { statusCode?: unknown; status?: unknown; cause?: unknown };
	if (typeof value.statusCode === "number") return value.statusCode;
	if (typeof value.status === "number") return value.status;
	if (typeof value.cause === "object" && value.cause !== null) {
		const cause = value.cause as { statusCode?: unknown; status?: unknown };
		if (typeof cause.statusCode === "number") return cause.statusCode;
		if (typeof cause.status === "number") return cause.status;
	}
	return undefined;
}
