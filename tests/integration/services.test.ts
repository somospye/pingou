import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { FakeClock } from "@/core/clock";
import { silentLogger } from "@/core/logger";
import { CommunityRepository } from "@/repositories/communityRepository";
import { AdGuardService } from "@/services/adGuardService";
import { CensorService } from "@/services/censorService";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

describe("adGuard", () => {
	let database: TestDatabase;
	let service: AdGuardService;

	beforeAll(async () => {
		database = await createTestDatabase();
		service = new AdGuardService(new CommunityRepository(database.db), new FakeClock(), "secreto");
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

	test("stores keyed word hashes, never the text", async () => {
		await service.recordPost("privacy", "c", "Vendo laptop gamer barata");
		const [row] = await new CommunityRepository(database.db).findRecentAdPosts(
			"privacy",
			"c",
			new Date(0),
		);
		expect(row?.wordHashes.split(" ")).toHaveLength(4);
		for (const word of ["vendo", "laptop", "gamer", "barata"]) {
			expect(row?.wordHashes).not.toContain(word);
			expect(row?.contentHash).not.toContain(word);
		}
		// Sin la clave no se pueden reproducir los hashes
		const other = new AdGuardService(new CommunityRepository(database.db), new FakeClock(), "otra");
		expect(other.wordHashes("vendo")).not.toBe(service.wordHashes("vendo"));
	});

	test("similarity is symmetric and bounded", () => {
		expect(service.jaccardSimilarity("a b c", "a b c")).toBe(1);
		expect(service.jaccardSimilarity("a b", "c d")).toBe(0);
		expect(service.jaccardSimilarity("", "a")).toBe(0);
	});
});

describe("censor", () => {
	let database: TestDatabase;
	let service: CensorService;

	beforeAll(async () => {
		database = await createTestDatabase();
		service = new CensorService(
			new CommunityRepository(database.db),
			silentLogger,
			"./does-not-exist.json",
		);
		await service.init();
		await service.addWord("malo");
	});

	afterAll(async () => {
		await database.close();
	});

	test("censors a plain word", () => {
		const censored = service.censor("eso es malo");
		expect(censored).toBe("eso es m\\*\\*o");
	});

	test("censors leet and accents", () => {
		expect(service.censor("m4l0")).toBe("m\\*\\*0");
		expect(service.censor("MALOS")).toBe("M\\*\\*\\*S");
	});

	test("returns null when clean", () => {
		expect(service.censor("todo bien")).toBeNull();
	});

	test("does not add duplicates", async () => {
		expect(await service.addWord("malo")).toBe(false);
		expect(await service.addWord("MALO")).toBe(false);
	});
});
