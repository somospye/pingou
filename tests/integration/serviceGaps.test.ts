import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const USER = "123456789012345678";

describe("service gaps", () => {
	let database: TestDatabase;
	let runtime: Runtime;
	let discord: FakeDiscord;
	let clock: FakeClock;

	beforeAll(async () => {
		database = await createTestDatabase();
		discord = new FakeDiscord();
		clock = new FakeClock(new Date("2026-01-01T00:00:00Z"));
		runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord,
			clock,
			logger: silentLogger,
		});
		setRuntime(runtime);
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	test("voice mute expires through the scheduler", async () => {
		await runtime.services.moderation.scheduleVoiceMuteExpiry(USER, "guild", 60);
		await runtime.services.scheduler.runDue();
		expect(discord.voiceMutes).toHaveLength(0);

		clock.advance(60_000);
		await runtime.services.scheduler.runDue();
		expect(discord.voiceMutes).toEqual([{ guildId: "guild", userId: USER, muted: false }]);
	});

	test("restriction expires through the scheduler", async () => {
		await runtime.services.moderation.scheduleRestrictExpiry(
			USER,
			"guild",
			CONFIG.RESTRICTIONS.VOZ,
			30,
		);
		clock.advance(30_000);
		await runtime.services.scheduler.runDue();
		expect(
			discord.roles.some(
				(entry) => entry.action === "remove" && entry.roleId === CONFIG.RESTRICTIONS.VOZ,
			),
		).toBe(true);
	});

	test("expiry jobs with a broken payload are ignored", async () => {
		await database.db.execute(
			`INSERT INTO schedules (id, user_id, job_type, payload, expires_at)
			 VALUES ('mute_expire:bad', '${USER}', 'mute_expire', 'not-json', now() - interval '1 minute')`,
		);
		await database.db.execute(
			`INSERT INTO schedules (id, user_id, job_type, payload, expires_at)
			 VALUES ('restrict_expire:bad', '${USER}', 'restrict_expire', '{"guildId":"guild"}', now() - interval '1 minute')`,
		);
		await expect(runtime.services.scheduler.runDue()).resolves.toBeUndefined();
	});

	test("rate limit cleanup removes expired rows", async () => {
		await runtime.services.rateLimit.claim(USER, "cleanup", 1, 1);
		clock.advance(5_000);
		await runtime.services.rateLimit.cleanup(silentLogger);
		expect(await runtime.services.rateLimit.claim(USER, "cleanup", 1, 60)).toEqual({ ok: true });
	});

	test("reputation role sync handles a missing member", async () => {
		const result = await runtime.services.reputation.addRep("guild", "ghost", "giver", 1, "ayuda");
		expect(result.addedRoles).toEqual([]);
		expect(result.removedRoles).toEqual([]);
	});

	test("reputation announces role down and logs failures", async () => {
		await runtime.services.reputation.announceRoleDown("channel", USER, ["role"], 2);
		expect(discord.messages.some((entry) => entry.channelId === "channel")).toBe(true);

		discord.sendMessage = async () => {
			throw new Error("closed");
		};
		await expect(
			runtime.services.reputation.sendLogRep({
				giverId: "g",
				giverName: "g",
				receiverId: USER,
				receiverName: "u",
				points: 1,
				newRoles: [],
			}),
		).resolves.toBeUndefined();
	});

	test("move post fails cleanly when the starter message is missing", async () => {
		const moved = await runtime.services.movePost.executeMove({
			threadId: "missing",
			threadName: "post",
			sourceForumId: "forum",
			targetForumId: "forum2",
			reason: "mejor foro",
			movedById: USER,
		});
		expect(moved.id).toStartWith("thread-");
	});

	test("invite service tolerates a failing Discord API", async () => {
		discord.listInvites = async () => {
			throw new Error("down");
		};
		await expect(runtime.services.invites.initGuild("broken")).resolves.toBeUndefined();
		expect(await runtime.services.invites.detectUsedInvite("broken")).toBeNull();
	});

	test("censor imports the legacy file when the table is empty", async () => {
		const legacyDatabase = await createTestDatabase();
		const { CensorService } = await import("@/services/censorService");
		const { CommunityRepository } = await import("@/repositories/communityRepository");
		const dir = await mkdtemp(join(tmpdir(), "pingou-censor-"));
		const path = join(dir, "legacy.json");
		await writeFile(path, JSON.stringify(["malo", "otro"]));
		const service = new CensorService(
			new CommunityRepository(legacyDatabase.db),
			silentLogger,
			path,
		);
		await service.init();
		expect(service.list).toContain("malo");
		expect(service.censor("eso es malo")).not.toBeNull();
		await rm(dir, { recursive: true, force: true });
		await legacyDatabase.close();
	});

	test("censor handles a corrupt legacy file", async () => {
		const legacyDatabase = await createTestDatabase();
		const { CensorService } = await import("@/services/censorService");
		const { CommunityRepository } = await import("@/repositories/communityRepository");
		const dir = await mkdtemp(join(tmpdir(), "pingou-censor-"));
		const path = join(dir, "broken.json");
		await writeFile(path, "{not json");
		const service = new CensorService(
			new CommunityRepository(legacyDatabase.db),
			silentLogger,
			path,
		);
		await service.init();
		expect(service.list).toEqual([]);
		await rm(dir, { recursive: true, force: true });
		await legacyDatabase.close();
	});

	test("ad guard cleanup drops posts outside the window", async () => {
		await database.db.execute(
			`INSERT INTO ad_posts (user_id, channel_id, content_hash, normalized_content, created_at)
			 VALUES ('${USER}', 'old-channel', 'hash', 'vieja', '2025-01-01T00:00:00Z')`,
		);
		await runtime.services.adGuard.cleanup();
		const rows = await database.db.execute(
			`SELECT count(*)::int AS total FROM ad_posts WHERE channel_id = 'old-channel'`,
		);
		expect((rows.rows[0] as { total: number }).total).toBe(0);
	});
});
