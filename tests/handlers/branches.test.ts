import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import DelInvitesCommand from "@/commands/invites/delinvites";
import AddRepCommand from "@/commands/reputation/addRep";
import AiForgetButton from "@/components/aiForgetButton";
import BumpRoleButton from "@/components/bumpRoleButton";
import ReportModal from "@/components/reportModal";
import ThreadCloseButton from "@/components/threadCloseButton";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock, systemClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { CUSTOM_IDS } from "@/discord/customIds";
import guildMemberAdd from "@/events/guildMemberAdd";
import { handleAdGuard } from "@/events/messageCreate/adGuard";
import { handleAiMention } from "@/events/messageCreate/aiMention";
import messageDelete from "@/events/messageDelete";
import { handlePepedown } from "@/events/messageReactionAdd/pepedown";
import { commandContext, componentContext, FakeClient } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const USER = "123456789012345678";
const OTHER = "987654321098765432";

describe("handler branches", () => {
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

	test("guildMemberAdd works without an invite", async () => {
		const client = new FakeClient();
		discord.invites.set("guild", []);
		await guildMemberAdd.run(
			{
				id: USER,
				guildId: "guild",
				username: "user",
				user: { avatarURL: () => undefined },
			} as never,
			client.asClient(),
		);
		expect(
			client.calls.messages.some((entry) => (entry as { kind?: string }).kind === "send"),
		).toBe(true);
	});

	test("guildMemberAdd logs an invite without inviter", async () => {
		const client = new FakeClient();
		discord.invites.set("guild", [{ code: "abc", uses: 1 }]);
		await runtime.services.invites.initGuild("guild");
		discord.invites.set("guild", [{ code: "abc", uses: 2 }]);
		await guildMemberAdd.run(
			{
				id: OTHER,
				guildId: "guild",
				username: "other",
				user: { avatarURL: () => undefined },
			} as never,
			client.asClient(),
		);
		expect(client.calls.messages.length).toBeGreaterThan(0);
	});

	test("messageDelete ignores posts whose parent is not a forum", async () => {
		const client = new FakeClient();
		client.channels.fetch = async (id: string) => ({
			id,
			name: "canal",
			parentId: "parent",
			ownerId: USER,
			isThread: () => id === "thread",
			isForum: () => false,
		});
		await messageDelete.run({ id: "thread", channelId: "thread" } as never, client.asClient());
		expect(client.calls.messages).toHaveLength(0);
	});

	test("adGuard falls back to a channel notice when DMs are closed", async () => {
		runtime.discord.sendDM = async () => {
			throw new Error("closed");
		};
		const client = new FakeClient();
		const message = {
			channelId: CONFIG.AD_GUARD.CHANNELS[0],
			content: "oferta repetida para probar fallback",
			attachments: [],
			author: { id: "fallback-user" },
			delete: async () => {},
		};
		await handleAdGuard(message as never, client.asClient());
		const handled = await handleAdGuard(message as never, client.asClient());
		expect(handled).toBe(true);
		expect(
			client.calls.messages.some((entry) => (entry as { kind?: string }).kind === "send"),
		).toBe(true);
	});

	test("aiMention answers with the unconfigured provider and forget cancel works", async () => {
		const client = new FakeClient();
		let reply = "";
		const message = {
			channelId: "c",
			guildId: "g",
			content: "hola pingou, cómo estás",
			attachments: [],
			author: { id: "fresh-user", username: "fresh" },
			member: { displayName: "fresh" },
			mentions: { users: [{ id: "bot" }] },
			reply: async (payload: { content: string }) => {
				reply = payload.content;
			},
			referencedMessage: null,
		};
		expect(await handleAiMention(message as never, client.asClient())).toBe(true);
		expect(reply.length).toBeGreaterThan(0);

		const cancel = componentContext(CUSTOM_IDS.aiForgetCancel);
		await new AiForgetButton().run(cancel.ctx);
		expect(cancel.calls.updates.length).toBe(1);
	});

	test("bump role toggles off and reports missing permissions", async () => {
		discord.roleList = [{ id: CONFIG.ROLES.BUMP, name: "bump" }];
		const client = new FakeClient();
		const off = componentContext(
			CUSTOM_IDS.bumpToggle,
			{ client: client.asClient(), member: { roles: { keys: [CONFIG.ROLES.BUMP] } } },
			client,
		);
		await new BumpRoleButton().run(off.ctx);
		expect(discord.roles.some((entry) => entry.action === "remove")).toBe(true);

		discord.roleList = [];
		discord.createRole = async () => {
			throw new Error("no perms");
		};
		const error = componentContext(CUSTOM_IDS.bumpToggle, { client: client.asClient() }, client);
		await new BumpRoleButton().run(error.ctx);
		expect(error.calls.edits.length).toBe(1);
	});

	test("thread close cancels and detects already closed threads", async () => {
		const cancel = componentContext(CUSTOM_IDS.threadCloseCancel);
		await new ThreadCloseButton().run(cancel.ctx);
		expect(cancel.calls.updates.length).toBe(1);

		const client = new FakeClient({ thread: true, threadName: "🔒 ya cerrado" });
		const closed = componentContext(
			CUSTOM_IDS.threadClose("job", USER),
			{ client: client.asClient() },
			client,
		);
		await new ThreadCloseButton().run(closed.ctx);
		expect(closed.calls.writes.length + closed.calls.updates.length).toBeGreaterThan(0);
	});

	test("reportModal rejects malformed ids", async () => {
		const client = new FakeClient();
		const { ctx, calls } = componentContext(
			"report:msg:bad",
			{ client: client.asClient() },
			client,
		);
		await new ReportModal().run(ctx as never);
		expect(calls.writes.length).toBe(1);
	});

	test("pepedown ignores members that already have the role", async () => {
		const client = {
			messages: {
				fetch: async () => ({
					reactions: [{ emoji: { id: CONFIG.EMOJIS.PEPEDOWN, name: "p" }, count: 5 }],
				}),
			},
			members: { fetch: async () => ({ roles: { keys: [CONFIG.ROLES.PEPEDOWN] } }) },
		};
		await handlePepedown(
			{
				emoji: { id: CONFIG.EMOJIS.PEPEDOWN, name: "p" },
				messageId: "m",
				channelId: "c",
				guildId: "g",
				messageAuthorId: "u",
			} as never,
			client as never,
		);
		expect(discord.roles.some((entry) => entry.action === "add" && entry.userId === "u")).toBe(
			false,
		);
	});

	test("addRep allows admins to grant multiple points", async () => {
		const client = new FakeClient();
		discord.members.set(`guild:${OTHER}`, {
			id: OTHER,
			username: "other",
			displayName: "other",
			roles: [],
		});
		const { ctx, calls } = commandContext(
			{
				usuario: { id: OTHER, username: "other", bot: false, avatarURL: () => undefined },
				cantidad: 3,
			},
			{ client: client.asClient(), member: { roles: { keys: [CONFIG.ROLES.ADMIN] } } },
			client,
		);
		await new AddRepCommand().run(ctx as never);
		expect(calls.writes.length).toBe(1);
	});

	test("delinvites keeps the vanity invite", async () => {
		const client = new FakeClient();
		client.guilds.fetch = async (id: string) => ({
			id,
			name: "guild",
			vanityUrlCode: "vanity",
		});
		client.invites.guilds.list = async () => [{ code: "vanity" }, { code: "normal" }];
		const { ctx, calls } = commandContext({}, { client: client.asClient() }, client);
		await new DelInvitesCommand().run(ctx as never);
		expect(calls.edits.length).toBe(1);
	});

	test("system clock timers can be cleared", () => {
		const timeout = systemClock.setTimeout(() => {}, 10);
		systemClock.clearTimeout(timeout);
		const interval = systemClock.setInterval(() => {}, 10);
		systemClock.clearInterval(interval);
	});
});
