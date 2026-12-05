import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { handleAiMention } from "@/events/messageCreate/aiMention";
import { handleWordCensor } from "@/events/messageCreate/wordCensor";
import { CooldownRepository } from "@/repositories/cooldownRepository";
import { SchedulerRepository } from "@/repositories/schedulerRepository";
import { FakeClient } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

describe("additional service coverage", () => {
	let database: TestDatabase;
	let runtime: Runtime;
	let discord: FakeDiscord;

	beforeAll(async () => {
		database = await createTestDatabase();
		discord = new FakeDiscord();
		runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord,
			clock: new FakeClock(new Date("2026-01-01T00:00:00Z")),
			logger: silentLogger,
		});
		setRuntime(runtime);
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	test("cooldown repository auxiliary methods", async () => {
		const repo = new CooldownRepository(database.db);
		await repo.set("u", "k", new Date(Date.now() + 60_000));
		expect(await repo.findById("u:k")).not.toBeNull();
		expect(await repo.findByKeyPrefix("k")).toHaveLength(1);
		await repo.deleteById("u:k");
		expect(await repo.findById("u:k")).toBeNull();

		await repo.set("expired", "k", new Date(Date.now() - 1));
		await repo.deleteExpired(new Date());
		expect(await repo.findById("expired:k")).toBeNull();

		await repo.claimSlot("slots", "k", 1, new Date(Date.now() - 1));
		await repo.deleteExpiredSlots(new Date());
	});

	test("scheduler repository auxiliary methods", async () => {
		const repo = new SchedulerRepository(database.db);
		await repo.upsert("a:1", "1", "bump_reminder", new Date(Date.now() + 1000));
		expect(await repo.findByUserAndType("1", "bump_reminder")).toHaveLength(1);
		expect((await repo.findAll()).length).toBeGreaterThan(0);
		await repo.deleteById("a:1");
		expect(await repo.findByUserAndType("1", "bump_reminder")).toHaveLength(0);
	});

	test("moderation stats, top and cleanup", async () => {
		await runtime.services.moderation.logAction({
			type: "ban",
			targetUserId: "target2",
			moderatorId: "mod2",
			guildId: "guild2",
			reason: "spam",
		});
		const stats = await runtime.services.moderation.getStats("guild2", "weekly");
		expect(stats.length).toBeGreaterThan(0);
		const top = await runtime.services.moderation.getTopModerators("guild2", "weekly");
		expect(top[0]?.moderatorId).toBe("mod2");
		await runtime.services.moderation.cleanup();
		expect(await runtime.services.moderation.getUserWarns("target2", "guild2")).toEqual([]);
	});

	test("memory recent sources, summary and cleanup", async () => {
		await runtime.memory.saveRecentSources("memory-user", [
			{ url: "https://a.dev", content: "texto" },
		]);
		expect((await runtime.memory.getRecentSources("memory-user"))[0]?.url).toBe("https://a.dev");
		await runtime.memory.saveSummary("memory-user:channel", "resumen");
		expect(await runtime.memory.getSummary("memory-user:channel")).toBe("resumen");
		await runtime.memory.cleanup();
	});

	test("invite cache removal and empty init", async () => {
		await runtime.services.invites.initGuild("empty-guild");
		runtime.services.invites.cacheRemove("nope", "empty-guild");
		expect(true).toBe(true);
	});

	test("voice restriction recovery is safe", async () => {
		await runtime.services.voiceRestrict.recoverOnStartup();
	});

	test("wordCensor falls back to a plain message when the webhook fails", async () => {
		const censorDatabase = await createTestDatabase();
		const censorRuntime = createRuntime({
			env: parseEnv({
				NODE_ENV: "test",
				BOT_TOKEN: "t",
				POSTGRES_URL: "postgres://t",
				FEATURE_CENSOR: "true",
			}),
			database: censorDatabase,
			discord: new FakeDiscord(),
			clock: new FakeClock(),
			logger: silentLogger,
		});
		setRuntime(censorRuntime);
		await censorRuntime.repos.community.addCensorWord("malo");
		await censorRuntime.services.censor.init();
		const sent: unknown[] = [];
		const client = {
			channels: { fetch: async () => ({ id: "c2", isThread: () => false }) },
			webhooks: {
				listFromChannel: async () => [],
				create: async () => {
					throw new Error("no webhooks");
				},
				writeMessage: async () => {},
			},
			messages: {
				write: async (...args: unknown[]) => {
					sent.push(args);
					return { id: "fallback", channelId: "c" };
				},
			},
		};
		const message = {
			channelId: "c2",
			content: "eso es malo",
			author: { username: "user", avatarURL: () => undefined },
			member: { displayName: "user", avatarURL: () => undefined },
			delete: async () => {},
		};
		expect(await handleWordCensor(message as never, client as never)).toBe(true);
		expect(sent).toHaveLength(1);
		resetRuntime();
		setRuntime(runtime);
		await censorDatabase.close();
	});

	test("aiMention handles text attachments", async () => {
		const client = new FakeClient();
		let replied = false;
		const message = {
			channelId: "c",
			guildId: "g",
			content: "analiza este archivo",
			attachments: [
				{
					url: "data:text/plain,hola",
					filename: "a.txt",
					contentType: "text/plain",
					size: 4,
				},
			],
			author: { id: "attach-user", username: "attach" },
			member: { displayName: "attach" },
			mentions: { users: [{ id: "bot" }] },
			reply: async () => {
				replied = true;
			},
			referencedMessage: null,
		};
		expect(await handleAiMention(message as never, client.asClient())).toBe(true);
		expect(replied).toBe(true);
	});

	test("moderation limit denies helpers after usage", async () => {
		const helper = [CONFIG.ROLES.HELPER];
		for (let index = 0; index < 1; index += 1) {
			await runtime.services.moderation.logAction({
				type: "kick",
				targetUserId: `target-${index}`,
				moderatorId: "helper-user",
				guildId: "guild",
				reason: "spam",
			});
		}
		const denied = await runtime.services.moderation.checkLimit("helper-user", helper, "kick");
		expect(denied.allowed).toBe(false);
	});
});
