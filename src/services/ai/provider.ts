import OpenAI from "openai";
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
	json?: boolean;
}

export interface CompletionResult {
	text: string;
	model: string;
	finishReason: string | null;
}

export interface AiProvider {
	readonly configured: boolean;
	complete(tier: ModelTier, request: CompletionRequest): Promise<CompletionResult>;
}

export interface ModelConfig {
	id: string;
	extra?: Record<string, unknown>;
}

export type ChatCompletionFn = (
	params: Record<string, unknown>,
	options: { timeout: number },
) => Promise<{
	choices: Array<{ message?: { content?: string | null } | null; finish_reason?: string | null }>;
}>;

export interface OpenAiProviderOptions {
	apiKey?: string;
	baseUrl: string;
	models: Record<ModelTier, ReadonlyArray<ModelConfig>>;
	timeouts: Record<ModelTier, number>;
	logger: Logger;
	failureThreshold?: number;
	cooldownMs?: number;
}

interface BreakerState {
	failures: number;
	openUntil: number;
}

export class OpenAiProvider implements AiProvider {
	readonly configured: boolean;
	private readonly client: OpenAI | null;
	private readonly breakers = new Map<string, BreakerState>();
	private readonly failureThreshold: number;
	private readonly cooldownMs: number;

	constructor(
		private readonly options: OpenAiProviderOptions,
		private readonly chatCompletion?: ChatCompletionFn,
	) {
		this.configured = Boolean(options.apiKey);
		this.client = options.apiKey
			? new OpenAI({ apiKey: options.apiKey, baseURL: options.baseUrl, maxRetries: 0 })
			: null;
		this.failureThreshold = options.failureThreshold ?? 3;
		this.cooldownMs = options.cooldownMs ?? 60_000;
	}

	async complete(tier: ModelTier, request: CompletionRequest): Promise<CompletionResult> {
		if (!this.client) throw new ProviderError("AI_API_KEY is not configured", { retryable: false });
		let lastError: unknown = new ProviderError(`No models configured for ${tier}`);

		for (const model of this.options.models[tier]) {
			if (this.isOpen(model.id)) {
				lastError = new ProviderError(`${model.id} is cooling down`);
				continue;
			}
			const startedAt = Date.now();
			try {
				const params = {
					model: model.id,
					max_tokens: request.maxTokens,
					temperature: request.temperature,
					messages: request.messages as OpenAI.ChatCompletionMessageParam[],
					...(request.json ? { response_format: { type: "json_object" as const } } : {}),
					...(model.extra ?? {}),
				};
				const completion = this.chatCompletion
					? await this.chatCompletion(params, { timeout: this.options.timeouts[tier] })
					: await this.client.chat.completions.create(params, {
							timeout: this.options.timeouts[tier],
						});

				const choice = completion.choices[0];
				const text = choice?.message?.content?.trim();
				if (choice?.finish_reason === "length") {
					this.options.logger.warn({ model: model.id, tier }, "model hit max_tokens");
				}
				if (!text) {
					this.recordFailure(model.id);
					lastError = new ProviderError(`${model.id} returned an empty response`);
					continue;
				}
				this.recordSuccess(model.id);
				this.options.logger.info(
					{ model: model.id, tier, ms: Date.now() - startedAt },
					"model responded",
				);
				return { text, model: model.id, finishReason: choice?.finish_reason ?? null };
			} catch (error) {
				this.recordFailure(model.id);
				lastError = error;
				const status = (error as { status?: unknown }).status;
				this.options.logger.warn(
					{ model: model.id, tier, status: typeof status === "number" ? status : undefined },
					"model failed, trying next",
				);
			}
		}

		if (lastError instanceof ProviderError) throw lastError;
		const status = (lastError as { status?: unknown })?.status;
		throw new ProviderError("All configured models failed", {
			status: typeof status === "number" ? status : undefined,
			retryable: status === 429 || (typeof status === "number" && status >= 500),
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
