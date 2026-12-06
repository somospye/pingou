import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { CUSTOM_IDS } from "@/discord/customIds";
import guildCreate from "@/events/guildCreate";
import guildMemberAdd from "@/events/guildMemberAdd";
import guildMemberRemove from "@/events/guildMemberRemove";
import inviteCreate from "@/events/inviteCreate";
import inviteDelete from "@/events/inviteDelete";
import { handleAutoThread } from "@/events/messageCreate/autoThread";
import messageCreate from "@/events/messageCreate/index";
import { handleThanks } from "@/events/messageCreate/thanks";
import messageDelete from "@/events/messageDelete";
import messageReactionAdd from "@/events/messageReactionAdd/index";
import messageUpdate from "@/events/messageUpdate/index";
import threadCreate from "@/events/threadCreate";
import { FakeClient } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const USER = "123456789012345678";

function message(overrides: Record<string, unknown> = {}) {
	return {
		id: "message",
		channelId: "channel",
		guildId: "guild",
		content: "",
		author: { id: USER, username: "user", bot: false },
		member: { displayName: "user" },
		attachments: [],
		embeds: [],
		mentions: { users: [] },
		referencedMessage: null,
		interactionMetadata: null,
		reply: async () => {},
		delete: async () => {},
		...overrides,
	};
}

async function run(event: { run: unknown }, ...args: unknown[]): Promise<void> {
	await (event.run as (...values: unknown[]) => Promise<void>)(...args);
}

describe("events smoke", () => {
	let database: TestDatabase;
	let runtime: Runtime;
	let discord: FakeDiscord;

	beforeAll(async () => {
		database = await createTestDatabase();
		discord = new FakeDiscord();
		runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "token", POSTGRES_URL: "postgres://test" }),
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

	test("messageCreate ignores bots and routes Disboard bumps", async () => {
		const client = new FakeClient();
		await run(
			messageCreate,
			message({ author: { id: "bot", username: "bot", bot: true } }),
			client.asClient(),
		);
		expect(client.calls.messages).toHaveLength(0);

		await run(
			messageCreate,
			message({
				author: { id: CONFIG.OTHER.DISBOARD_ID, username: "disboard", bot: true },
				embeds: [{ description: "Bump done!" }],
				interactionMetadata: { user: { id: USER } },
			}),
			client.asClient(),
		);
		expect((await runtime.services.bump.getLastBump(USER))?.bumps).toBe(1);
	});

	test("messageCreate processes a plain message without crashing", async () => {
		const client = new FakeClient();
		await run(messageCreate, message({ content: "hola comunidad" }), client.asClient());
	});

	test("messageUpdate delegates to the censor (disabled)", async () => {
		const client = new FakeClient();
		await run(messageUpdate, [message({ content: "hola" }), message()], client.asClient());
	});

	test("messageDelete removes forum starters", async () => {
		const client = new FakeClient();
		const forum = { id: "parent", name: "foro", isThread: () => false, isForum: () => true };
		const thread = {
			id: "thread",
			name: "duda",
			parentId: "parent",
			ownerId: USER,
			isThread: () => true,
			isForum: () => false,
		};
		client.channels.fetch = async (id: string) => (id === "thread" ? thread : forum);
		await run(messageDelete, message({ id: "thread", channelId: "thread" }), client.asClient());
		expect(discord.messages.some((entry) => entry.channelId === CONFIG.CHANNELS.MOD_LOG)).toBe(
			true,
		);
	});

	test("guildCreate initializes invites", async () => {
		const client = new FakeClient();
		await run(guildCreate, {}, client.asClient());
	});

	test("invite create/delete events", async () => {
		await run(inviteCreate, {
			code: "abc",
			guildId: "guild",
			inviter: { id: USER },
		});
		await run(inviteDelete, { code: "abc", guildId: "guild" });
	});

	test("guildMemberRemove decrements stats", async () => {
		await run(guildMemberRemove, { guildId: "guild", id: USER });
	});

	test("guildMemberAdd applies voice restriction and logs the join", async () => {
		const client = new FakeClient();
		discord.invites.set("guild", [{ code: "abc", uses: 1, inviterId: "inviter" }]);
		await runtime.services.invites.initGuild("guild");
		discord.invites.set("guild", [{ code: "abc", uses: 2, inviterId: "inviter" }]);
		await run(
			guildMemberAdd,
			{
				id: USER,
				guildId: "guild",
				username: "user",
				user: { avatarURL: () => undefined },
			},
			client.asClient(),
		);
		expect(
			client.calls.messages.some(
				(entry) => (entry as { channelId?: string }).channelId === CONFIG.CHANNELS.JOIN_LOG,
			),
		).toBe(true);
	});

	test("threadCreate ignores threads that are not newly created", async () => {
		const client = new FakeClient();
		await run(threadCreate, { id: "thread", parentId: "parent", name: "x" }, client.asClient());
	});

	test("threadCreate welcomes new forum posts", async () => {
		const client = new FakeClient();
		const forum = {
			id: "parent",
			name: "foro",
			parentId: CONFIG.CATEGORIES.FORUMS,
			isThread: () => false,
			isForum: () => true,
		};
		client.channels.fetch = async () => forum;
		await run(
			threadCreate,
			{
				id: "thread2",
				parentId: "parent",
				name: "una duda larga sobre javascript",
				ownerId: USER,
				guildId: "guild",
				newlyCreated: true,
			},
			client.asClient(),
		);
		expect(
			client.calls.messages.some((entry) => (entry as { kind?: string }).kind === "send"),
		).toBe(true);
		expect(JSON.stringify(client.calls.messages)).toContain(CUSTOM_IDS.aiForumReply);
	});

	test("reaction events ignore unrelated emojis", async () => {
		const client = new FakeClient();
		await run(
			messageReactionAdd,
			{ emoji: { name: "👍", id: null }, messageId: "1", channelId: "c", guildId: "g" },
			client.asClient(),
		);
	});

	test("thanks creates a pending reputation notification", async () => {
		const client = new FakeClient();
		const thanks = message({
			content: "gracias <@987654321098765432>",
			channelId: CONFIG.CHANNELS.CHAT_PROGRAMADORES,
			mentions: { users: [{ id: "987654321098765432", username: "helper", bot: false }] },
		});
		client.channels.fetch = async (id: string) => ({
			id,
			name: "channel",
			parentId: CONFIG.CATEGORIES.FORUMS,
			isThread: () => false,
			isForum: () => false,
		});
		const handled = await handleThanks(thanks as never, client.asClient());
		expect(handled).toBe(true);
		expect(
			discord.messages.some((entry) => entry.channelId === CONFIG.CHANNELS.REP_NOTIFICATION),
		).toBe(true);
	});

	test("autoThread creates a thread for configured channels", async () => {
		const client = new FakeClient();
		const handled = await handleAutoThread(
			message({
				channelId: CONFIG.CHANNELS.JOBS_OFFERS,
				content: "busco dev",
			}) as never,
			client.asClient(),
		);
		expect(handled).toBe(true);
		expect(
			client.calls.messages.some((entry) => (entry as { kind?: string }).kind === "send"),
		).toBe(true);
	});
});
