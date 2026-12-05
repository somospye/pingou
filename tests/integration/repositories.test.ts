import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AiRepository } from "@/repositories/aiRepository";
import { CommunityRepository } from "@/repositories/communityRepository";
import { CooldownRepository } from "@/repositories/cooldownRepository";
import { InviteRepository } from "@/repositories/inviteRepository";
import { ModerationRepository } from "@/repositories/moderationRepository";
import { ReputationRepository } from "@/repositories/reputationRepository";
import { SchedulerRepository } from "@/repositories/schedulerRepository";
import { UsersRepository } from "@/repositories/usersRepository";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

describe("repositories", () => {
	let database: TestDatabase;
	let users: UsersRepository;
	let cooldowns: CooldownRepository;
	let moderation: ModerationRepository;
	let reputation: ReputationRepository;
	let invites: InviteRepository;
	let community: CommunityRepository;
	let scheduler: SchedulerRepository;
	let ai: AiRepository;

	beforeAll(async () => {
		database = await createTestDatabase();
		users = new UsersRepository(database.db);
		cooldowns = new CooldownRepository(database.db);
		moderation = new ModerationRepository(database.db);
		reputation = new ReputationRepository(database.db);
		invites = new InviteRepository(database.db);
		community = new CommunityRepository(database.db);
		scheduler = new SchedulerRepository(database.db);
		ai = new AiRepository(database.db);
	});

	afterAll(async () => {
		await database.close();
	});

	test("users: create, increment and top", async () => {
		expect((await users.findOrCreate("u1")).rep).toBe(0);
		expect(await users.incrementRep("u1", 3)).toBe(3);
		expect(await users.incrementRep("u1", 2)).toBe(5);
		expect(await users.getRep("u1")).toBe(5);
		expect((await users.getTopRep(1))[0]?.userId).toBe("u1");
		expect(await users.incrementRepEmpleos("u1", 5)).toBe(5);
	});

	test("cooldowns: set/find/delete", async () => {
		await cooldowns.set("u2", "daily", new Date(Date.now() + 60_000));
		expect(await cooldowns.find("u2", "daily")).not.toBeNull();
		await cooldowns.delete("u2", "daily");
		expect(await cooldowns.find("u2", "daily")).toBeNull();
	});

	test("rate limit slots: atomic claim with retry", async () => {
		const expires = new Date(Date.now() + 60_000);
		expect(await cooldowns.claimSlot("u3", "research", 2, expires)).toEqual({ ok: true });
		expect(await cooldowns.claimSlot("u3", "research", 2, expires)).toEqual({ ok: true });
		const blocked = await cooldowns.claimSlot("u3", "research", 2, expires);
		expect(blocked.ok).toBe(false);
		if (!blocked.ok) expect(blocked.retryAfter).toBeGreaterThan(0);

		const later = new Date(Date.now() + 120_000);
		const reclaimed = await cooldowns.claimSlot(
			"u3",
			"research",
			2,
			new Date(later.getTime() + 60_000),
			later,
		);
		expect(reclaimed).toEqual({ ok: true });
	});

	test("moderation: cases and atomic usage", async () => {
		const first = await moderation.createWithUsage({
			type: "ban",
			targetUserId: "target",
			moderatorId: "mod",
			guildId: "guild",
			reason: "spam",
		});
		expect(first.id).toBeGreaterThan(0);
		await moderation.createWithUsage({
			type: "ban",
			targetUserId: "target",
			moderatorId: "mod",
			guildId: "guild",
			reason: "spam again",
		});
		const usage = await moderation.getUsage("mod", "ban");
		expect(usage?.usageCount).toBe(2);
		expect(await moderation.findByTargetUser("target", "guild")).toHaveLength(2);
		expect(await moderation.findByTargetUserAndType("target", "guild", "warn")).toHaveLength(0);
	});

	test("reputation: transactional history and counters", async () => {
		const points = await reputation.addReputation("receiver", "giver", 5, "ayuda");
		expect(points).toBe(5);
		const afterRemove = await reputation.removeReputation("receiver", "giver", 2, "manual");
		expect(afterRemove).toBe(3);
		const history = await reputation.findHistory("receiver");
		expect(history).toHaveLength(2);
		expect(history[0]?.points).toBe(-2);
	});

	test("pending rep: idempotent by id", async () => {
		const data = {
			id: "msg-1-receiver",
			giverId: "giver",
			receiverId: "receiver",
			originalMessageId: "msg-1",
			originalChannelId: "channel",
		};
		await reputation.createPending(data);
		await reputation.createPending(data);
		expect(await reputation.findPendingByMessageId("msg-1")).toHaveLength(1);
		await reputation.deletePendingByMessageId("msg-1");
	});

	test("invites: log joins and stats", async () => {
		await invites.upsertInvite("abc", "inviter", "guild", 0);
		await invites.incrementUses("abc");
		const list = await invites.findByInviter("inviter", "guild");
		expect(list[0]?.uses).toBe(1);

		await invites.logJoin("abc", "inviter", "member", "guild");
		await invites.incrementStat("inviter", "guild");
		expect(await invites.getStat("inviter", "guild")).toEqual({
			totalInvites: 1,
			currentMembers: 1,
		});
		expect((await invites.findLatestJoin("member", "guild"))?.inviteCode).toBe("abc");
		await invites.decrementStat("inviter", "guild");
		expect((await invites.getStat("inviter", "guild")).currentMembers).toBe(0);
	});

	test("community: ads, bumps, moves, censor and starboard", async () => {
		await community.createAdPost({
			userId: "u",
			channelId: "c",
			contentHash: "h",
			normalizedContent: "hola",
		});
		expect(await community.findRecentAdPosts("u", "c", new Date(Date.now() - 1000))).toHaveLength(
			1,
		);

		await community.upsertBump("u");
		await community.upsertBump("u");
		const bump = await community.findLastBump("u");
		expect(bump?.bumps).toBe(2);

		await community.createPendingMove({
			threadId: "t1",
			targetForumId: "f2",
			reason: "mejor foro",
			initiatorId: "u",
		});
		expect((await community.addMoveVoter("t1", "v1"))?.voterIds).toEqual(["v1"]);
		expect(await community.addMoveVoter("t1", "v1")).toBeNull();
		expect(await community.deletePendingMove("t1")).toHaveLength(1);

		await community.addCensorWord("malo");
		expect(await community.addCensorWord("malo")).toBe(false);
		expect(await community.listCensorWords()).toContain("malo");

		await community.setStarboard("m1", "s1", "c1");
		expect(await community.getStarboard("m1")).toBe("s1");
		await community.deleteStarboard("m1");
		expect(await community.getStarboard("m1")).toBeNull();
	});

	test("scheduler: claims due jobs exactly once", async () => {
		await scheduler.upsert("job:1", "1", "bump_reminder", new Date(Date.now() - 1000));
		const due = await scheduler.claimDue(new Date(), 10);
		expect(due).toHaveLength(1);
		expect(due[0]?.id).toBe("job:1");
		expect(await scheduler.claimDue(new Date(), 10)).toHaveLength(0);
	});

	test("ai: history, summaries and sources", async () => {
		await ai.addTurns("user", "channel", "guild", [
			{ role: "user", content: "hola" },
			{ role: "assistant", content: "hola!" },
		]);
		const recent = await ai.findRecent("user", "channel", new Date(Date.now() - 60_000), 10);
		expect(recent.map((row) => row.content)).toEqual(["hola", "hola!"]);
		await ai.upsertSummary("user:channel", "resumen");
		expect(await ai.getSummary("user:channel")).toBe("resumen");

		await ai.saveSources("key1", ["https://a.dev"], new Date(Date.now() + 60_000));
		expect(await ai.getSources("key1")).toEqual(["https://a.dev"]);
		await ai.saveRecentSources(
			"user",
			[{ url: "https://a.dev", content: "texto" }],
			new Date(Date.now() + 60_000),
		);
		expect((await ai.getRecentSources("user"))[0]?.url).toBe("https://a.dev");
		expect(await ai.deleteByUser("user")).toBe(2);
	});
});
