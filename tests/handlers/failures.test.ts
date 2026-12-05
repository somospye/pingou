import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import MovePostVoteButton from "@/components/movePostVoteButton";
import ReportModal from "@/components/reportModal";
import ThreadCloseButton from "@/components/threadCloseButton";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { CUSTOM_IDS } from "@/discord/customIds";
import guildMemberAdd from "@/events/guildMemberAdd";
import { handleAdGuard } from "@/events/messageCreate/adGuard";
import { handleAiMention } from "@/events/messageCreate/aiMention";
import { handleWordCensor } from "@/events/messageCreate/wordCensor";
import messageDelete from "@/events/messageDelete";
import { handleStarboard } from "@/events/messageReactionAdd/starboard";
import threadCreate from "@/events/threadCreate";
import { componentContext, FakeClient } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const USER = "123456789012345678";

describe("failure paths", () => {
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

	test("guildMemberAdd survives every Discord failure", async () => {
		const failing = new FakeDiscord();
		failing.addRole = async () => {
			throw new Error("forbidden");
		};
		failing.removeRole = async () => {
			throw new Error("forbidden");
		};
		failing.fetchGuildName = async () => {
			throw new Error("gone");
		};
		failing.sendDM = async () => {
			throw new Error("closed");
		};
		failing.listInvites = async () => {
			throw new Error("no invites");
		};
		const failingRuntime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord: failing,
			clock: new FakeClock(),
			logger: silentLogger,
		});
		setRuntime(failingRuntime);
		const client = new FakeClient();
		client.messages.write = async () => {
			throw new Error("cannot send");
		};
		await guildMemberAdd.run(
			{
				id: USER,
				guildId: "guild",
				username: "user",
				user: { avatarURL: () => undefined },
			} as never,
			client.asClient(),
		);
		setRuntime(runtime);
	});

	test("messageDelete survives channel failures", async () => {
		const client = new FakeClient();
		client.channels.fetch = async () => {
			throw new Error("gone");
		};
		await messageDelete.run({ id: "thread", channelId: "thread" } as never, client.asClient());
		expect(true).toBe(true);
	});

	test("threadCreate survives fetch and write failures", async () => {
		const client = new FakeClient();
		client.channels.fetch = async () => {
			throw new Error("gone");
		};
		await threadCreate.run(
			{ id: "thread", parentId: "parent", name: "x", newlyCreated: true } as never,
			client.asClient(),
		);
		expect(true).toBe(true);
	});

	test("wordCensor survives delete, webhook and fallback failures", async () => {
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
		const client = {
			channels: { fetch: async () => ({ id: "c3", isThread: () => false }) },
			webhooks: {
				listFromChannel: async () => [],
				create: async () => {
					throw new Error("no webhook");
				},
				writeMessage: async () => {},
			},
			messages: {
				write: async () => {
					throw new Error("no send");
				},
			},
		};
		const message = {
			channelId: "c3",
			content: "eso es malo",
			author: { username: "user", avatarURL: () => undefined },
			member: { displayName: "user", avatarURL: () => undefined },
			delete: async () => {
				throw new Error("no delete");
			},
		};
		expect(await handleWordCensor(message as never, client as never)).toBe(true);
		resetRuntime();
		setRuntime(runtime);
		await censorDatabase.close();
	});

	test("adGuard survives delete and notice failures", async () => {
		const client = new FakeClient();
		client.messages.write = async () => {
			throw new Error("cannot send");
		};
		const message = {
			channelId: CONFIG.AD_GUARD.CHANNELS[0],
			content: "otra oferta distinta para fallar",
			attachments: [],
			author: { id: "failing-user" },
			delete: async () => {
				throw new Error("no delete");
			},
		};
		await handleAdGuard(message as never, client.asClient());
		const handled = await handleAdGuard(message as never, client.asClient());
		expect(handled).toBe(true);
	});

	test("starboard survives write/edit/delete failures", async () => {
		const client = {
			messages: {
				fetch: async () => ({
					id: "m9",
					channelId: "c1",
					url: "https://discord.com/x",
					content: "hola",
					author: { toString: () => "<@a>" },
					attachments: [],
					reactions: [{ emoji: { name: CONFIG.EMOJIS.STAR }, count: 3 }],
				}),
				write: async () => {
					throw new Error("cannot post");
				},
				edit: async () => {
					throw new Error("cannot edit");
				},
				delete: async () => {
					throw new Error("cannot delete");
				},
			},
		};
		await handleStarboard(
			{ emoji: { name: CONFIG.EMOJIS.STAR, id: null }, messageId: "m9", channelId: "c1" },
			client as never,
		);
		await runtime.repos.community.setStarboard("m9", "s9", "c1");
		await handleStarboard(
			{ emoji: { name: CONFIG.EMOJIS.STAR, id: null }, messageId: "m9", channelId: "c1" },
			client as never,
		);
		expect(true).toBe(true);
	});

	test("movePostVote survives a failed move", async () => {
		await runtime.services.movePost.createPending({
			threadId: "thread-fail",
			targetForumId: "forum2",
			reason: "mejor",
			initiatorId: "initiator",
		});
		const client = new FakeClient({ thread: true });
		client.channels.fetch = async () => ({
			id: "thread-fail",
			name: "hilo",
			parentId: "parent",
			ownerId: "owner",
			isThread: () => true,
			isForum: () => false,
		});
		runtime.services.movePost.executeMove = async () => {
			throw new Error("boom");
		};
		const { ctx, calls } = componentContext(
			CUSTOM_IDS.moveVote,
			{
				client: client.asClient(),
				author: { id: "owner", username: "owner" },
				channelId: "thread-fail",
			},
			client,
		);
		await new MovePostVoteButton().run(ctx);
		expect(calls.followups.length).toBe(1);
	});

	test("threadClose survives channel edit/write failures", async () => {
		const client = new FakeClient({ thread: true });
		client.channels.edit = async () => {
			throw new Error("cannot edit");
		};
		client.messages.write = async () => {
			throw new Error("cannot write");
		};
		const { ctx } = componentContext(
			CUSTOM_IDS.threadCloseConfirm("job", USER),
			{ client: client.asClient(), author: { id: USER, username: "owner" } },
			client,
		);
		await new ThreadCloseButton().run(ctx);
		expect(true).toBe(true);
	});

	test("reportModal survives a missing message", async () => {
		const client = new FakeClient();
		client.messages.fetch = async () => {
			throw new Error("gone");
		};
		const { ctx, calls } = componentContext(
			CUSTOM_IDS.reportMessage("123456789012345678", "987654321098765432"),
			{ client: client.asClient(), getInputValue: () => "spam" },
			client,
		);
		await new ReportModal().run(ctx as never);
		expect(calls.writes.length).toBe(1);
	});

	test("aiMention survives reply failures", async () => {
		const client = new FakeClient();
		const message = {
			channelId: "c",
			guildId: "g",
			content: "hola",
			attachments: [],
			author: { id: "reply-fail", username: "u" },
			member: { displayName: "u" },
			mentions: { users: [{ id: "bot" }] },
			reply: async () => {
				throw new Error("cannot reply");
			},
			referencedMessage: null,
		};
		expect(await handleAiMention(message as never, client.asClient())).toBe(true);
	});
});
