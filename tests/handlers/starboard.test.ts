import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import type { MessageInfo } from "@/core/ports";
import { type RawComponent, starboardCard } from "@/discord/cards";
import messageDelete from "@/events/messageDelete";
import { handleStarboard } from "@/events/messageReactionAdd/starboard";
import reactionRemove from "@/events/messageReactionRemove";
import reactionRemoveAll from "@/events/messageReactionRemove/all";
import reactionRemoveEmoji from "@/events/messageReactionRemove/emoji";
import messageUpdate from "@/events/messageUpdate";
import { cardJson, cardText } from "../helpers/cards";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const GUILD = "777777777777777777";
const CHANNEL = "123456789012345678";
const AUTHOR = "111111111111111111";
const text = (body: unknown) => cardText(body as { components?: unknown[] });

let counter = 0;
function message(overrides: Partial<MessageInfo> = {}): MessageInfo {
	counter += 1;
	return {
		id: `90000000000000000${counter}`,
		channelId: CHANNEL,
		guildId: GUILD,
		content: "Por fin funcionó el deploy a la primera",
		authorId: AUTHOR,
		authorName: "ana",
		authorAvatar: "https://cdn.discordapp.com/avatars/1/a.png",
		authorBot: false,
		attachments: [],
		url: `https://discord.com/channels/${GUILD}/${CHANNEL}/x`,
		createdAt: new Date("2026-01-01T12:00:00Z"),
		reference: null,
		...overrides,
	};
}

const stars = (...ids: string[]) => ids.map((id) => ({ id, bot: false }));

describe("starboard", () => {
	let database: TestDatabase;
	let runtime: Runtime;
	let discord: FakeDiscord;

	const react = (msg: MessageInfo) =>
		handleStarboard({
			channelId: msg.channelId,
			messageId: msg.id,
			guildId: GUILD,
			emoji: { name: "⭐" },
		});
	const entries = () => discord.messages.filter((m) => m.channelId === CONFIG.CHANNELS.STARBOARD);

	beforeAll(async () => {
		database = await createTestDatabase();
		discord = new FakeDiscord();
		runtime = createRuntime({
			env: parseEnv({
				NODE_ENV: "test",
				BOT_TOKEN: "t",
				POSTGRES_URL: "postgres://t",
				ENABLE_MESSAGE_CONTENT: "true",
			}),
			database,
			discord,
			clock: new FakeClock(new Date("2026-01-01T00:00:00Z")),
			logger: silentLogger,
		});
		setRuntime(runtime);
	});

	beforeEach(() => {
		discord.channels.set(CHANNEL, {
			id: CHANNEL,
			name: "general",
			isThread: false,
			isForum: false,
		});
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	test("the author's own star and bot stars do not count", async () => {
		const msg = message();
		discord.discordMessages.set(msg.id, msg);
		discord.reactionUsers.set(msg.id, [...stars(AUTHOR, "u1", "u2"), { id: "bot", bot: true }]);
		const before = entries().length;
		await react(msg);
		expect(entries().length).toBe(before);

		discord.reactionUsers.set(msg.id, [...stars(AUTHOR, "u1", "u2", "u3")]);
		await react(msg);
		expect(entries().length).toBe(before + 1);
		expect(text(entries().at(-1)?.payload)).toContain("⭐ **3** · <@111111111111111111>");
		expect(await runtime.repos.community.getStarboard(msg.id)).not.toBeNull();
	});

	test("counts update live, and the entry stays until it drops below the margin", async () => {
		const msg = message();
		discord.discordMessages.set(msg.id, msg);
		discord.reactionUsers.set(msg.id, stars("u1", "u2", "u3", "u4", "u5"));
		await react(msg);
		const entryId = await runtime.repos.community.getStarboard(msg.id);
		expect(text(entries().at(-1)?.payload)).toContain("🌟 **5**");

		discord.reactionUsers.set(msg.id, stars("u1", "u2"));
		await react(msg);
		expect(discord.edits.at(-1)?.messageId).toBe(entryId ?? "");
		expect(text(discord.edits.at(-1)?.payload)).toContain("⭐ **2**");
		expect(await runtime.repos.community.getStarboard(msg.id)).toBe(entryId);

		discord.reactionUsers.set(msg.id, stars("u1"));
		await react(msg);
		expect(discord.deleted.at(-1)).toEqual({
			channelId: CONFIG.CHANNELS.STARBOARD,
			messageId: entryId ?? "",
		});
		expect(await runtime.repos.community.getStarboard(msg.id)).toBeNull();
	});

	test("simultaneous reactions publish only one entry", async () => {
		const msg = message();
		discord.discordMessages.set(msg.id, msg);
		discord.reactionUsers.set(msg.id, stars("u1", "u2", "u3"));
		const before = entries().length;
		await Promise.all([react(msg), react(msg), react(msg)]);
		expect(entries().length).toBe(before + 1);
	});

	test("bots, NSFW channels, staff channels and the starboard itself are ignored", async () => {
		const before = entries().length;
		const bot = message({ authorBot: true });
		discord.discordMessages.set(bot.id, bot);
		discord.reactionUsers.set(bot.id, stars("u1", "u2", "u3"));
		await react(bot);

		const nsfwChannel = "222222222222222222";
		discord.channels.set(nsfwChannel, {
			id: nsfwChannel,
			name: "nsfw",
			isThread: false,
			isForum: false,
			nsfw: true,
		});
		const nsfw = message({ channelId: nsfwChannel });
		discord.discordMessages.set(nsfw.id, nsfw);
		discord.reactionUsers.set(nsfw.id, stars("u1", "u2", "u3"));
		await react(nsfw);

		const thread = "333333333333333333";
		discord.channels.set(thread, {
			id: thread,
			name: "hilo",
			isThread: true,
			isForum: false,
			parentId: nsfwChannel,
		});
		const inThread = message({ channelId: thread });
		discord.discordMessages.set(inThread.id, inThread);
		discord.reactionUsers.set(inThread.id, stars("u1", "u2", "u3"));
		await react(inThread);

		for (const channelId of [CONFIG.CHANNELS.MOD_LOG, CONFIG.CHANNELS.STARBOARD]) {
			const staff = message({ channelId });
			discord.discordMessages.set(staff.id, staff);
			discord.reactionUsers.set(staff.id, stars("u1", "u2", "u3"));
			await react(staff);
		}
		expect(entries().length).toBe(before);
	});

	test("other emojis and a missing intent do nothing", async () => {
		const msg = message();
		discord.discordMessages.set(msg.id, msg);
		discord.reactionUsers.set(msg.id, stars("u1", "u2", "u3"));
		const before = entries().length;
		await handleStarboard({
			channelId: CHANNEL,
			messageId: msg.id,
			guildId: GUILD,
			emoji: { name: "🔥" },
		});

		const off = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord,
			logger: silentLogger,
		});
		setRuntime(off);
		await react(msg);
		setRuntime(runtime);
		expect(entries().length).toBe(before);
	});

	test("an edited original updates its entry and a deleted one removes it", async () => {
		const msg = message();
		discord.discordMessages.set(msg.id, msg);
		discord.reactionUsers.set(msg.id, stars("u1", "u2", "u3"));
		await react(msg);
		const entryId = await runtime.repos.community.getStarboard(msg.id);

		discord.discordMessages.set(msg.id, { ...msg, content: "Texto corregido" });
		await messageUpdate.run(
			[
				{
					id: msg.id,
					channelId: CHANNEL,
					guildId: GUILD,
					content: "Texto corregido",
					attachments: [],
					author: { id: AUTHOR, bot: false },
				},
				undefined,
			] as never,
			{} as never,
			"" as never,
		);
		expect(text(discord.edits.at(-1)?.payload)).toContain("Texto corregido");

		await messageDelete.run(
			{ id: msg.id, channelId: CHANNEL } as never,
			{ channels: { fetch: async () => null } } as never,
			"" as never,
		);
		expect(discord.deleted.at(-1)?.messageId).toBe(entryId ?? "");
		expect(await runtime.repos.community.getStarboard(msg.id)).toBeNull();
	});

	test("removing stars, all reactions or all ⭐ updates the entry", async () => {
		const msg = message();
		discord.discordMessages.set(msg.id, msg);
		discord.reactionUsers.set(msg.id, stars("u1", "u2", "u3", "u4"));
		await react(msg);
		const payload = { channelId: CHANNEL, messageId: msg.id, guildId: GUILD };

		discord.reactionUsers.set(msg.id, stars("u1", "u2", "u3"));
		await reactionRemove.run(
			{ ...payload, emoji: { name: "⭐" } } as never,
			{} as never,
			"" as never,
		);
		expect(text(discord.edits.at(-1)?.payload)).toContain("⭐ **3**");

		discord.reactionUsers.set(msg.id, stars("u1", "u2"));
		await reactionRemoveEmoji.run(
			{ ...payload, emoji: { name: "⭐" } } as never,
			{} as never,
			"" as never,
		);
		expect(text(discord.edits.at(-1)?.payload)).toContain("⭐ **2**");

		discord.reactionUsers.set(msg.id, []);
		await reactionRemoveAll.run(payload as never, {} as never, "" as never);
		expect(await runtime.repos.community.getStarboard(msg.id)).toBeNull();
	});

	test("an entry deleted by hand is published again", async () => {
		const msg = message();
		discord.discordMessages.set(msg.id, msg);
		discord.reactionUsers.set(msg.id, stars("u1", "u2", "u3"));
		await react(msg);
		const original = discord.editMessage.bind(discord);
		discord.editMessage = async () => {
			throw new Error("Unknown Message");
		};
		discord.reactionUsers.set(msg.id, stars("u1", "u2", "u3", "u4"));
		const before = entries().length;
		await react(msg);
		discord.editMessage = original;
		expect(entries().length).toBe(before + 1);
		expect(await runtime.repos.community.getStarboard(msg.id)).toBe(
			`msg-${discord.messages.length}`,
		);
	});

	test("the card shows the reply, images in a gallery, other files and a jump button", () => {
		const built = starboardCard({
			count: 12,
			guildId: GUILD,
			message: message({
				content: "",
				reference: { authorName: "beto", content: "¿alguien sabe   usar Bun?" },
				attachments: [
					{ url: "https://cdn/a.png", filename: "a.png", contentType: "image/png", size: 1 },
					{ url: "https://cdn/SPOILER_b.jpg", filename: "SPOILER_b.jpg", size: 1 },
					{ url: "https://cdn/c.zip", filename: "c.zip", contentType: "application/zip", size: 1 },
				],
			}),
		});
		const body = cardText(built);
		expect(body).toContain("💫 **12**");
		expect(body).toContain("Respondiendo a **beto**: ¿alguien sabe usar Bun?");
		expect(body).toContain("(sin texto)");
		expect(body).toContain("Archivos: `c.zip`");
		const [container] = cardJson(built);
		const types = container?.components?.map((c) => c.type);
		expect(types).toEqual([9, 12, 10, 14, 10, 1]);
		const gallery = container?.components?.[1] as RawComponent & {
			items: Array<{ spoiler?: boolean }>;
		};
		expect(gallery.items.map((item) => Boolean(item.spoiler))).toEqual([false, true]);
		expect(JSON.stringify(container?.components?.at(-1))).toContain("Ir al mensaje");

		const noAvatar = cardJson(
			starboardCard({ count: 25, guildId: GUILD, message: message({ authorAvatar: undefined }) }),
		)[0];
		expect(noAvatar?.components?.slice(0, 2).map((c) => c.type)).toEqual([10, 10]);
		expect(cardText(starboardCard({ count: 25, guildId: GUILD, message: message() }))).toContain(
			"✨ **25**",
		);
	});
});
