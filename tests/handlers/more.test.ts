import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import DelInviteCommand from "@/commands/invites/delinvite";
import MovePostCommand from "@/commands/moverpost";
import CasePagination from "@/components/casePagination";
import JobButtons from "@/components/jobButtons";
import MovePostVoteButton from "@/components/movePostVoteButton";
import RepButtons from "@/components/repButtons";
import ReportModal from "@/components/reportModal";
import ThreadCloseButton from "@/components/threadCloseButton";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { CUSTOM_IDS } from "@/discord/customIds";
import { handleAiMention } from "@/events/messageCreate/aiMention";
import { handleWordCensor } from "@/events/messageCreate/wordCensor";
import messageDelete from "@/events/messageDelete";
import { handleStarboard } from "@/events/messageReactionAdd/starboard";
import { commandContext, componentContext, FakeClient, modalContext } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const AUTHOR = "123456789012345678";
const OTHER = "987654321098765432";

function threadClient(options: { forum?: boolean; ownerId?: string } = {}): FakeClient {
	const client = new FakeClient({ thread: true });
	const forum = options.forum ?? true;
	client.channels.fetch = async (id: string) => {
		if (id === "parent") {
			return {
				id,
				name: "foro",
				parentId: CONFIG.CATEGORIES.FORUMS,
				isThread: () => false,
				isForum: () => forum,
			};
		}
		return {
			id,
			name: "un post de prueba",
			parentId: "parent",
			ownerId: options.ownerId ?? AUTHOR,
			isThread: () => true,
			isForum: () => false,
		};
	};
	return client;
}

describe("more handlers", () => {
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
			clock: new FakeClock(),
			logger: silentLogger,
		});
		setRuntime(runtime);
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	test("moverpost owner moves the thread immediately", async () => {
		const client = threadClient({ ownerId: "mod" });
		const { ctx, calls } = commandContext(
			{ foro: { id: "forum2" }, motivo: "mejor foro" },
			{ client: client.asClient(), author: { id: "mod", username: "mod" } },
			client,
		);
		await new MovePostCommand().run(ctx as never);
		expect(calls.defers.length).toBe(1);
		expect(calls.edits.length).toBe(1);
	});

	test("moverpost trusted staff opens a vote", async () => {
		const client = threadClient({ ownerId: OTHER });
		const { ctx, calls } = commandContext(
			{ foro: { id: "forum2" }, motivo: "mejor foro" },
			{ client: client.asClient(), author: { id: "mod", username: "mod" } },
			client,
		);
		await new MovePostCommand().run(ctx as never);
		expect(calls.writes.length).toBe(1);
		expect((await runtime.services.movePost.getPending("channel"))?.targetForumId).toBe("forum2");
		await runtime.services.movePost.deletePending("channel");
	});

	test("moverpost rejects the same forum and non-forum parents", async () => {
		const same = threadClient();
		const first = commandContext(
			{ foro: { id: "parent" }, motivo: "x" },
			{ client: same.asClient() },
			same,
		);
		await new MovePostCommand().run(first.ctx as never);
		expect(first.calls.writes.length).toBe(1);

		const notForum = threadClient({ forum: false });
		const second = commandContext(
			{ foro: { id: "forum2" }, motivo: "x" },
			{ client: notForum.asClient() },
			notForum,
		);
		await new MovePostCommand().run(second.ctx as never);
		expect(second.calls.writes.length).toBe(1);
	});

	test("movePostVote owner executes, initiator cannot vote, duplicate is rejected", async () => {
		await runtime.services.movePost.createPending({
			threadId: "thread",
			targetForumId: "forum2",
			reason: "mejor",
			initiatorId: "initiator",
		});
		const owner = componentContext(CUSTOM_IDS.moveVote, {
			client: threadClient({ ownerId: "owner" }).asClient(),
			author: { id: "owner", username: "owner" },
			channelId: "thread",
		});
		await new MovePostVoteButton().run(owner.ctx);
		expect(owner.calls.defers.length).toBe(1);

		await runtime.services.movePost.createPending({
			threadId: "thread2",
			targetForumId: "forum2",
			reason: "mejor",
			initiatorId: "initiator",
		});
		const initiator = componentContext(CUSTOM_IDS.moveVote, {
			client: threadClient({ ownerId: "owner" }).asClient(),
			author: { id: "initiator", username: "initiator" },
			channelId: "thread2",
		});
		await new MovePostVoteButton().run(initiator.ctx);
		expect(JSON.stringify(initiator.calls.writes[0])).toContain("no puedes votar");

		const voter = componentContext(CUSTOM_IDS.moveVote, {
			client: threadClient({ ownerId: "owner" }).asClient(),
			author: { id: "voter", username: "voter" },
			channelId: "thread2",
		});
		await new MovePostVoteButton().run(voter.ctx);
		const duplicate = componentContext(CUSTOM_IDS.moveVote, {
			client: threadClient({ ownerId: "owner" }).asClient(),
			author: { id: "voter", username: "voter" },
			channelId: "thread2",
		});
		await new MovePostVoteButton().run(duplicate.ctx);
		expect(JSON.stringify(duplicate.calls.writes[0])).toContain("Ya votaste");
	});

	test("movePostVote handles expired votes and non-thread channels", async () => {
		const missing = componentContext(CUSTOM_IDS.moveVote, {
			client: threadClient().asClient(),
			channelId: "missing",
		});
		await new MovePostVoteButton().run(missing.ctx);
		expect(JSON.stringify(missing.calls.writes[0])).toContain("expirada");

		const notThread = new FakeClient({ thread: false });
		const ctx = componentContext(
			CUSTOM_IDS.moveVote,
			{ client: notThread.asClient(), channelId: "plain" },
			notThread,
		);
		await new MovePostVoteButton().run(ctx.ctx);
		expect(ctx.calls.writes.length).toBe(1);
	});

	test("reportModal sends a message report", async () => {
		const client = new FakeClient();
		client.messages.fetch = async () => ({
			id: "m",
			channelId: "channel",
			guildId: "guild",
			content: "contenido reportado",
			author: { id: "author", username: "author", bot: false },
			attachments: [],
			embeds: [],
			reactions: [],
			url: "https://discord.com/x",
			edit: async () => {},
			delete: async () => {},
		});
		const { ctx, calls } = modalContext(
			CUSTOM_IDS.reportMessage("123456789012345678", "987654321098765432"),
			{ motivo: "spam" },
			{ client: client.asClient() },
			client,
		);
		await new ReportModal().run(ctx);
		expect(calls.writes.length).toBe(1);
		expect(discord.messages.some((entry) => entry.channelId === CONFIG.CHANNELS.REPORTS)).toBe(
			true,
		);
	});

	test("repButtons reject deletes the pending rows", async () => {
		await runtime.repos.reputation.createPending({
			id: "notif-0",
			giverId: "giver",
			receiverId: "receiver",
			originalMessageId: "msg",
			originalChannelId: "channel",
		});
		const { ctx } = componentContext(CUSTOM_IDS.repRejectAll);
		await new RepButtons().run(ctx);
		expect(await runtime.repos.reputation.findPendingByMessageId("notif")).toEqual([]);
	});

	test("threadClose opens the confirmation step", async () => {
		const client = new FakeClient({ thread: true, threadName: "hilo" });
		const { ctx, calls } = componentContext(
			CUSTOM_IDS.threadClose("job", "123456789012345678"),
			{ client: client.asClient() },
			client,
		);
		await new ThreadCloseButton().run(ctx);
		expect(calls.writes.length).toBe(1);
	});

	test("wordCensor deletes and reposts when enabled", async () => {
		const censorDatabase = await createTestDatabase();
		const censorDiscord = new FakeDiscord();
		const censorRuntime = createRuntime({
			env: parseEnv({
				NODE_ENV: "test",
				BOT_TOKEN: "t",
				POSTGRES_URL: "postgres://t",
				FEATURE_CENSOR: "true",
			}),
			database: censorDatabase,
			discord: censorDiscord,
			clock: new FakeClock(),
			logger: silentLogger,
		});
		setRuntime(censorRuntime);
		await censorRuntime.repos.community.addCensorWord("malo");
		await censorRuntime.services.censor.init();
		let deleted = 0;
		const client = {
			channels: { fetch: async () => ({ id: "c", isThread: () => false }) },
			webhooks: {
				listFromChannel: async () => [{ id: "w", token: "t", name: "Pingou" }],
				create: async () => ({ id: "w", token: "t" }),
				writeMessage: async () => {},
			},
		};
		const message = {
			channelId: "c",
			content: "eso es malo",
			author: { username: "user", avatarURL: () => undefined },
			member: { displayName: "user", avatarURL: () => undefined },
			delete: async () => {
				deleted += 1;
			},
		};
		expect(await handleWordCensor(message as never, client as never)).toBe(true);
		expect(deleted).toBe(1);
		resetRuntime();
		setRuntime(runtime);
		await censorDatabase.close();
	});

	test("aiMention handles forget requests and cooldowns", async () => {
		const client = new FakeClient();
		let reply = "";
		const forget = {
			channelId: "c",
			guildId: "g",
			content: "olvidame la conversación",
			attachments: [],
			author: { id: "u", username: "u" },
			member: { displayName: "u" },
			mentions: { users: [{ id: "bot" }] },
			reply: async (payload: { content: string }) => {
				reply = payload.content;
			},
			referencedMessage: null,
		};
		expect(await handleAiMention(forget as never, client.asClient())).toBe(true);
		expect(reply).toContain("/olvidar");

		await runtime.services.rateLimit.setCooldown("cooldown-user", "ai-mention", 10);
		let wait = "";
		const cooled = {
			...forget,
			author: { id: "cooldown-user", username: "cooldown-user" },
			reply: async (payload: { content: string }) => {
				wait = payload.content;
			},
		};
		await handleAiMention(cooled as never, client.asClient());
		expect(wait).toContain("Dejame pensar");
	});

	test("starboard edits existing entries and ignores deleted originals", async () => {
		await runtime.repos.community.setStarboard("m2", "starboard2", "c1");
		const edits: unknown[] = [];
		const client = {
			messages: {
				fetch: async () => ({
					id: "m2",
					channelId: "c1",
					url: "https://discord.com/x",
					content: "hola",
					author: { toString: () => "<@a>" },
					attachments: [],
					reactions: [{ emoji: { name: CONFIG.EMOJIS.STAR }, count: 4 }],
				}),
				write: async () => ({ id: "x" }),
				edit: async (...args: unknown[]) => {
					edits.push(args);
				},
				delete: async () => {},
			},
		};
		await handleStarboard(
			{ emoji: { name: CONFIG.EMOJIS.STAR, id: null }, messageId: "m2", channelId: "c1" },
			client as never,
		);
		expect(edits).toHaveLength(1);

		const failing = {
			messages: {
				fetch: async () => {
					throw new Error("gone");
				},
			},
		};
		await handleStarboard(
			{ emoji: { name: CONFIG.EMOJIS.STAR, id: null }, messageId: "m3", channelId: "c1" },
			failing as never,
		);
	});

	test("messageDelete ignores non-starter messages", async () => {
		const client = new FakeClient();
		await messageDelete.run({ id: "m", channelId: "channel" } as never, client.asClient());
	});

	test("delinvite handles success, vanity and errors", async () => {
		const client = new FakeClient();
		const success = commandContext({ codigo: "abc" }, { client: client.asClient() }, client);
		await new DelInviteCommand().run(success.ctx as never);
		expect(success.calls.edits.length).toBe(1);

		client.guilds.fetch = async (id: string) => ({
			id,
			name: "guild",
			vanityUrlCode: "vanity",
		});
		const vanity = commandContext({ codigo: "vanity" }, { client: client.asClient() }, client);
		await new DelInviteCommand().run(vanity.ctx as never);
		expect(vanity.calls.edits.length).toBe(1);

		client.guilds.fetch = async (id: string) => ({ id, name: "guild", vanityUrlCode: undefined });
		client.invites.delete = async () => {
			throw new Error("missing");
		};
		const failure = commandContext({ codigo: "missing" }, { client: client.asClient() }, client);
		await new DelInviteCommand().run(failure.ctx as never);
		expect(failure.calls.edits.length).toBe(1);
	});

	test("jobButtons rejects a pending offer", async () => {
		await runtime.repos.jobs.createPending({
			id: "notif-reject",
			userId: AUTHOR,
			title: "Dev",
			description: "desc",
			requirements: "req",
			salary: null,
			contact: "mail",
		});
		const client = new FakeClient();
		const { ctx, calls } = componentContext(
			CUSTOM_IDS.jobReject(AUTHOR),
			{
				client: client.asClient(),
				message: { id: "notif-reject", embeds: [], edit: async () => {}, delete: async () => {} },
			},
			client,
		);
		await new JobButtons().run(ctx);
		expect(calls.edits.length).toBe(1);
		expect(await runtime.repos.jobs.findPending("notif-reject")).toBeNull();
	});

	test("casePagination goes back a page", async () => {
		for (let index = 0; index < 8; index += 1) {
			await runtime.services.moderation.logAction({
				type: "warn",
				targetUserId: OTHER,
				moderatorId: "mod",
				guildId: "guild",
				reason: `r${index}`,
			});
		}
		const client = new FakeClient();
		const { ctx, calls } = componentContext(
			CUSTOM_IDS.casePrev(OTHER, 2),
			{ client: client.asClient() },
			client,
		);
		await new CasePagination().run(ctx);
		expect(JSON.stringify(calls.updates[0])).toContain("Página 1 de 2");
	});

	test("repButtons approves one of several pending receivers", async () => {
		await runtime.repos.reputation.createPending({
			id: "notif2-0",
			giverId: "giver",
			receiverId: AUTHOR,
			originalMessageId: "msg",
			originalChannelId: "channel",
		});
		await runtime.repos.reputation.createPending({
			id: "notif2-1",
			giverId: "giver",
			receiverId: OTHER,
			originalMessageId: "msg",
			originalChannelId: "channel",
		});
		const client = new FakeClient();
		const { ctx, calls } = componentContext(
			CUSTOM_IDS.repApprove(0),
			{
				client: client.asClient(),
				message: { id: "notif2", embeds: [], edit: async () => {}, delete: async () => {} },
			},
			client,
		);
		await new RepButtons().run(ctx);
		expect(calls.edits.length).toBe(1);
		expect(await runtime.repos.reputation.findPendingByMessageId("notif2")).toHaveLength(1);
	});

	test("voice recover and scheduler stop are safe", async () => {
		await runtime.services.voiceRestrict.recoverOnStartup();
		runtime.services.scheduler.stop();
	});
});
