import { describe, expect, test } from "bun:test";
import { silentLogger } from "@/core/logger";
import { AiSdkProvider, type GenerateFn, type GenerateOptions } from "@/services/ai/provider";

const options = {
	apiKey: "test",
	baseUrl: "https://example.invalid/v1",
	models: {
		FAST: [{ id: "fast-1" }, { id: "fast-2" }],
		COMPLEX: [{ id: "complex-1" }],
		VISION: [{ id: "vision-1" }],
	},
	timeouts: { FAST: 1000, COMPLEX: 1000, VISION: 1000 },
	logger: silentLogger,
};

function modelId(options: GenerateOptions): string {
	return String((options.model as { modelId?: string }).modelId ?? "unknown");
}

describe("AI SDK provider", () => {
	test("falls back to the next model", async () => {
		const calls: string[] = [];
		const generate: GenerateFn = async (request) => {
			const id = modelId(request);
			calls.push(id);
			if (id === "fast-1") throw new Error("rate limited");
			return { text: "ok", finishReason: "stop" };
		};
		const provider = new AiSdkProvider(options, generate);
		const result = await provider.complete("FAST", {
			messages: [{ role: "user", content: "hola" }],
			maxTokens: 10,
			temperature: 0,
		});
		expect(result.model).toBe("fast-2");
		expect(calls).toEqual(["fast-1", "fast-2"]);
	});

	test("passes the JSON response format and text messages", async () => {
		let captured: GenerateOptions | undefined;
		const provider = new AiSdkProvider(options, async (request) => {
			captured = request;
			return { text: "{}", finishReason: "stop" };
		});
		await provider.complete("FAST", {
			messages: [
				{ role: "system", content: "sistema" },
				{ role: "user", content: "hola" },
			],
			maxTokens: 10,
			temperature: 0.2,
			json: true,
		});
		expect(captured?.responseFormat).toEqual({ type: "json" });
		expect(captured?.maxOutputTokens).toBe(10);
		expect(captured?.temperature).toBe(0.2);
		expect(captured?.messages).toEqual([
			{ role: "system", content: "sistema" },
			{ role: "user", content: "hola" },
		]);
	});

	test("converts image parts to AI SDK parts", async () => {
		let captured: GenerateOptions | undefined;
		const provider = new AiSdkProvider(options, async (request) => {
			captured = request;
			return { text: "ok", finishReason: "stop" };
		});
		await provider.complete("VISION", {
			messages: [
				{
					role: "user",
					content: [
						{ type: "text", text: "mirá" },
						{ type: "image_url", image_url: { url: "data:image/png;base64,AAA" } },
					],
				},
			],
			maxTokens: 10,
			temperature: 0,
		});
		expect(captured?.messages[0]).toEqual({
			role: "user",
			content: [
				{ type: "text", text: "mirá" },
				{ type: "image", image: "data:image/png;base64,AAA" },
			],
		});
	});

	test("skips empty responses", async () => {
		const provider = new AiSdkProvider(options, async () => ({
			text: "   ",
			finishReason: "stop",
		}));
		await expect(
			provider.complete("COMPLEX", {
				messages: [{ role: "user", content: "hola" }],
				maxTokens: 10,
				temperature: 0,
			}),
		).rejects.toThrow();
	});

	test("opens the circuit after repeated failures", async () => {
		let calls = 0;
		const provider = new AiSdkProvider(
			{ ...options, failureThreshold: 1, cooldownMs: 60_000 },
			async () => {
				calls += 1;
				throw new Error("down");
			},
		);
		for (let index = 0; index < 2; index += 1) {
			await expect(
				provider.complete("FAST", {
					messages: [{ role: "user", content: "hola" }],
					maxTokens: 10,
					temperature: 0,
				}),
			).rejects.toThrow();
		}
		expect(calls).toBe(2);
	});

	test("is unconfigured without a key", async () => {
		const provider = new AiSdkProvider({ ...options, apiKey: undefined });
		expect(provider.configured).toBe(false);
		await expect(
			provider.complete("FAST", {
				messages: [{ role: "user", content: "hola" }],
				maxTokens: 10,
				temperature: 0,
			}),
		).rejects.toThrow("not configured");
	});
});
