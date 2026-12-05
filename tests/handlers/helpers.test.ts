import { describe, expect, test } from "bun:test";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { handleAdGuard } from "@/events/messageCreate/adGuard";
import { handleAiMention } from "@/events/messageCreate/aiMention";
import { handleMemes } from "@/events/messageCreate/memes";
import { handlePepedown } from "@/events/messageReactionAdd/pepedown";
import { handleStarboard } from "@/events/messageReactionAdd/starboard";
import { AuthMiddleware } from "@/middlewares/allowedRoles";
import { CooldownMiddleware } from "@/middlewares/cooldown";
import { TempRoleService } from "@/services/tempRoleService";
import { createTestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

describe("middlewares", () => {
	test("auth allows everyone and blocks missing roles", async () => {
		const calls: string[] = [];
		const context = {
			command: { props: {} },
			member: { roles: { keys: [] } },
			write: async () => {
				calls.push("write");
			},
		};
		await AuthMiddleware({
			context: context as never,
			next: () => {
				calls.push("next");
			},
			stop: () => {
				calls.push("stop");
			},
		});
		expect(calls).toEqual(["next"]);

		const blocked = { ...context, command: { props: { requiredRoles: [CONFIG.ROLES.ADMIN] } } };
		calls.length = 0;
		await AuthMiddleware({
			context: blocked as never,
			next: () => {
				calls.push("next");
			},
			stop: () => {
				calls.push("stop");
			},
		});
		expect(calls).toEqual(["write", "stop"]);
	});

	test("cooldown blocks repeated commands", async () => {
		const database = await createTestDatabase();
		const runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord: new FakeDiscord(),
			clock: new FakeClock(),
			logger: silentLogger,
		});
		setRuntime(runtime);
		const context = {
			command: { props: { cooldown: 60, cooldownKey: "test" }, name: "test" },
			author: { id: "user" },
			member: { roles: { keys: [] } },
			write: async () => {},
		};
		let stopped = false;
		await CooldownMiddleware({
			context: context as never,
			next: () => {},
			stop: () => {
				stopped = true;
			},
		});
		expect(stopped).toBe(false);
		stopped = false;
		await CooldownMiddleware({
			context: context as never,
			next: () => {},
			stop: () => {
				stopped = true;
			},
		});
		expect(stopped).toBe(true);
		resetRuntime();
		await database.close();
	});
});

describe("reaction and message helpers", () => {
	test("tempRole removes the role from the payload", async () => {
		let handler: ((job: never) => Promise<void>) | undefined;
		const scheduler = {
			register: (_type: string, callback: (job: never) => Promise<void>) => {
				handler = callback;
			},
		};
		const discord = new FakeDiscord();
		new TempRoleService(scheduler as never, discord, silentLogger);
		await handler?.({
			id: "temp_role_remove:user",
			userId: "user",
			jobType: "temp_role_remove",
			payload: JSON.stringify({ guildId: "guild", roleId: "role" }),
		} as never);
		expect(discord.roles.at(-1)).toMatchObject({ action: "remove", roleId: "role" });
	});

	test("starboard posts, edits and removes entries", async () => {
		const database = await createTestDatabase();
		const discord = new FakeDiscord();
		const runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord,
			clock: new FakeClock(),
			logger: silentLogger,
		});
		setRuntime(runtime);
		const sent: unknown[] = [];
		const client = {
			messages: {
				fetch: async () => ({
					id: "m1",
					channelId: "c1",
					url: "https://discord.com/x",
					content: "hola",
					author: { toString: () => "<@author>" },
					attachments: [],
					reactions: [{ emoji: { name: CONFIG.EMOJIS.STAR }, count: 3 }],
				}),
				write: async (_channelId: string, payload: unknown) => {
					sent.push(payload);
					return { id: "starboard1" };
				},
				edit: async () => ({}),
				delete: async () => ({}),
			},
		};
		const reaction = {
			emoji: { name: CONFIG.EMOJIS.STAR, id: null },
			messageId: "m1",
			channelId: "c1",
			guildId: "g",
		};
		await handleStarboard(reaction as never, client as never);
		expect(sent).toHaveLength(1);
		expect(await runtime.repos.community.getStarboard("m1")).toBe("starboard1");

		await handleStarboard(reaction as never, client as never);
		expect(sent).toHaveLength(1);

		const below = {
			...client,
			messages: {
				...client.messages,
				fetch: async () => ({
					...(await client.messages.fetch()),
					reactions: [{ emoji: { name: CONFIG.EMOJIS.STAR }, count: 1 }],
				}),
			},
		};
		await handleStarboard(reaction as never, below as never);
		expect(await runtime.repos.community.getStarboard("m1")).toBeNull();
		resetRuntime();
		await database.close();
	});

	test("pepedown applies and schedules the role", async () => {
		const database = await createTestDatabase();
		const discord = new FakeDiscord();
		const runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord,
			clock: new FakeClock(),
			logger: silentLogger,
		});
		setRuntime(runtime);
		const client = {
			messages: {
				fetch: async () => ({
					reactions: [
						{
							emoji: { id: CONFIG.EMOJIS.PEPEDOWN, name: "pepedown" },
							count: 5,
						},
					],
				}),
			},
			members: { fetch: async () => ({ roles: { keys: [] } }) },
		};
		await handlePepedown(
			{
				emoji: { id: CONFIG.EMOJIS.PEPEDOWN, name: "pepedown" },
				messageId: "m",
				channelId: "c",
				guildId: "g",
				messageAuthorId: "u",
			} as never,
			client as never,
		);
		expect(
			discord.roles.some(
				(entry) => entry.action === "add" && entry.roleId === CONFIG.ROLES.PEPEDOWN,
			),
		).toBe(true);
		resetRuntime();
		await database.close();
	});

	test("adGuard records and blocks repeated ads", async () => {
		const database = await createTestDatabase();
		const runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord: new FakeDiscord(),
			clock: new FakeClock(),
			logger: silentLogger,
		});
		setRuntime(runtime);
		let deleted = 0;
		const client = {
			messages: { write: async () => ({ id: "notice", channelId: "c" }), delete: async () => {} },
		};
		const message = {
			channelId: CONFIG.AD_GUARD.CHANNELS[0],
			content: "busco desarrollador",
			attachments: [],
			author: { id: "u" },
			delete: async () => {
				deleted += 1;
			},
		};
		expect(await handleAdGuard(message as never, client as never)).toBe(false);
		expect(await handleAdGuard(message as never, client as never)).toBe(true);
		expect(deleted).toBe(1);
		resetRuntime();
		await database.close();
	});

	test("memes deletes text-only posts and reacts to media", async () => {
		let deleted = 0;
		const reactions: string[] = [];
		const client = {
			messages: { write: async () => ({ id: "n", channelId: "c" }), delete: async () => {} },
			reactions: {
				add: async (_id: string, _channel: string, emoji: string) => {
					reactions.push(emoji);
				},
			},
		};
		const text = {
			channelId: CONFIG.CHANNELS.MEMES,
			content: "solo texto",
			attachments: [],
			embeds: [],
			author: { id: "u", username: "u" },
			member: { displayName: "u" },
			delete: async () => {
				deleted += 1;
			},
		};
		await handleMemes(text as never, client as never);
		expect(deleted).toBe(1);

		await handleMemes(
			{ ...text, content: "https://example.com/meme.png" } as never,
			client as never,
		);
		expect(reactions.length).toBe(CONFIG.MEMES_REACTIONS.length);
	});

	test("aiMention replies to empty mentions", async () => {
		const database = await createTestDatabase();
		const runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord: new FakeDiscord(),
			clock: new FakeClock(),
			logger: silentLogger,
		});
		setRuntime(runtime);
		let reply = "";
		const message = {
			channelId: "c",
			guildId: "g",
			content: "",
			attachments: [],
			author: { id: "u", username: "u" },
			member: { displayName: "u" },
			mentions: { users: [{ id: "bot" }] },
			reply: async (payload: { content: string }) => {
				reply = payload.content;
			},
			referencedMessage: null,
		};
		const client = { me: { id: "bot" }, messages: { list: async () => [] } };
		expect(await handleAiMention(message as never, client as never)).toBe(true);
		expect(reply).toContain("¿En qué te ayudo?");
		resetRuntime();
		await database.close();
	});
});
