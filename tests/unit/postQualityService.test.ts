import { describe, expect, test } from "bun:test";
import { silentLogger } from "@/core/logger";
import type { AiProvider, ObjectCompletionRequest } from "@/services/ai/provider";
import { PostQualityService } from "@/services/postQualityService";

class FakeProvider implements AiProvider {
	readonly configured = true;
	readonly calls: ObjectCompletionRequest<unknown>[] = [];
	response: unknown = { quality: "specific", reason: "tiene contexto" };
	error: Error | null = null;

	async complete(): Promise<never> {
		throw new Error("not used");
	}

	async completeObject<T>(_tier: never, request: ObjectCompletionRequest<T>) {
		this.calls.push(request as ObjectCompletionRequest<unknown>);
		if (this.error) throw this.error;
		return { object: this.response as T, model: "fake", finishReason: "stop" };
	}
}

describe("post quality service", () => {
	test("does not call the model for clear posts", async () => {
		const provider = new FakeProvider();
		const service = new PostQualityService(provider, silentLogger);
		expect(await service.classify({ title: "Error TS2339 en Next.js" })).toBe("specific");
		expect(await service.classify({ title: "ayuda" })).toBe("vague");
		expect(provider.calls).toHaveLength(0);
	});

	test("uses the model only for ambiguous posts", async () => {
		const provider = new FakeProvider();
		const service = new PostQualityService(provider, silentLogger);
		const quality = await service.classify({ title: "Mi proyecto", body: "Tengo una duda" });
		expect(quality).toBe("specific");
		expect(provider.calls).toHaveLength(1);
		expect(provider.calls[0]?.timeoutMs).toBe(4_000);
	});

	test("keeps the baseline when the model fails", async () => {
		const provider = new FakeProvider();
		provider.error = new Error("timeout");
		const service = new PostQualityService(provider, silentLogger);
		expect(await service.classify({ title: "Mi proyecto", body: "Tengo una duda" })).toBe(
			"unclear",
		);
	});

	test("skips the model when AI is not configured", async () => {
		const provider = new FakeProvider();
		(provider as { configured: boolean }).configured = false;
		const service = new PostQualityService(provider, silentLogger);
		expect(await service.classify({ title: "Mi proyecto", body: "Tengo una duda" })).toBe(
			"unclear",
		);
		expect(provider.calls).toHaveLength(0);
	});
});
