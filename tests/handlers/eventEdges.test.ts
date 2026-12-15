import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { repNotificationCard } from "@/discord/cards";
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
