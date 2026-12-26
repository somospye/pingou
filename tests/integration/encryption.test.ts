import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { silentLogger } from "@/core/logger";
import { DataCipher, setDataCipher } from "@/core/security/encryption";
import { enableEncryption, encryptExisting, encryptedTables } from "@/database/encryptExisting";
import { CommunityRepository } from "@/repositories/communityRepository";
import { JobRepository } from "@/repositories/jobRepository";
import { ModerationRepository } from "@/repositories/moderationRepository";
import { PingouRepository } from "@/repositories/pingouRepository";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { testCipher, testKey } from "../helpers/encryption";

const newKey = Buffer.alloc(32, 9);
const SECRET = "texto-privado";

describe("encrypted columns", () => {
	let database: TestDatabase;
	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(async () => database.close());
	afterEach(() => setDataCipher(testCipher));

	/** Todo lo que hay en la base tal como está en el disco. */
	async function rawDump(): Promise<string> {
		const parts: string[] = [];
		for (const { table } of encryptedTables()) {
			parts.push(JSON.stringify(await database.query(`SELECT * FROM "${table}"`)));
		}
		return parts.join("\n");
	}

	test("covers every column with text written by people", () => {
		const covered = Object.fromEntries(encryptedTables().map((t) => [t.table, t.columns.sort()]));
		expect(covered).toEqual({
			deleted_forum_posts: ["title"],
			mod_actions: ["extra", "reason"],
			pending_jobs: ["contact", "description", "requirements", "salary", "title"],
			pending_post_moves: ["reason"],
			pingou_channels: ["name", "summary"],
			pingou_events: ["text"],
			pingou_interventions: ["outcome_detail", "snippet"],
			pingou_lessons: ["target_name", "text"],
			pingou_messages: ["author_name", "channel_name", "content"],
			pingou_notes: ["owner_name", "text"],
			pingou_reminders: ["channel_name", "text", "user_name"],
			suggestions: ["content"],
		});
	});

	test("the database never holds the text, the repositories read it back", async () => {
		const pingou = new PingouRepository(database.db);
		const community = new CommunityRepository(database.db);
		const moderation = new ModerationRepository(database.db);
		const jobs = new JobRepository(database.db);
		await pingou.saveMessage({
			id: "m1",
			channelId: "c1",
			channelName: `${SECRET} canal`,
			authorId: "u1",
			authorName: `${SECRET} autor`,
			isBot: false,
			content: `${SECRET} mensaje`,
			replyTo: null,
			mentionsBot: false,
			isDm: false,
			createdAt: 1,
		});
		await pingou.insertNote({
			kind: "user",
			ownerId: "u1",
			ownerName: `${SECRET} autor`,
			text: `${SECRET} nota`,
			private: false,
			createdAt: 1,
		});
		await community.createSuggestion({
			messageId: "s1",
			channelId: "c1",
			userId: "u1",
			content: `${SECRET} sugerencia`,
		});
		const action = await moderation.create({
			type: "warn",
			targetUserId: "u1",
			moderatorId: "u2",
			guildId: "g",
			reason: `${SECRET} motivo`,
		});
		await jobs.createPending({
			id: "j1",
			userId: "u1",
			title: "t".repeat(255),
			description: `${SECRET} oferta`,
			requirements: `${SECRET} requisitos`,
			salary: null,
			contact: `${SECRET} contacto`,
		});

		const dump = await rawDump();
		expect(dump).toContain(testCipher.prefix);
		expect(dump).not.toContain(SECRET);

		expect((await pingou.getMessage("m1"))?.content).toBe(`${SECRET} mensaje`);
		expect((await pingou.userNotes("u1", false))[0]?.text).toBe(`${SECRET} nota`);
		expect((await community.findSuggestion("s1"))?.content).toBe(`${SECRET} sugerencia`);
		expect((await jobs.findPending("j1"))?.title).toBe("t".repeat(255));
		expect(action.reason).toBe(`${SECRET} motivo`);
		expect((await moderation.findById(action.id))?.extra).toBeNull();
	});

	test("encrypts what was stored before, in batches, only once", async () => {
		await database.query(
			`INSERT INTO suggestions (message_id, channel_id, user_id, content) SELECT 'old-' || g, 'c', 'u', 'idea vieja ' || g FROM generate_series(1, 501) g`,
		);
		expect(await encryptExisting(database.query, testCipher)).toBe(501);
		expect(await rawDump()).not.toContain("idea vieja");
		const community = new CommunityRepository(database.db);
		expect((await community.findSuggestion("old-501"))?.content).toBe("idea vieja 501");
		expect(await encryptExisting(database.query, testCipher)).toBe(0);
	});

	test("changing the key encrypts everything again and an unknown key stops it", async () => {
		const community = new CommunityRepository(database.db);
		await expect(enableEncryption([newKey], database.query, silentLogger)).rejects.toThrow(
			"otra clave",
		);
		await enableEncryption([newKey, testKey], database.query, silentLogger);
		expect(await rawDump()).not.toContain(testCipher.prefix);
		// La vieja ya no hace falta
		await enableEncryption([newKey], database.query, silentLogger);
		expect((await community.findSuggestion("old-7"))?.content).toBe("idea vieja 7");
		await encryptExisting(database.query, new DataCipher([testKey, newKey]));
	});

	test("without a key it warns and keeps working in plain text", async () => {
		const warnings: unknown[] = [];
		const logger = { ...silentLogger, warn: (m: unknown) => warnings.push(m) } as never;
		await enableEncryption([], database.query, logger);
		expect(String(warnings[0])).toContain("DATA_ENCRYPTION_KEY");
		const community = new CommunityRepository(database.db);
		await community.createSuggestion({
			messageId: "plain",
			channelId: "c",
			userId: "u",
			content: "sin cifrar",
		});
		const [row] = await database.query<{ content: string }>(
			"SELECT content FROM suggestions WHERE message_id = 'plain'",
		);
		expect(row?.content).toBe("sin cifrar");
	});
});

describe("searching encrypted history", () => {
	let database: TestDatabase;
	let repo: PingouRepository;
	beforeAll(async () => {
		database = await createTestDatabase();
		repo = new PingouRepository(database.db);
		// Más de una tanda, para probar que sigue buscando hacia atrás
		await database.query(
			`INSERT INTO pingou_messages (id, channel_id, channel_name, author_id, author_name, content, is_dm, created_at) SELECT 'm' || g, 'c1', 'chat', 'u' || (g % 3), 'Persona ' || (g % 3), CASE WHEN g = 1 THEN 'Aprendiendo KUBERNETES' WHEN g % 2 = 0 THEN 'uso docker 100%' ELSE 'charla' END, false, g FROM generate_series(1, 1200) g`,
		);
		await database.query(
			`INSERT INTO pingou_messages (id, channel_id, channel_name, author_id, author_name, content, is_dm, created_at) VALUES ('dm', 'privado', 'DM', 'u9', 'Zoe', 'kubernetes en privado', true, 2000)`,
		);
		await encryptExisting(database.query, testCipher);
	});
	afterAll(async () => database.close());

	const search = (words: string[], options: Record<string, unknown> = {}) =>
		repo.searchMessages({
			words,
			every: true,
			channelId: "c1",
			beforeN: Number.MAX_SAFE_INTEGER,
			limit: 8,
			...options,
		});

	test("finds old matches, ignores case and hides DMs from public channels", async () => {
		expect((await search(["kubernetes"])).map((m) => m.id)).toEqual(["m1"]);
		expect((await search(["kubernetes"], { channelId: "privado" })).map((m) => m.id)).toEqual([
			"dm",
			"m1",
		]);
		expect(await search(["inexistente"])).toEqual([]);
	});

	test("combines words from the text and the author, newest first", async () => {
		const rows = await search(["persona 1", "docker"]);
		expect(rows).toHaveLength(8);
		expect(rows.every((m) => m.authorName === "Persona 1")).toBe(true);
		expect(rows.map((m) => m.n)).toEqual(rows.map((m) => m.n).sort((a, b) => b - a));
		expect((await search(["kubernetes", "100%"], { every: false }))[0]?.content).toContain("100%");
	});

	test("knows people by their latest name", async () => {
		await repo.saveMessage({
			id: "renamed",
			channelId: "c1",
			channelName: "chat",
			authorId: "u1",
			authorName: "Nombre Nuevo",
			isBot: false,
			content: "hola",
			replyTo: null,
			mentionsBot: false,
			isDm: false,
			createdAt: 3000,
		});
		const people = await repo.knownPeople();
		expect(people).toHaveLength(3);
		expect(people).toContainEqual({ id: "u1", name: "Nombre Nuevo" });
		expect(await repo.findPerson("@nombre nuevo")).toEqual({ id: "u1", name: "Nombre Nuevo" });
		expect(await repo.findPerson("u2")).toEqual({ id: "u2", name: "Persona 2" });
		expect(await repo.findPerson("nadie")).toBeNull();
	});
});
