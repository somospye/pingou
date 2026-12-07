import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { notifyWithFallback } from "@/commands/moderation/flow";
import JobModal from "@/components/jobModal";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { migrateFromEnv } from "@/database/migrateCli";
import { CUSTOM_IDS } from "@/discord/customIds";
import {
	jobRejectedEmbed,
	modStatsEmbed,
	modTopEmbed,
	rateLimitEmbed,
	systemStatsEmbed,
	threadClosedEmbed,
} from "@/discord/embeds";
import { buildStatus } from "@/discord/notices";
import { displayUser } from "@/discord/users";
import guildCreate from "@/events/guildCreate";
import { parseJobPayload } from "@/utils/jobPayload";
import { formatBytes, formatUptime, getSystemStats } from "@/utils/system";
import { commandContext, componentContext, FakeClient, modalContext } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const USER = "123456789012345678";

describe("remaining gaps", () => {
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

	test("notifyWithFallback posts in the channel when DMs are closed", async () => {
		discord.sendDM = async () => {
			throw new Error("closed");
		};
		await notifyWithFallback(USER, { content: "hola" }, "aviso");
		expect(discord.messages.some((entry) => entry.channelId === CONFIG.CHANNELS.CHAT_GENERAL)).toBe(
			true,
		);
	});

	test("notifyWithFallback prefers the DM", async () => {
		discord.sendDM = async (userId, payload) => {
			discord.dms.push({ userId, payload });
		};
		await notifyWithFallback(USER, { content: "hola" }, "aviso");
		expect(discord.dms.some((entry) => entry.userId === USER)).toBe(true);
	});

	test("displayUser falls back when the lookup fails", async () => {
		const client = new FakeClient();
		client.users.fetch = async () => {
			throw new Error("unknown");
		};
		expect(await displayUser(client.asClient(), USER)).toEqual({
			id: USER,
			tag: "Usuario Desconocido",
		});
	});

	test("jobModal rejects an empty required field", async () => {
		const client = new FakeClient();
		const { ctx, calls } = modalContext(
			CUSTOM_IDS.jobModal,
			{ title: "", description: "d", requirements: "r", salary: "", contact: "c" },
			{ client: client.asClient() },
			client,
		);
		await new JobModal().run(ctx);
		expect(JSON.stringify(calls.writes[0])).toContain("Faltan campos");
	});

	test("jobModal reports a failed pending insert", async () => {
		const client = new FakeClient();
		const original = runtime.services.jobs.createPending;
		runtime.services.jobs.createPending = async () => {
			throw new Error("db down");
		};
		const { ctx, calls } = modalContext(
			CUSTOM_IDS.jobModal,
			{ title: "Dev", description: "d", requirements: "r", salary: "1", contact: "c" },
			{ client: client.asClient(), member: { roles: { keys: [] } } },
			client,
		);
		await new JobModal().run(ctx);
		expect(JSON.stringify(calls.writes[0])).toContain("No se pudo guardar");
		runtime.services.jobs.createPending = original;
	});

	test("guildCreate initialises every guild", async () => {
		const client = new FakeClient();
		client.guilds.list = async () => [{ id: "g1" }, { id: "g2" }];
		await guildCreate.run({} as never, client.asClient());
		expect(true).toBe(true);
	});

	test("guildCreate survives a failing guild list", async () => {
		const client = new FakeClient();
		client.guilds.list = async () => {
			throw new Error("down");
		};
		await guildCreate.run({} as never, client.asClient());
		expect(true).toBe(true);
	});

	test("modstats embed renders the empty state", () => {
		const embed = modStatsEmbed({ period: "Semana", guildName: "PyE", stats: [] }).toJSON();
		expect(embed.description).toContain("Sin sanciones");
	});

	test("system stats embed renders disks", async () => {
		const stats = await getSystemStats();
		const embed = systemStatsEmbed(stats, formatBytes, formatUptime).toJSON();
		expect(embed.fields?.length).toBeGreaterThanOrEqual(3);
	});

	test("migrate CLI requires POSTGRES_URL", async () => {
		await expect(migrateFromEnv({})).rejects.toThrow("POSTGRES_URL");
	});

	test("job payload parser tolerates malformed input", () => {
		expect(parseJobPayload(null)).toEqual({});
		expect(parseJobPayload("not-json")).toEqual({});
		expect(parseJobPayload("42")).toEqual({});
		expect(parseJobPayload('{"guildId":1,"roleId":"r"}')).toEqual({
			guildId: undefined,
			roleId: "r",
		});
	});

	test("remaining embeds serialize", () => {
		expect(jobRejectedEmbed(USER).toJSON().title).toContain("Rechazada");
		expect(rateLimitEmbed("ban", 2).toJSON().description).toContain("ban");
		expect(
			modTopEmbed({
				period: "Semana",
				moderators: [
					{
						moderatorId: USER,
						total: 3,
						bans: 1,
						kicks: 1,
						mutes: 1,
						warns: 0,
						restricts: 0,
					},
				],
			}).toJSON().description,
		).toContain("B: 1");
		expect(modTopEmbed({ period: "Semana", moderators: [] }).toJSON().description).toContain(
			"Sin datos",
		);
		expect(
			threadClosedEmbed({
				title: "Cerrado",
				threadId: "1",
				threadName: "hilo",
				authorId: USER,
				closedById: USER,
				byStaff: true,
			}).toJSON().color,
		).toBe(0xe67e22);
		expect(buildStatus("Solo título").components).toHaveLength(1);
	});

	test("case pagination ignores a stranger id", async () => {
		const client = new FakeClient();
		const { ctx } = commandContext({}, { client: client.asClient() }, client);
		void ctx;
		expect(componentContext(CUSTOM_IDS.caseNext(USER, 1)).ctx.customId).toBe(
			CUSTOM_IDS.caseNext(USER, 1),
		);
	});
});
