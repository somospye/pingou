import { describe, expect, test } from "bun:test";
import { FakeClock } from "@/core/clock";
import type { AiSource } from "@/core/types";
import type { AiRepository, AiTurnRow } from "@/repositories/aiRepository";
import { AiMemoryService } from "@/services/ai/memoryService";

class FakeAiRepository {
	turns: AiTurnRow[] = [];
	recent: AiSource[] = [];
	sources = new Map<string, { urls: string[]; expiresAt: Date }>();

	async addTurns(
		_user: string,
		_channel: string | null,
		_guild: string | null,
		turns: Array<{ role: "user" | "assistant"; content: string }>,
	) {
		for (const turn of turns) {
			this.turns.push({ ...turn, createdAt: new Date() });
		}
	}
	async findRecent(): Promise<AiTurnRow[]> {
		return this.turns;
	}
	async deleteByUser(): Promise<number> {
		const count = this.turns.length;
		this.turns = [];
		return count;
	}
	async deleteOlderThan(): Promise<void> {}
	async cleanup(): Promise<void> {}
	async saveRecentSources(_user: string, sources: readonly AiSource[]) {
		this.recent = [...sources];
	}
	async getRecentSources() {
		return this.recent;
	}
	async saveSources(key: string, urls: readonly string[], expiresAt: Date) {
		this.sources.set(key, { urls: [...urls], expiresAt });
	}
	async getSources(key: string) {
		return this.sources.get(key)?.urls ?? null;
	}
	async getSummary() {
		return null;
	}
	async upsertSummary() {}
}

describe("AI memory", () => {
	test("redacts secrets before storing", async () => {
		const repo = new FakeAiRepository();
		const memory = new AiMemoryService(repo as unknown as AiRepository, new FakeClock());
		await memory.record(
			"u",
			"c",
			"g",
			"mi token es sk-proj-abcdefghijklmnopqrstuvwxyz123456",
			"ok",
		);
		const context = await memory.getContext("u", "c");
		expect(context[0]?.content).toContain("[CLAVE REDACTADA]");
		expect(context[0]?.content).not.toContain("sk-proj-");
	});

	test("forgets all user history", async () => {
		const repo = new FakeAiRepository();
		const memory = new AiMemoryService(repo as unknown as AiRepository, new FakeClock());
		await memory.record("u", "c", "g", "hola", "hola!");
		expect(await memory.forget("u")).toBe(2);
		expect(await memory.getContext("u", "c")).toEqual([]);
	});

	test("stores and retrieves source keys", async () => {
		const repo = new FakeAiRepository();
		const memory = new AiMemoryService(repo as unknown as AiRepository, new FakeClock());
		await memory.saveSources("abcdef12", ["https://a.dev"]);
		expect(await memory.getSources("abcdef12")).toEqual(["https://a.dev"]);
	});
});
