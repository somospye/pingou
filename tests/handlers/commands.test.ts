import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import AddCensorWordCommand from "@/commands/censor/addcensorword";
import DelInviteCommand from "@/commands/invites/delinvite";
import DelInvitesCommand from "@/commands/invites/delinvites";
import InvitesCommand from "@/commands/invites/invites";
import JobCommand from "@/commands/jobs/job";
import CasesCommand from "@/commands/moderation/cases";
import KickCommand from "@/commands/moderation/kick";
import ModStatsCommand from "@/commands/moderation/modstats";
import WarnCommand from "@/commands/moderation/warn";
import MovePostCommand from "@/commands/moverpost";
import OlvidarCommand from "@/commands/olvidar";
import PingCommand from "@/commands/ping";
import ReportCommand from "@/commands/reports/reportar";
import ReportMessageMenu from "@/commands/reports/reportMessageMenu";
import ReportUserMenu from "@/commands/reports/reportUserMenu";
import AddRepCommand from "@/commands/reputation/addRep";
import RemoveRepCommand from "@/commands/reputation/removeRep";
import StatsCommand from "@/commands/reputation/stats";
import TopCommand from "@/commands/reputation/top";
import SuggestCommand from "@/commands/suggestions/suggest";
import SystemCommand from "@/commands/system";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { commandContext, FakeClient } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const TARGET = "123456789012345678";

describe("commands smoke", () => {
	let database: TestDatabase;
	let runtime: Runtime;

	beforeAll(async () => {
		database = await createTestDatabase();
		runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "token", POSTGRES_URL: "postgres://test" }),
			database,
			discord: new FakeDiscord(),
			clock: new FakeClock(),
			logger: silentLogger,
		});
		setRuntime(runtime);
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	function user(id = TARGET) {
		return { id, username: `user-${id}`, bot: false, avatarURL: () => undefined };
	}

	test("kick", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ usuario: user(), razon: "spam" },
			{ client: client.asClient() },
			client,
		);
		await new KickCommand().run(ctx as never);
		expect(calls.edits.length).toBe(1);
	});

	test("warn", async () => {
		const client = new FakeClient();
		const { ctx } = commandContext(
			{ usuario: user(), razon: "spam" },
			{ client: client.asClient() },
			client,
		);
		await new WarnCommand().run(ctx as never);
	});

	test("cases", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ usuario: user() },
			{ client: client.asClient() },
			client,
		);
		await new CasesCommand().run(ctx as never);
		expect(calls.edits.length).toBe(1);
	});

	test("modstats", async () => {
		const client = new FakeClient();
		for (const vista of ["stats", "top"] as const) {
			const { ctx, calls } = commandContext(
				{ periodo: "weekly", vista },
				{ client: client.asClient() },
				client,
			);
			await new ModStatsCommand().run(ctx as never);
			expect(calls.edits.length).toBe(1);
		}
	});

	test("addcensorword with feature disabled", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ palabra: "malo" },
			{ client: client.asClient() },
			client,
		);
		await new AddCensorWordCommand().run(ctx as never);
		expect(calls.writes.length).toBe(1);
	});

	test("invites commands", async () => {
		const client = new FakeClient();
		const invites = commandContext({ usuario: user() }, { client: client.asClient() }, client);
		await new InvitesCommand().run(invites.ctx as never);
		expect(invites.calls.edits.length).toBe(1);

		const del = commandContext({ codigo: "abc" }, { client: client.asClient() }, client);
		await new DelInviteCommand().run(del.ctx as never);
		expect(del.calls.edits.length).toBe(1);

		const delAll = commandContext({}, { client: client.asClient() }, client);
		await new DelInvitesCommand().run(delAll.ctx as never);
		expect(delAll.calls.edits.length).toBe(1);
	});

	test("job opens the modal", async () => {
		let modalOpened = false;
		const client = new FakeClient();
		const { ctx } = commandContext(
			{},
			{
				client: client.asClient(),
				interaction: { modal: async () => (modalOpened = true) },
				modal: async () => (modalOpened = true),
			},
			client,
		);
		await new JobCommand().run(ctx as never);
		expect(modalOpened).toBe(true);
	});

	test("moverpost rejects non-forum channels", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ foro: { id: "forum2" }, motivo: "mejor foro" },
			{ client: client.asClient() },
			client,
		);
		await new MovePostCommand().run(ctx as never);
		expect(calls.writes.length).toBe(1);
	});

	test("olvidar and ping", async () => {
		const client = new FakeClient();
		const olvidar = commandContext({}, { client: client.asClient() }, client);
		await new OlvidarCommand().run(olvidar.ctx as never);
		expect(olvidar.calls.writes.length).toBe(1);

		const ping = commandContext({}, { client: client.asClient() }, client);
		await new PingCommand().run(ping.ctx as never);
		expect(ping.calls.writes.length).toBe(1);
	});

	test("reports", async () => {
		const client = new FakeClient();
		const report = commandContext(
			{ usuario: user(), motivo: "acoso", prueba: "link" },
			{ client: client.asClient() },
			client,
		);
		await new ReportCommand().run(report.ctx as never);
		expect(report.calls.edits.length).toBe(1);

		let modal = false;
		const messageMenu = commandContext(
			{},
			{
				client: client.asClient(),
				target: { id: "987654321098765432", channelId: "channel" },
				modal: async () => (modal = true),
				author: { id: "reporter", username: "reporter" },
			},
			client,
		);
		await new ReportMessageMenu().run(messageMenu.ctx as never);
		expect(modal).toBe(true);

		modal = false;
		const userMenu = commandContext(
			{},
			{
				client: client.asClient(),
				target: { id: TARGET },
				modal: async () => (modal = true),
				author: { id: "reporter", username: "reporter" },
			},
			client,
		);
		await new ReportUserMenu().run(userMenu.ctx as never);
		expect(modal).toBe(true);
	});

	test("reputation commands", async () => {
		const client = new FakeClient();
		const add = commandContext(
			{ usuario: user(), cantidad: 1 },
			{ client: client.asClient() },
			client,
		);
		await new AddRepCommand().run(add.ctx as never);
		expect(add.calls.writes.length).toBe(1);

		const remove = commandContext(
			{ usuario: user(), cantidad: 1 },
			{ client: client.asClient() },
			client,
		);
		await new RemoveRepCommand().run(remove.ctx as never);
		expect(remove.calls.writes.length).toBe(1);

		const stats = commandContext({ usuario: user() }, { client: client.asClient() }, client);
		await new StatsCommand().run(stats.ctx as never);
		expect(stats.calls.writes.length).toBe(1);

		const top = commandContext({ limite: 5 }, { client: client.asClient() }, client);
		await new TopCommand().run(top.ctx as never);
		expect(top.calls.writes.length).toBe(1);
	});

	test("suggest and system", async () => {
		const client = new FakeClient();
		const suggest = commandContext(
			{ sugerencia: "una idea muy buena para el servidor" },
			{ client: client.asClient() },
			client,
		);
		await new SuggestCommand().run(suggest.ctx as never);
		expect(
			client.calls.messages.some((entry) => (entry as { kind?: string }).kind === "send"),
		).toBe(true);

		const system = commandContext({}, { client: client.asClient() }, client);
		await new SystemCommand().run(system.ctx as never);
		expect(system.calls.writes.length).toBe(1);
	});

	test("moderation commands reject bots", async () => {
		const client = new FakeClient();
		const bot = { ...user(), bot: true };
		for (const CommandClass of [KickCommand, WarnCommand, AddRepCommand, RemoveRepCommand]) {
			const { ctx, calls } = commandContext(
				{ usuario: bot, razon: "spam", cantidad: 1 },
				{ client: client.asClient() },
				client,
			);
			await new CommandClass().run(ctx as never);
			expect(calls.writes.length).toBe(1);
		}
	});

	test("modstats requires a guild", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ periodo: "weekly", vista: "stats" },
			{ client: client.asClient(), guildId: undefined },
			client,
		);
		await new ModStatsCommand().run(ctx as never);
		expect(calls.edits.length).toBe(0);
		void CONFIG;
	});
});
