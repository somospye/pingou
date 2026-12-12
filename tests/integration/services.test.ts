import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { FakeClock } from "@/core/clock";
import { CommunityRepository } from "@/repositories/communityRepository";
import { AdGuardService } from "@/services/adGuardService";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

describe("adGuard", () => {
	let database: TestDatabase;
	let service: AdGuardService;

	beforeAll(async () => {
		database = await createTestDatabase();
		service = new AdGuardService(new CommunityRepository(database.db), new FakeClock());
	});

	afterAll(async () => {
		await database.close();
	});

	test("normalizes links, mentions and punctuation", () => {
		const normalized = service.normalize("Hola!!! https://x.dev <@123> **MUNDO**");
		expect(normalized).toBe("hola mundo");
	});

	test("detects exact reposts and similar content", async () => {
		await service.recordPost("u", "c", "Busco desarrollador React para proyecto web");
		expect(
			await service.checkRepost("u", "c", "Busco desarrollador React para proyecto web"),
		).not.toBeNull();
		expect(
			await service.checkRepost("u", "c", "Busco desarrollador React para un proyecto web"),
		).not.toBeNull();
		expect(await service.checkRepost("u", "c", "Vendo una bicicleta")).toBeNull();
		expect(
			await service.checkRepost("other", "c", "Busco desarrollador React para proyecto"),
		).toBeNull();
	});

	test("similarity is symmetric and bounded", () => {
		expect(service.jaccardSimilarity("a b c", "a b c")).toBe(1);
		expect(service.jaccardSimilarity("a b", "c d")).toBe(0);
		expect(service.jaccardSimilarity("", "a")).toBe(0);
	});
});
