import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import BanCommand from "@/commands/moderation/ban";
import MuteCommand from "@/commands/moderation/mute";
import RestrictCommand from "@/commands/moderation/restrict";
import AiForgetButton from "@/components/aiForgetButton";
import CasePagination from "@/components/casePagination";
import JobButtons from "@/components/jobButtons";
import RepButtons from "@/components/repButtons";
import ReportModal from "@/components/reportModal";
import ThreadCloseButton from "@/components/threadCloseButton";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { CUSTOM_IDS } from "@/discord/customIds";
import { commandContext, componentContext, FakeClient, modalContext } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

describe("Discord handlers", () => {
	let database: TestDatabase;
	let runtime: Runtime;
	let discord: FakeDiscord;

	beforeAll(async () => {
		database = await createTestDatabase();
		discord = new FakeDiscord();
		runtime = createRuntime({
			env: parseEnv({
				NODE_ENV: "test",
				BOT_TOKEN: "token",
				POSTGRES_URL: "postgres://test",
			}),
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

	test("repButtons credits the original giver, not the moderator", async () => {
		await runtime.repos.reputation.createPending({
			id: "notif-0",
			giverId: "giver",
			receiverId: "receiver",
			originalMessageId: "msg",
			originalChannelId: "channel",
		});
		discord.members.set("guild:receiver", {
			id: "receiver",
			username: "receiver",
			displayName: "receiver",
			roles: [CONFIG.ROLES.NOVATO],
		});
		const { ctx, calls } = componentContext(CUSTOM_IDS.repApprove(0));
		await new RepButtons().run(ctx);
		const history = await runtime.repos.reputation.findHistory("receiver");
		expect(history[0]?.points).toBe(1);
		expect(await runtime.repos.reputation.findPendingById("notif-0")).toBeNull();
		expect(calls.edits.length).toBeGreaterThan(0);
	});

	test("jobButtons blocks non-staff and mismatched users", async () => {
		await runtime.repos.jobs.createPending({
			id: "notif",
			userId: "123456789012345678",
			title: "Dev",
			description: "desc",
			requirements: "req",
			salary: null,
			contact: "mail",
		});

		const outsider = componentContext(CUSTOM_IDS.jobApprove("123456789012345678"), {
			member: { roles: { keys: [] } },
		});
		await new JobButtons().run(outsider.ctx);
		expect(outsider.calls.writes.length).toBe(1);

		const mismatch = componentContext(CUSTOM_IDS.jobApprove("111111111111111111"));
		await new JobButtons().run(mismatch.ctx);
		expect(mismatch.calls.edits[0]?.content).toContain("No se encontró");

		const staff = componentContext(CUSTOM_IDS.jobApprove("123456789012345678"), {
			member: { roles: { keys: [CONFIG.ROLES.MODERATOR] } },
		});
		await new JobButtons().run(staff.ctx);
		expect(
			discord.messages.some((message) => message.channelId === CONFIG.CHANNELS.JOBS_OFFERS),
		).toBe(true);
		expect(await runtime.repos.jobs.findPending("notif")).toBeNull();
	});

	test("aiForgetButton enforces ownership", async () => {
		await runtime.memory.record("123456789012345678", "channel", "guild", "hola", "hola!");
		const other = componentContext(CUSTOM_IDS.aiForgetConfirm("123456789012345678"), {
			author: { id: "intruder", username: "intruder" },
		});
		await new AiForgetButton().run(other.ctx);
		expect(JSON.stringify(other.calls.updates[0])).toContain("no es tuya");

		const owner = componentContext(CUSTOM_IDS.aiForgetConfirm("123456789012345678"), {
			author: { id: "123456789012345678", username: "123456789012345678" },
		});
		await new AiForgetButton().run(owner.ctx);
		expect(await runtime.memory.getContext("123456789012345678", "channel")).toEqual([]);
	});

	test("casePagination clamps out-of-range pages", async () => {
		for (let index = 0; index < 8; index += 1) {
			await runtime.services.moderation.logAction({
				type: "warn",
				targetUserId: "123456789012345678",
				moderatorId: "mod",
				guildId: "guild",
				reason: `reason ${index}`,
			});
		}
		const { ctx, calls } = componentContext(CUSTOM_IDS.caseNext("123456789012345678", 99));
		ctx.client.channels.fetch = async () => ({
			id: "thread",
			name: "thread",
			parentId: "parent",
			ownerId: "123456789012345678",
			isThread: () => true,
			isForum: () => false,
		});
		await new CasePagination().run(ctx);
		const update = calls.updates[0];
		const embeds = update?.["embeds"] as
			| Array<{ toJSON(): { footer?: { text?: string } } }>
			| undefined;
		const embed = embeds?.[0];
		expect(embed?.toJSON().footer?.text).toContain("Página 2 de 2");
	});

	test("threadCloseButton denies outsiders and closes for staff", async () => {
		const outsider = componentContext(CUSTOM_IDS.threadCloseConfirm("job", "123456789012345678"), {
			author: { id: "stranger", username: "stranger" },
			member: { roles: { keys: [] } },
		});
		await new ThreadCloseButton().run(outsider.ctx);
		expect(outsider.calls.writes.length + outsider.calls.updates.length).toBeGreaterThan(0);

		const staff = componentContext(CUSTOM_IDS.threadCloseConfirm("job", "123456789012345678"));
		await new ThreadCloseButton().run(staff.ctx);
		expect(staff.calls.updates.length).toBe(1);
		expect(discord.messages.some((message) => message.channelId === CONFIG.CHANNELS.MOD_LOG)).toBe(
			true,
		);
	});

	test("reportModal sends a user report", async () => {
		const { ctx, calls } = modalContext(CUSTOM_IDS.reportUser("123456789012345678"), {
			motivo: "acoso",
		});
		await new ReportModal().run(ctx);
		expect(discord.messages.some((message) => message.channelId === CONFIG.CHANNELS.REPORTS)).toBe(
			true,
		);
		expect(calls.writes.length).toBe(1);
	});

	test("ban command bans and logs a case", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{
				usuario: { id: "target", username: "target", bot: false, avatarURL: () => undefined },
				razon: "spam",
			},
			{ client: client.asClient() },
			client,
		);
		await new BanCommand().run(ctx);
		expect(client.calls.ban).toHaveLength(1);
		expect(calls.edits.length).toBe(1);
	});

	test("mute command validates duration and converts to ms", async () => {
		discord.members.set("guild:target", {
			id: "target",
			username: "target",
			displayName: "target",
			roles: [],
		});
		const client = new FakeClient();
		const invalid = commandContext(
			{
				usuario: { id: "target", username: "target", bot: false, avatarURL: () => undefined },
				tipo: "chat",
				duracion: "nope",
				razon: "spam",
			},
			{ client: client.asClient() },
			client,
		);
		await new MuteCommand().run(invalid.ctx);
		expect(invalid.calls.writes.length).toBe(1);
		expect(client.calls.timeout).toHaveLength(0);

		const valid = commandContext(
			{
				usuario: { id: "target", username: "target", bot: false, avatarURL: () => undefined },
				tipo: "chat",
				duracion: "1h",
				razon: "spam",
			},
			{ client: client.asClient() },
			client,
		);
		await new MuteCommand().run(valid.ctx);
		expect(client.calls.timeout[0]).toContain(3_600_000);
	});

	test("restrict command handles permanent restrictions", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{
				usuario: { id: "target", username: "target", bot: false, avatarURL: () => undefined },
				tipo: "VOZ",
				duracion: "0",
				razon: "spam",
			},
			{ client: client.asClient() },
			client,
		);
		await new RestrictCommand().run(ctx);
		expect(client.calls.addRole[0]).toContain(CONFIG.RESTRICTIONS.VOZ);
		expect(calls.edits.length).toBe(1);
	});
});
