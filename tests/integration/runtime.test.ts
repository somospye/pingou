import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

describe("runtime services", () => {
	let database: TestDatabase;
	let discord: FakeDiscord;
	let clock: FakeClock;
	let runtime: Runtime;

	beforeAll(async () => {
		database = await createTestDatabase();
		discord = new FakeDiscord();
		clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
		runtime = createRuntime({
			env: parseEnv({
				NODE_ENV: "test",
				BOT_TOKEN: "token",
				POSTGRES_URL: "postgres://test",
				AI_API_KEY: "test-key",
			}),
			database,
			discord,
			clock,
			logger: silentLogger,
		});
	});

	afterAll(async () => {
		await database.close();
	});

	test("moderation: tier limits and audit log", async () => {
		const helper = [CONFIG.ROLES.HELPER];
		expect(runtime.services.moderation.tier(helper)).toBe("helper");
		expect(runtime.services.moderation.weight(helper)).toBe(1);

		const allowed = await runtime.services.moderation.checkLimit("helper", helper, "ban");
		expect(allowed.allowed).toBe(true);
		expect(allowed.remaining).toBe(1);

		const action = await runtime.services.moderation.logAction({
			type: "warn",
			targetUserId: "target",
			moderatorId: "helper",
			guildId: "guild",
			reason: "spam",
		});
		expect(action.id).toBeGreaterThan(0);
		await runtime.services.moderation.sendAuditLog({
			caseId: action.id,
			type: "warn",
			targetUserId: "target",
			targetTag: "target",
			moderatorId: "helper",
			moderatorTag: "helper",
			reason: "spam",
		});
		expect(discord.messages.some((message) => message.channelId === CONFIG.CHANNELS.MOD_LOG)).toBe(
			true,
		);
		expect((await runtime.services.moderation.getUserCases("target", "guild")).length).toBe(1);
		expect(await runtime.services.moderation.getUserWarns("target", "guild")).toHaveLength(1);
	});

	test("reputation: grants points and syncs roles", async () => {
		discord.members.set(`guild:receiver`, {
			id: "receiver",
			username: "receiver",
			displayName: "receiver",
			roles: [CONFIG.ROLES.NOVATO],
		});
		const result = await runtime.services.reputation.addRep(
			"guild",
			"receiver",
			"giver",
			1,
			"ayuda",
		);
		expect(result.points).toBe(1);
		expect(result.addedRoles).toContain(CONFIG.REP_TIERS[0]?.roleId ?? "");
		expect(discord.roles.some((entry) => entry.action === "add")).toBe(true);
		expect(
			discord.roles.some(
				(entry) => entry.roleId === CONFIG.ROLES.NOVATO && entry.action === "remove",
			),
		).toBe(true);

		const removed = await runtime.services.reputation.removeRep(
			"guild",
			"receiver",
			"giver",
			1,
			"manual",
		);
		expect(removed.points).toBe(0);
	});

	test("invites: init, detect and track", async () => {
		discord.invites.set("guild", [
			{ code: "abc", uses: 1, inviterId: "inviter", maxUses: 0, maxAge: 0 },
		]);
		await runtime.services.invites.initGuild("guild");
		discord.invites.set("guild", [
			{ code: "abc", uses: 2, inviterId: "inviter", maxUses: 0, maxAge: 0 },
		]);
		const used = await runtime.services.invites.detectUsedInvite("guild");
		expect(used?.code).toBe("abc");
		expect((await runtime.repos.invites.findByInviter("inviter", "guild"))[0]?.uses).toBe(2);
		await runtime.services.invites.trackCreated("new", "inviter", "guild");
		expect(
			(await runtime.repos.invites.findByInviter("inviter", "guild")).some((i) => i.code === "new"),
		).toBe(true);
	});

	test("jobs: pending flow and priority role", async () => {
		await runtime.services.jobs.createPending({
			id: "job-msg",
			userId: "user",
			title: "Dev",
			description: "desc",
			requirements: "req",
			salary: null,
			contact: "mail",
		});
		expect((await runtime.services.jobs.getPending("job-msg"))?.title).toBe("Dev");
		discord.members.set("guild:user", {
			id: "user",
			username: "user",
			displayName: "user",
			roles: [],
		});
		const points = await runtime.services.jobs.addJobReputation("user");
		expect(points).toBe(1);
		await runtime.repos.users.incrementRepEmpleos("user", 4);
		const promoted = await runtime.services.jobs.checkAndAssignPriorityRole("guild", "user");
		expect(promoted).toBe(true);
		await runtime.services.jobs.deletePending("job-msg");
		expect(await runtime.services.jobs.getPending("job-msg")).toBeNull();
	});

	test("move post: votes and expiry", async () => {
		await runtime.services.movePost.createPending({
			threadId: "thread",
			targetForumId: "forum",
			reason: "mejor foro",
			initiatorId: "initiator",
		});
		expect((await runtime.services.movePost.getPending("thread"))?.targetForumId).toBe("forum");
		expect((await runtime.services.movePost.addVote("thread", "voter"))?.voterIds).toEqual([
			"voter",
		]);
		await database.db.execute(
			`UPDATE pending_post_moves SET created_at = '2025-12-30T00:00:00Z' WHERE thread_id = 'thread'`,
		);
		clock.advance(1);
		expect(await runtime.services.movePost.getPending("thread")).toBeNull();
	});

	test("voice restrict: schedules and lifts the role", async () => {
		discord.guildNames.set("guild", "PyE");
		await runtime.services.voiceRestrict.apply("member", "guild");
		expect(
			discord.roles.some(
				(entry) => entry.action === "add" && entry.roleId === CONFIG.RESTRICTIONS.VOZ,
			),
		).toBe(true);
		expect(discord.dms.some((dm) => dm.userId === "member")).toBe(true);

		clock.advance(6 * 60 * 60 * 1000);
		await runtime.services.scheduler.runDue();
		expect(
			discord.roles.some(
				(entry) => entry.action === "remove" && entry.roleId === CONFIG.RESTRICTIONS.VOZ,
			),
		).toBe(true);
	});

	test("bump: records a bump and sends the reminder", async () => {
		await runtime.services.bump.handleBump({
			embeds: [{ description: "Bump done!" }],
			channelId: "channel",
			interactionMetadata: { user: { id: "bumper" } },
		});
		expect((await runtime.services.bump.getLastBump("bumper"))?.bumps).toBe(1);
		expect(discord.messages.some((message) => message.channelId === "channel")).toBe(true);

		clock.advance(2 * 60 * 60 * 1000);
		await runtime.services.scheduler.runDue();
		expect(discord.messages.some((message) => message.channelId === CONFIG.CHANNELS.BUMP)).toBe(
			true,
		);
	});

	test("rate limit and memory", async () => {
		await runtime.services.rateLimit.setCooldown("user", "cmd", 60);
		expect(await runtime.services.rateLimit.getCooldown("user", "cmd")).not.toBeNull();
		expect(await runtime.services.rateLimit.claim("user", "research", 1, 60)).toEqual({ ok: true });
		expect((await runtime.services.rateLimit.claim("user", "research", 1, 60)).ok).toBe(false);

		await runtime.memory.record(
			"user",
			"channel",
			"guild",
			"hola sk-proj-abcdefghijklmnopqrstuvwxyz123456",
			"respuesta",
		);
		const context = await runtime.memory.getContext("user", "channel");
		expect(context[0]?.content).toContain("[CLAVE REDACTADA]");
		expect(await runtime.memory.forget("user")).toBeGreaterThan(0);
	});
});
