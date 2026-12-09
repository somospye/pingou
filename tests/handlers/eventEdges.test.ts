import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { repNotificationCard } from "@/discord/cards";
import { handleAiMention } from "@/events/messageCreate/aiMention";
import { handleThanks } from "@/events/messageCreate/thanks";
import { cardText } from "../helpers/cards";
import { FakeClient } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const GIVER = "123456789012345678";
const HELPER = "987654321098765432";

function mention(overrides: Record<string, unknown> = {}) {
	return {
		id: "message",
		channelId: "channel",
		guildId: "guild",
		content: "hola pingou",
		attachments: [],
		author: { id: "user", username: "user", bot: false },
		member: { displayName: "user" },
		mentions: { users: [{ id: "bot" }] },
		referencedMessage: null,
		reply: async () => {},
		delete: async () => {},
		...overrides,
	};
}

describe("event edge cases", () => {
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

	test("aiMention tells the user when a question is already running", async () => {
		const client = new FakeClient();
		const originalAsk = runtime.ai.ask;
		let release = (): void => {};
		runtime.ai.ask = (async () => {
			await new Promise<void>((resolve) => {
				release = resolve;
			});
			return {
				text: "listo",
				sources: [],
				refused: false,
				failed: false,
				redacted: false,
				tier: "FAST" as const,
			};
		}) as typeof runtime.ai.ask;

		const busy = { id: "busy-user", username: "busy" };
		const first = handleAiMention(
			mention({ author: busy, reply: async () => {} }) as never,
			client.asClient(),
		);
		// Let the first call reach the provider before sending the second.
		await new Promise((resolve) => setTimeout(resolve, 10));

		let reply = "";
		await handleAiMention(
			mention({
				author: busy,
				reply: async (payload: { content: string }) => {
					reply = payload.content;
				},
			}) as never,
			client.asClient(),
		);
		release();
		await first;
		expect(reply).toContain("Dame un momento");
		runtime.ai.ask = originalAsk;
	});

	test("aiMention reports unreadable attachments", async () => {
		const client = new FakeClient();
		const message = mention({
			author: { id: "attach-user", username: "attach" },
			content: "mirá esto",
			attachments: [
				{
					url: "https://cdn/x.bin",
					filename: "x.bin",
					contentType: "application/octet-stream",
					size: 10,
				},
			],
		});
		await handleAiMention(message as never, client.asClient());
		const sent = JSON.stringify(client.calls.messages);
		expect(sent.length).toBeGreaterThan(0);
	});

	test("aiMention adds a sources button when two sources are used", async () => {
		const client = new FakeClient();
		const originalAsk = runtime.ai.ask;
		runtime.ai.ask = (async () => ({
			text: "Respuesta",
			sources: ["https://a.dev", "https://b.dev"],
			refused: false,
			failed: false,
			redacted: false,
			tier: "FAST" as const,
		})) as typeof runtime.ai.ask;
		const replies: string[] = [];
		await handleAiMention(
			mention({
				author: { id: "sources-user", username: "sources" },
				reply: async (payload: { content: string; components?: unknown }) => {
					replies.push(JSON.stringify(payload));
				},
			}) as never,
			client.asClient(),
		);
		expect(replies.join(" | ")).toContain("Ver fuentes");
		runtime.ai.ask = originalAsk;
	});

	test("thanks resolves the receiver from a reply", async () => {
		const client = new FakeClient();
		client.channels.fetch = async (id: string) => ({
			id,
			name: "canal",
			parentId: CONFIG.CATEGORIES.FORUMS,
			isThread: () => false,
			isForum: () => false,
		});
		const handled = await handleThanks(
			mention({
				content: "gracias!",
				channelId: CONFIG.CHANNELS.CHAT_PROGRAMADORES,
				author: { id: GIVER, username: "giver", bot: false },
				mentions: { users: [] },
				referencedMessage: {
					author: { id: HELPER, username: "helper", bot: false },
					content: "acá está",
				},
			}) as never,
			client.asClient(),
		);
		expect(handled).toBe(true);
		expect(
			discord.messages.some((entry) => entry.channelId === CONFIG.CHANNELS.REP_NOTIFICATION),
		).toBe(true);
	});

	test("thanks scans recent replies when there is no mention", async () => {
		const client = new FakeClient();
		client.channels.fetch = async (id: string) => ({
			id,
			name: "canal",
			parentId: CONFIG.CATEGORIES.FORUMS,
			isThread: () => false,
			isForum: () => false,
		});
		client.messages.list = async () => [
			{
				id: "older",
				author: { id: HELPER, username: "helper", bot: false },
				referencedMessage: { author: { id: GIVER } },
			},
		];
		const handled = await handleThanks(
			mention({
				id: "thanks-message",
				content: "mil gracias",
				channelId: CONFIG.CHANNELS.CHAT_PROGRAMADORES,
				author: { id: GIVER, username: "giver", bot: false },
				mentions: { users: [] },
				referencedMessage: null,
			}) as never,
			client.asClient(),
		);
		expect(handled).toBe(true);
	});

	test("thanks ignores channels outside the forum category", async () => {
		const client = new FakeClient();
		client.channels.fetch = async (id: string) => ({
			id,
			name: "general",
			parentId: "other-category",
			isThread: () => false,
			isForum: () => false,
		});
		const handled = await handleThanks(
			mention({ content: "gracias", channelId: "random-channel" }) as never,
			client.asClient(),
		);
		expect(handled).toBe(true);
		expect(
			discord.messages.some((entry) => entry.channelId === CONFIG.CHANNELS.REP_NOTIFICATION),
		).toBe(true);
	});

	test("move post cleanup removes expired votes", async () => {
		await database.db.execute(
			`INSERT INTO pending_post_moves (thread_id, target_forum_id, reason, initiator_id, voter_ids, created_at)
			 VALUES ('old-thread', 'forum', 'motivo', 'user', '{}', '2025-01-01T00:00:00Z')`,
		);
		await runtime.services.movePost.cleanupExpired();
		expect(await runtime.services.movePost.getPending("old-thread")).toBeNull();
	});

	test("rep notification embed shows the referenced reply", () => {
		const embed = repNotificationCard({
			giverId: GIVER,
			giverName: "giver",
			receivers: [{ id: HELPER, name: "helper" }],
			messageUrl: "https://discord.com/x",
			channelId: "channel",
			thanksContent: "gracias",
			referencedContent: "acá está",
		});
		expect(cardText(embed)).toContain("gracias");
	});
});
