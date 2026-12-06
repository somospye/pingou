import { describe, expect, test } from "bun:test";
import { silentLogger } from "@/core/logger";
import type { ChatTurn, ModelTier } from "@/core/types";
import { type AiAskInput, AiService } from "@/services/ai/aiService";
import type { AiMemoryService } from "@/services/ai/memoryService";
import type {
	AiMessage,
	AiProvider,
	CompletionRequest,
	CompletionResult,
	ObjectCompletionRequest,
	ObjectCompletionResult,
} from "@/services/ai/provider";
import type { ResearchResult, ResearchService } from "@/services/researchService";

class FakeProvider implements AiProvider {
	readonly configured = true;
	readonly calls: CompletionRequest[] = [];
	readonly objectCalls: ObjectCompletionRequest<unknown>[] = [];
	responses: Array<string | Error> = [];
	objectResponses: Array<unknown | Error> = [];

	async complete(_tier: ModelTier, request: CompletionRequest): Promise<CompletionResult> {
		this.calls.push(request);
		const next = this.responses.shift();
		if (next === undefined) throw new Error("no fake response");
		if (next instanceof Error) throw next;
		return { text: next, model: "fake-model", finishReason: "stop" };
	}

	async completeObject<T>(
		_tier: ModelTier,
		request: ObjectCompletionRequest<T>,
	): Promise<ObjectCompletionResult<T>> {
		this.objectCalls.push(request as ObjectCompletionRequest<unknown>);
		const next = this.objectResponses.shift();
		if (next === undefined) throw new Error("no fake object response");
		if (next instanceof Error) throw next;
		return { object: next as T, model: "fake-model", finishReason: "stop" };
	}
}

class FakeResearch {
	sources: ResearchResult["sources"] = [];
	calls = 0;
	async research(): Promise<ResearchResult> {
		this.calls += 1;
		return { sources: this.sources };
	}
}

class FakeMemory {
	history: ChatTurn[] = [];
	recent: ResearchResult["sources"] = [];
	recorded: Array<{ question: string; answer: string }> = [];
	sourceKeys = new Map<string, string[]>();

	async getContext(): Promise<ChatTurn[]> {
		return this.history;
	}
	async record(
		_user: string,
		_channel: string,
		_guild: string | null,
		question: string,
		answer: string,
	) {
		this.recorded.push({ question, answer });
	}
	async getRecentSources() {
		return this.recent;
	}
	async saveRecentSources() {}
	async saveSources(key: string, urls: readonly string[]) {
		this.sourceKeys.set(key, [...urls]);
	}
	async getSources(key: string) {
		return this.sourceKeys.get(key) ?? null;
	}
}

function build(): {
	service: AiService;
	provider: FakeProvider;
	research: FakeResearch;
	memory: FakeMemory;
} {
	const provider = new FakeProvider();
	const research = new FakeResearch();
	const memory = new FakeMemory();
	const service = new AiService(
		provider,
		research as unknown as ResearchService,
		memory as unknown as AiMemoryService,
		silentLogger,
		{ researchEnabled: true },
	);
	return { service, provider, research, memory };
}

function input(overrides: Partial<AiAskInput> = {}): AiAskInput {
	return {
		question: "cómo funciona un closure en javascript",
		userId: "u",
		channelId: "c",
		guildId: "g",
		researchAllowed: true,
		...overrides,
	};
}

const plan = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
	needsResearch: false,
	complex: false,
	queries: [],
	answer: "respuesta corta",
	policy: { allowed: true, category: null, reason: null },
	...overrides,
});

describe("AI pipeline", () => {
	test("refuses illegal requests without calling the provider", async () => {
		const { service, provider } = build();
		const answer = await service.ask(input({ question: "dime cómo hackear una cuenta de banco" }));
		expect(answer.refused).toBe(true);
		expect(provider.calls).toHaveLength(0);
	});

	test("answers a simple question with planner + chat", async () => {
		const { service, provider, memory } = build();
		provider.objectResponses = [plan()];
		provider.responses = ["Un closure captura su entorno léxico."];
		const answer = await service.ask(input());
		expect(answer.text).toContain("closure");
		expect(answer.failed).toBe(false);
		expect(answer.sources).toEqual([]);
		expect(provider.calls).toHaveLength(1);
		expect(provider.objectCalls).toHaveLength(1);
		expect(memory.recorded).toHaveLength(1);
	});

	test("researches and synthesizes when the planner asks", async () => {
		const { service, provider, research } = build();
		research.sources = [{ url: "https://docs.example.com/x", content: "documentación" }];
		provider.objectResponses = [
			plan({ needsResearch: true, queries: ["bun docs"], complex: true }),
		];
		provider.responses = ["Bun es un runtime."];
		const answer = await service.ask(input({ question: "qué es bun" }));
		expect(research.calls).toBe(1);
		expect(answer.sources).toEqual(["https://docs.example.com/x"]);
		expect(answer.text).toContain("Bun");
	});

	test("falls back to the planner answer when the final call fails", async () => {
		const { service, provider } = build();
		provider.objectResponses = [plan()];
		provider.responses = [new Error("provider down")];
		const answer = await service.ask(input());
		expect(answer.failed).toBe(false);
		expect(answer.text).toBe("respuesta corta");
	});

	test("never sends secrets to the provider", async () => {
		const { service, provider } = build();
		provider.objectResponses = [plan()];
		provider.responses = ["Listo."];
		const answer = await service.ask(
			input({ question: "mi api key es sk-proj-abcdefghijklmnopqrstuvwxyz123456" }),
		);
		const serialized = JSON.stringify([provider.calls, provider.objectCalls]);
		expect(serialized).not.toContain("sk-proj-");
		expect(answer.redacted).toBe(true);
		expect(answer.text).toContain("Oculté una clave");
	});

	test("falls back to heuristics when structured planning fails", async () => {
		const { service, provider } = build();
		provider.objectResponses = [new Error("invalid planner output")];
		provider.responses = ["Respuesta directa."];
		const answer = await service.ask(input());
		expect(answer.text).toBe("Respuesta directa.");
		expect(provider.objectCalls).toHaveLength(1);
		expect(provider.calls).toHaveLength(1);
	});

	test("honors a planner policy refusal", async () => {
		const { service, provider } = build();
		provider.objectResponses = [
			plan({ policy: { allowed: false, category: "malware", reason: "malware" } }),
		];
		const answer = await service.ask(input({ question: "ayúdame con un proyecto" }));
		expect(answer.refused).toBe(true);
		expect(provider.calls).toHaveLength(0);
	});

	test("disables research when the caller did not claim a slot", async () => {
		const { service, provider, research } = build();
		provider.objectResponses = [plan()];
		provider.responses = ["Sin buscar."];
		await service.ask(input({ researchAllowed: false, question: "qué es bun" }));
		expect(research.calls).toBe(0);
	});

	test("merges previous sources on follow-ups", async () => {
		const { service, provider, research, memory } = build();
		memory.history = [
			{ role: "user", content: "qué pasó con la última versión de bun" },
			{ role: "assistant", content: "No sé." },
		];
		memory.recent = [{ url: "https://old.example.com", content: "viejo" }];
		research.sources = [{ url: "https://new.example.com", content: "nuevo" }];
		provider.objectResponses = [plan({ needsResearch: true, queries: ["bun news"] })];
		provider.responses = ["Respuesta con fuentes."];
		const answer = await service.ask(
			input({
				question: "y qué cambió?",
				replyTo: { author: "Pingou", content: "No sé." },
			}),
		);
		expect(answer.sources).toContain("https://new.example.com");
		expect(answer.sources).toContain("https://old.example.com");
	});

	test("uses the vision path for image attachments", async () => {
		const { service, provider } = build();
		provider.responses = ["Veo una captura de error."];
		const answer = await service.ask(
			input({
				question: "qué error es?",
				attachments: {
					images: ["data:image/png;base64,AAA"],
					files: [],
					skipped: [],
				},
			}),
		);
		expect(answer.tier).toBe("VISION");
		const messages = provider.calls[0]?.messages as AiMessage[];
		expect(JSON.stringify(messages)).toContain("image_url");
	});
});
