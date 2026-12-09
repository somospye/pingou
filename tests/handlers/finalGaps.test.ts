import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { enforceLimit } from "@/commands/moderation/flow";
import RestrictCommand from "@/commands/moderation/restrict";
import AddRepCommand from "@/commands/reputation/addRep";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { runMigrations } from "@/database/migrate";
import { handleAutoThread } from "@/events/messageCreate/autoThread";
import { AuthMiddleware } from "@/middlewares/allowedRoles";
import { commandContext, FakeClient } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const TARGET = "123456789012345678";

function user(id = TARGET, bot = false) {
	return { id, username: `user-${id}`, bot, avatarURL: () => undefined };
}

describe("final gaps", () => {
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
		discord.members.set(`guild:${TARGET}`, {
			id: TARGET,
			username: "target",
			displayName: "target",
			roles: [],
		});
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	test("enforceLimit reports the daily limit", async () => {
		await runtime.services.moderation.logAction({
			type: "kick",
			targetUserId: TARGET,
			moderatorId: "limited-helper",
			guildId: "guild",
			reason: "spam",
		});
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{},
			{
				client: client.asClient(),
				author: { id: "limited-helper", username: "helper" },
				member: { roles: { keys: [CONFIG.ROLES.HELPER] } },
			},
			client,
		);
		expect(await enforceLimit(ctx as never, "kick")).toBe(false);
		expect(JSON.stringify(calls.edits[0])).toContain("Llegaste a tu límite");
	});

	test("enforceLimit denies users without a moderator role", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{},
			{
				client: client.asClient(),
				author: { id: "nobody", username: "nobody" },
				member: { roles: { keys: [] } },
			},
			client,
		);
		expect(await enforceLimit(ctx as never, "ban")).toBe(false);
		expect(JSON.stringify(calls.edits[0])).toContain("Acceso denegado");
	});

	test("add-rep rejects bots and self reputation", async () => {
		const client = new FakeClient();
		const bot = commandContext(
			{ usuario: user(TARGET, true), cantidad: 1 },
			{ client: client.asClient() },
			client,
		);
		await new AddRepCommand().run(bot.ctx as never);
		expect(JSON.stringify(bot.calls.writes[0])).toContain("bot");

		const self = commandContext(
			{ usuario: user("mod"), cantidad: 1 },
			{ client: client.asClient(), author: { id: "mod", username: "mod" } },
			client,
		);
		await new AddRepCommand().run(self.ctx as never);
		expect(JSON.stringify(self.calls.writes[0])).toContain("vos mismo");
	});

	test("restrict rejects bots", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ usuario: user(TARGET, true), tipo: "VOZ", duracion: "1h", razon: "spam" },
			{ client: client.asClient() },
			client,
		);
		await new RestrictCommand().run(ctx as never);
		expect(calls.writes.length).toBe(1);
	});

	test("auth middleware stops when the role list is empty", async () => {
		const calls: string[] = [];
		await AuthMiddleware({
			context: {
				command: { props: { requiredRoles: ["123456789012345678"] } },
				member: undefined,
				write: async () => {
					calls.push("write");
				},
			} as never,
			next: () => {
				calls.push("next");
			},
			stop: () => {
				calls.push("stop");
			},
		});
		expect(calls).toEqual(["write", "stop"]);
	});

	test("autoThread mentions the author in generic channels", async () => {
		const client = new FakeClient();
		const handled = await handleAutoThread(
			{
				id: "message",
				channelId: CONFIG.AUTO_THREAD_CHANNELS[3] ?? CONFIG.AUTO_THREAD_CHANNELS[0],
				content: "hola",
				author: { id: TARGET, username: "user" },
				attachments: [],
				embeds: [],
				mentions: { users: [] },
				referencedMessage: null,
			} as never,
			client.asClient(),
		);
		expect(handled).toBe(true);
		expect(JSON.stringify(client.calls.messages)).toContain(`<@${TARGET}>`);
	});

	test("scheduler cancel removes a pending job", async () => {
		await runtime.services.scheduler.schedule("bump_reminder", "cancel-user", 60_000);
		await runtime.services.scheduler.cancel("bump_reminder", "cancel-user");
		const rows = await runtime.repos.scheduler.findByUserAndType("cancel-user", "bump_reminder");
		expect(rows).toHaveLength(0);
	});

	test("migrations report a failing statement", async () => {
		const failing = async <T>(sql: string): Promise<T[]> => {
			if (sql.includes("CREATE TABLE IF NOT EXISTS users")) throw new Error("boom");
			return [];
		};
		await expect(runMigrations(failing, silentLogger)).rejects.toThrow("Migration 0001_baseline");
	});
});
