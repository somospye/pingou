import { describe, expect, test } from "bun:test";
import { silentLogger } from "@/core/logger";
import { OpenAiProvider } from "@/services/ai/provider";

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

describe("AI provider", () => {
	test("falls back to the next model", async () => {
		const calls: string[] = [];
		const provider = new OpenAiProvider(options, async (params) => {
			const model = String(params["model"]);
			calls.push(model);
			if (model === "fast-1") throw new Error("rate limited");
			return { choices: [{ message: { content: "ok" }, finish_reason: "stop" }] };
		});
		const result = await provider.complete("FAST", {
			messages: [{ role: "user", content: "hola" }],
			maxTokens: 10,
			temperature: 0,
		});
		expect(result.model).toBe("fast-2");
		expect(calls).toEqual(["fast-1", "fast-2"]);
	});

	test("skips empty responses", async () => {
		const provider = new OpenAiProvider(options, async () => ({
			choices: [{ message: { content: "   " }, finish_reason: "stop" }],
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
		const provider = new OpenAiProvider(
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
		const provider = new OpenAiProvider({ ...options, apiKey: undefined });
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
